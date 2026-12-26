<script lang="ts">
  import { untrack } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { gclLevel, gplLevel, fmtNum, fmtRound } from '../../lib/game/format';
  import { t, type PagesKey } from '../../lib/i18n/index.svelte';
  import RoomThumbnail from './RoomThumbnail.svelte';
  import ProfileStatsStrip from './ProfileStatsStrip.svelte';
  import { badgeUrl, jumpToRoom } from './helpers';

  interface SeasonRankRow {
    seasonId: string;
    seasonName: string;
    worldRank?: number;
    worldScore?: number;
    powerRank?: number;
    powerScore?: number;
  }

  // Exact official profile.html interval options (default 1440 = Last 7 days per build.min.js)
  const INTERVALS: { value: number; labelKey: PagesKey; approxTicks: number }[] = [
    { value: 8, labelKey: 'pages.profile.interval1h', approxTicks: 1200 },
    { value: 180, labelKey: 'pages.profile.interval24h', approxTicks: 28800 },
    { value: 1440, labelKey: 'pages.profile.interval7d', approxTicks: 201600 },
  ];

  let targetUsername = $derived(ui.profileUsername || session.user?.username || '');
  let isSelf = $derived(
    !ui.profileUsername || ui.profileUsername.toLowerCase() === (session.user?.username || '').toLowerCase(),
  );

  let userLoading = $state(true);
  let error = $state('');
  let userObj = $state<any>(null);
  let roomsByShard = $state<{ shard: string | null; rooms: string[] }[]>([]);
  let roomsLoading = $state(false);
  let interval = $state(1440);
  let rawStats = $state<Record<string, number>>({});
  let statsLoading = $state(false);
  let seasons = $state<SeasonRankRow[]>([]);
  let seasonsLoading = $state(false);
  let showHiddenSeasons = $state(false);
  let badgeFailed = $state(false);
  let loadSeq = 0;

  let gcl = $derived(gclLevel(userObj?.gcl || 0));
  let gpl = $derived(gplLevel(userObj?.power || 0));
  let avatarUrl = $derived(userObj?.username ? badgeUrl(userObj.username) : '');

  $effect(() => {
    void session.badgeVersion;
    if (isSelf) badgeFailed = false;
  });
  let currentSeason = $derived(seasons[0] ?? null);
  let olderSeasons = $derived(seasons.slice(1));
  let activeIntervalMeta = $derived(INTERVALS.find((x) => x.value === interval) ?? INTERVALS[2]);

  function mergeSeasons(seasonsRes: any, worldRes: any, powerRes: any): SeasonRankRow[] {
    const seasonNames = new Map<string, string>();
    const orderedIds: string[] = [];
    if (Array.isArray(seasonsRes?.seasons)) {
      for (const s of seasonsRes.seasons) {
        if (!s?._id) continue;
        seasonNames.set(s._id, s.name || s._id);
        orderedIds.push(s._id);
      }
    }

    const map = new Map<string, SeasonRankRow>();
    const ensureRow = (id: string) => {
      let row = map.get(id);
      if (!row) {
        row = { seasonId: id, seasonName: seasonNames.get(id) || id };
        map.set(id, row);
      }
      return row;
    };

    // Always include current season even if player has no rank yet (matches official profile.html)
    if (orderedIds.length > 0) ensureRow(orderedIds[0]);

    const ingest = (res: any, kind: 'world' | 'power') => {
      const list = Array.isArray(res?.list) ? res.list : res && typeof res.rank === 'number' ? [res] : [];
      for (const item of list) {
        if (typeof item?.rank !== 'number') continue;
        const sid = String(item.season || orderedIds[0] || 'Current');
        const row = ensureRow(sid);
        if (kind === 'world') {
          row.worldRank = item.rank + 1;
          row.worldScore = Number(item.score) || 0;
        } else {
          row.powerRank = item.rank + 1;
          row.powerScore = Number(item.score) || 0;
        }
      }
    };
    ingest(worldRes, 'world');
    ingest(powerRes, 'power');

    return [...map.values()].sort((a, b) => {
      const ia = orderedIds.indexOf(a.seasonId);
      const ib = orderedIds.indexOf(b.seasonId);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return b.seasonId.localeCompare(a.seasonId);
    });
  }

  function startModulesForUser(uid: string, uname: string | undefined, seq: number) {
    if (!session.api) return;
    const api = session.api;

    // Module 1: Rooms list (independent async)
    roomsLoading = true;
    void api
      .userRooms(uid)
      .then((roomsRes) => {
        if (seq !== loadSeq) return;
        const groups: { shard: string | null; rooms: string[] }[] = [];
        if (roomsRes?.shards && typeof roomsRes.shards === 'object') {
          for (const [sh, list] of Object.entries(roomsRes.shards)) {
            if (Array.isArray(list) && list.length > 0) groups.push({ shard: sh, rooms: list.map(String) });
          }
        } else if (Array.isArray(roomsRes?.rooms) && roomsRes.rooms.length > 0) {
          groups.push({ shard: session.shard, rooms: roomsRes.rooms.map(String) });
        }
        roomsByShard = groups;
      })
      .catch(() => {
        if (seq !== loadSeq) return;
        roomsByShard = [];
      })
      .finally(() => {
        if (seq === loadSeq) roomsLoading = false;
      });

    // Module 2: Leaderboard seasons (independent async)
    seasonsLoading = true;
    void Promise.all([
      api.leaderboardSeasons().catch(() => null),
      uname ? api.leaderboardFind(uname, 'world').catch(() => null) : Promise.resolve(null),
      uname ? api.leaderboardFind(uname, 'power').catch(() => null) : Promise.resolve(null),
    ])
      .then(([seasonsRes, worldLb, powerLb]) => {
        if (seq !== loadSeq) return;
        seasons = mergeSeasons(seasonsRes, worldLb, powerLb);
      })
      .catch(() => {
        if (seq !== loadSeq) return;
        seasons = [];
      })
      .finally(() => {
        if (seq === loadSeq) seasonsLoading = false;
      });

    // Module 3: Period stats strip (independent async)
    void loadStats(uid, seq);
  }

  async function loadProfile() {
    if (!session.api) return;
    const seq = ++loadSeq;
    const selfMode = isSelf;
    const unameTarget = targetUsername;

    error = '';
    badgeFailed = false;
    seasons = [];
    roomsByShard = [];
    rawStats = {};
    showHiddenSeasons = false;

    if (selfMode) {
      // If we already have cached self user info, render header & fire all 3 modules immediately at 0ms!
      const cachedMe = session.user;
      if (cachedMe?._id) {
        userObj = cachedMe;
        userLoading = false;
        startModulesForUser(cachedMe._id, cachedMe.username, seq);
        // Refresh /api/auth/me in background to keep GCL/GPL/badge fresh
        void session.api
          .me()
          .then((me) => {
            if (seq !== loadSeq || !me) return;
            session.applyMe(me);
            userObj = session.user;
          })
          .catch(() => {});
        return;
      }

      userLoading = true;
      try {
        const me = await session.api.me().catch(() => session.user);
        if (seq !== loadSeq) return;
        if (me) {
          session.applyMe(me);
          userObj = session.user;
        } else {
          userObj = session.user;
        }
        userLoading = false;
        if (userObj?._id) {
          startModulesForUser(userObj._id, userObj.username, seq);
        }
      } catch (e: any) {
        if (seq !== loadSeq) return;
        error = e?.message || t('pages.profile.errLoad');
        userLoading = false;
      }
      return;
    }

    // Viewing another user: resolve user profile first, then launch all 3 modules concurrently
    userObj = null;
    userLoading = true;
    try {
      const found = await session.api.userFind({ username: unameTarget });
      if (seq !== loadSeq) return;
      userObj = found?.user || null;
      userLoading = false;
      if (!userObj) {
        error = t('pages.profile.errUserNotFound', { username: unameTarget });
        return;
      }
      if (userObj._id) {
        startModulesForUser(userObj._id, userObj.username, seq);
      }
    } catch (e: any) {
      if (seq !== loadSeq) return;
      error = e?.message || t('pages.profile.errLoad');
      userLoading = false;
    }
  }

  async function loadStats(uid: string, seq = loadSeq) {
    if (!session.api) return;
    statsLoading = true;
    try {
      const res = await session.api.userStats(uid, interval);
      if (seq !== loadSeq) return;
      rawStats = res?.stats || res || {};
    } catch {
      if (seq !== loadSeq) return;
      rawStats = {};
    } finally {
      if (seq === loadSeq) statsLoading = false;
    }
  }

  $effect(() => {
    void targetUsername;
    void isSelf;
    void session.connectionSeq;
    untrack(() => {
      void loadProfile();
    });
  });
</script>

<div class="page-scroll">
  <!-- Exact official components/profile/profile.html -->
  <section class="profile">
    <div class="header-jumbotron">
      <button
        type="button"
        class="fab-back"
        title={t('pages.backToWorld')}
        aria-label={t('pages.backToWorld')}
        onclick={() => (ui.page = 'world')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
        </svg>
      </button>

      <div class="jumbo-left">
        {#if isSelf}
          <button
            type="button"
            class="portrait portrait-editable"
            title={t('pages.profile.clickChangeBadge')}
            onclick={() => (ui.badgeEditorOpen = true)}
          >
            {#if avatarUrl && !badgeFailed}
              <img src={avatarUrl} alt="" onerror={() => (badgeFailed = true)} />
            {:else}
              <span class="portrait-fallback">{(targetUsername || '?').slice(0, 1).toUpperCase()}</span>
            {/if}
            <span class="portrait-edit-tag">{t('pages.edit')}</span>
          </button>
        {:else}
          <div class="portrait">
            {#if avatarUrl && !badgeFailed}
              <img src={avatarUrl} alt="" onerror={() => (badgeFailed = true)} />
            {:else}
              <span class="portrait-fallback">{(targetUsername || '?').slice(0, 1).toUpperCase()}</span>
            {/if}
          </div>
        {/if}
        <div class="profile-title">
          <h1>{userObj?.username || targetUsername || t('pages.profile.title')}</h1>
        </div>
      </div>

      <div class="jumbo-right">
        {#if isSelf}
          <button type="button" class="md-btn primary-flat" onclick={() => (ui.badgeEditorOpen = true)}>
            {t('pages.profile.changeBadge')}
          </button>
          <button type="button" class="md-btn primary-flat" onclick={() => (ui.page = 'overview')}>
            {t('pages.profile.myOverview')}
          </button>
        {:else if userObj}
          <button
            type="button"
            class="md-btn primary"
            onclick={() => ui.openMessagesWith({ id: userObj._id, username: userObj.username })}
          >
            {t('pages.profile.sendMessage')}
          </button>
        {/if}

        <div class="gcl" title={t('pages.profile.gclTip', { level: gcl.level, points: fmtNum(userObj?.gcl || 0) })}>
          <div class="gcl-title">GCL</div>
          <div class="ring-val">{gcl.level}</div>
        </div>
        <div class="power" title={t('pages.profile.gplTip', { level: gpl.level, points: fmtNum(userObj?.power || 0) })}>
          <div class="power-title">GPL</div>
          <div class="ring-val">{gpl.level}</div>
        </div>
      </div>
    </div>

    {#if userLoading}
      <div class="state-msg">{t('pages.profile.loading')}</div>
    {:else if error}
      <div class="state-msg err">{error}</div>
    {:else if userObj}
      <!-- Section 1 (Exact official order): .survival Leaderboard Seasons -->
      {#if seasonsLoading && !currentSeason}
        <div class="survival skel-section" aria-busy="true">
          <div class="skel-bar skel-title"></div>
          <div class="skel-boxes">
            <div class="skel-box"></div>
            <div class="skel-box"></div>
            <div class="skel-box"></div>
            <div class="skel-box"></div>
          </div>
        </div>
      {:else if currentSeason}
        <div class="survival">
          <div class="profile-seasons-list">
            <div class="profile-season">
              <div class="season-name">
                <div class="season-name-label">{t('pages.profile.currentMonth')}</div>
                <div class="value">{currentSeason.seasonName}</div>
              </div>

              <div class="season-boxes">
                <div class="rank-box world">
                  <div class="title">{t('pages.profile.boxExpansionRank')}</div>
                  {#if currentSeason.worldRank !== undefined}
                    <button type="button" class="val-link" onclick={() => (ui.page = 'leaderboard')}>
                      {currentSeason.worldRank}
                    </button>
                  {:else}
                    <div class="val">—</div>
                  {/if}
                </div>
                <div class="rank-box world" title={fmtNum(currentSeason.worldScore ?? 0)}>
                  <div class="title">{t('pages.profile.boxControlPoints')}</div>
                  <div class="val">
                    {currentSeason.worldScore ? fmtRound(currentSeason.worldScore) : '—'}
                  </div>
                </div>
                <div class="rank-box power">
                  <div class="title">{t('pages.profile.boxPowerRank')}</div>
                  {#if currentSeason.powerRank !== undefined}
                    <button type="button" class="val-link" onclick={() => (ui.page = 'leaderboard')}>
                      {currentSeason.powerRank}
                    </button>
                  {:else}
                    <div class="val">—</div>
                  {/if}
                </div>
                <div class="rank-box power" title={fmtNum(currentSeason.powerScore ?? 0)}>
                  <div class="title">{t('pages.profile.boxPowerPoints')}</div>
                  <div class="val">
                    {currentSeason.powerScore ? fmtRound(currentSeason.powerScore) : '—'}
                  </div>
                </div>
              </div>
            </div>

            {#if showHiddenSeasons && olderSeasons.length > 0}
              <div class="profile-seasons-hidden">
                {#each olderSeasons as s (s.seasonId)}
                  <div class="profile-season compact">
                    <div class="season-name compact-name">{s.seasonName}</div>
                    <div class="season-boxes">
                      <div class="rank-box world compact">
                        {#if s.worldRank !== undefined}
                          <button type="button" class="val-link" onclick={() => (ui.page = 'leaderboard')}>
                            {s.worldRank}
                          </button>
                        {:else}
                          <div class="val">—</div>
                        {/if}
                      </div>
                      <div class="rank-box world compact" title={fmtNum(s.worldScore ?? 0)}>
                        <div class="val">{s.worldScore ? fmtRound(s.worldScore) : '—'}</div>
                      </div>
                      <div class="rank-box power compact">
                        {#if s.powerRank !== undefined}
                          <button type="button" class="val-link" onclick={() => (ui.page = 'leaderboard')}>
                            {s.powerRank}
                          </button>
                        {:else}
                          <div class="val">—</div>
                        {/if}
                      </div>
                      <div class="rank-box power compact" title={fmtNum(s.powerScore ?? 0)}>
                        <div class="val">{s.powerScore ? fmtRound(s.powerScore) : '—'}</div>
                      </div>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}

            {#if olderSeasons.length > 0}
              <button
                type="button"
                class="show-all-btn"
                onclick={() => (showHiddenSeasons = !showHiddenSeasons)}
              >
                {showHiddenSeasons ? t('pages.profile.hide') : t('pages.profile.showAll')}
              </button>
            {/if}
          </div>
        </div>
      {/if}

      <!-- Section 2 (Exact official order): .stats-controls + 7-column <app-profile-stats> -->
      <div class="stats-controls">
        <select
          class="off-select"
          bind:value={interval}
          onchange={() => userObj?._id && loadStats(userObj._id)}
          aria-label={t('pages.profile.statsInterval')}
        >
          {#each INTERVALS as iv}
            <option value={iv.value}>{t(iv.labelKey)}</option>
          {/each}
        </select>
      </div>

      <ProfileStatsStrip
        stats={rawStats}
        normalize={true}
        approxTicks={activeIntervalMeta.approxTicks}
        dim={statsLoading}
      />

      <!-- Section 3 (Exact official order): .rooms -->
      {#if roomsLoading && roomsByShard.length === 0}
        <div class="rooms skel-section" aria-busy="true">
          <div class="skel-bar skel-title"></div>
          <div class="rooms-grid skel-rooms">
            <div class="skel-room"></div>
            <div class="skel-room"></div>
            <div class="skel-room"></div>
          </div>
        </div>
      {:else if roomsByShard.length > 0}
        <div class="rooms">
          {#each roomsByShard as group (group.shard ?? 'default')}
            <div class="profile-shard">
              <h2>
                {group.rooms.length === 1
                  ? t('pages.roomCountOne', { count: 1 })
                  : t('pages.roomCountMany', { count: group.rooms.length })}
                {#if group.shard}
                  <span class="profile-shard__title">{t('pages.onShard', { shard: group.shard })}</span>
                {/if}
              </h2>
              <div class="rooms-grid">
                {#each group.rooms as rm (rm)}
                  <button
                    type="button"
                    class="room-preview"
                    title="{rm}{group.shard ? ` (${group.shard})` : ''}"
                    onclick={() => jumpToRoom(rm, group.shard)}
                  >
                    <RoomThumbnail room={rm} shard={group.shard} size={150} />
                    <span class="room-title">{rm}</span>
                  </button>
                {/each}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </section>
</div>

<style>
  .page-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 48px;
  }

  /* Exact official section.profile */
  .profile {
    max-width: 900px;
    margin: 30px auto 0 auto;
    padding: 0 24px;
    font-family: Roboto, sans-serif;
    color: #ccc;
  }

  .header-jumbotron {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    padding: 20px 28px 20px 32px;
    margin-bottom: 20px;
    background: linear-gradient(to bottom, #333 0%, #2a2a2a 100%);
    box-shadow: 0 5px 8px rgba(0, 0, 0, 0.25);
  }
  .fab-back {
    position: absolute;
    left: -20px;
    top: 50%;
    transform: translateY(-50%);
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: none;
    background: #3f51b5;
    color: #fff;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
    padding: 0;
  }
  .fab-back:hover {
    background: #4e61cc;
  }
  .fab-back svg {
    width: 22px;
    height: 22px;
    fill: currentColor;
  }

  .jumbo-left {
    display: flex;
    align-items: center;
    gap: 20px;
    min-width: 0;
  }
  .portrait {
    width: 50px;
    height: 50px;
    border-radius: 50%;
    overflow: hidden;
    background: #444;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    position: relative;
    padding: 0;
    border: none;
  }
  .portrait-editable {
    cursor: pointer;
  }
  .portrait-edit-tag {
    position: absolute;
    inset: auto 0 0 0;
    background: rgba(0, 0, 0, 0.68);
    color: #fff;
    font-size: 10px;
    line-height: 16px;
    text-align: center;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .portrait-editable:hover .portrait-edit-tag {
    opacity: 1;
  }
  .portrait img {
    width: 100%;
    height: 100%;
    display: block;
  }
  .portrait-fallback {
    font-size: 22px;
    font-weight: 700;
    color: #ddd;
  }
  .profile-title h1 {
    margin: 0;
    color: #ffd180;
    font-size: 30px;
    font-weight: 400;
  }

  .jumbo-right {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  /* Exact official 73x73 GCL & GPL circles with title ON TOP, value BELOW */
  .gcl,
  .power {
    width: 73px;
    height: 73px;
    border-radius: 50%;
    background: #333;
    box-shadow: 0 3px 4px rgba(0, 0, 0, 0.4);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    cursor: default;
    flex-shrink: 0;
  }
  .gcl {
    border: 6px solid #4db6ac;
    color: #a7ffeb;
  }
  .power {
    border: 6px solid #c54444;
    color: #ff9a9a;
  }
  .gcl-title,
  .power-title {
    font-size: 11px;
    font-weight: 300;
    line-height: 1;
    margin-bottom: 1px;
  }
  .ring-val {
    font-size: 26px;
    font-weight: 700;
    line-height: 1;
  }

  .md-btn {
    padding: 9px 16px;
    border: none;
    border-radius: 2px;
    font-size: 14px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    cursor: pointer;
  }
  .md-btn.primary {
    background: #3f51b5;
    color: #fff;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.35);
  }
  .md-btn.primary:hover {
    background: #4e61cc;
  }
  .md-btn.primary-flat {
    background: transparent;
    color: #7986cb;
  }
  .md-btn.primary-flat:hover {
    background: rgba(121, 134, 203, 0.12);
    color: #9fa8da;
  }

  /* Official .survival seasons block */
  .survival {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.2);
    padding: 18px 24px 12px;
    margin-bottom: 18px;
  }
  .profile-season {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 6px 0;
    flex-wrap: wrap;
  }
  .profile-season.compact {
    padding: 8px 0;
    border-top: 1px solid #2e2e2e;
  }
  .season-name {
    color: #999;
    font-weight: 200;
  }
  .season-name-label {
    color: #eee;
    font-size: 20px;
    margin-bottom: 4px;
  }
  .season-name .value {
    font-size: 16px;
    color: #999;
  }
  .compact-name {
    font-size: 16px;
    color: #bbb;
  }
  .season-boxes {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }
  /* Exact official 100x80 rounded rank/score boxes */
  .rank-box {
    width: 100px;
    height: 80px;
    border-radius: 10px;
    border: 5px solid rgba(255, 183, 77, 0.2);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 4px 6px;
  }
  .rank-box.compact {
    height: 46px;
    border-width: 3px;
  }
  .rank-box.world {
    border-color: rgba(255, 183, 77, 0.2);
    color: #ffb74d;
  }
  .rank-box.power {
    border-color: rgba(177, 81, 81, 0.44);
    color: #e04040;
  }
  .rank-box .title {
    font-size: 10px;
    line-height: 1.2;
    opacity: 0.5;
    margin-bottom: 3px;
    white-space: pre-line;
  }
  .rank-box .val,
  .rank-box .val-link {
    font-size: 23px;
    font-weight: 700;
    line-height: 1.1;
    color: inherit;
    font-variant-numeric: tabular-nums;
  }
  .rank-box.compact .val,
  .rank-box.compact .val-link {
    font-size: 18px;
  }
  .rank-box .val-link {
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }
  .rank-box.world .val-link:hover {
    color: #ffd180;
    text-decoration: underline;
  }
  .rank-box.power .val-link:hover {
    color: #ff8a8a;
    text-decoration: underline;
  }
  .profile-seasons-hidden {
    margin-top: 8px;
  }
  .show-all-btn {
    margin-top: 8px;
    background: none;
    border: none;
    padding: 6px 10px;
    color: #7986cb;
    font-size: 13px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    cursor: pointer;
  }
  .show-all-btn:hover {
    background: rgba(121, 134, 203, 0.12);
    color: #9fa8da;
  }

  /* Official .stats-controls */
  .stats-controls {
    display: flex;
    justify-content: flex-start;
    margin-bottom: -12px;
  }
  .off-select {
    background: #2b2b2b;
    color: #ddd;
    border: 1px solid #444;
    border-radius: 2px;
    padding: 6px 12px;
    font-size: 13px;
    cursor: pointer;
  }

  /* Official .rooms */
  .rooms {
    padding: 18px 20px 10px 26px;
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.2);
    text-align: left;
  }
  .profile-shard {
    margin-bottom: 14px;
  }
  .rooms h2 {
    color: #ffd180;
    padding: 0;
    margin: 0 0 15px 0;
    font-size: 20px;
    font-weight: 400;
  }
  .profile-shard__title {
    font-weight: 300;
    color: #aaa;
    margin-left: 4px;
  }
  .rooms-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 15px;
  }
  .room-preview {
    position: relative;
    width: 150px;
    height: 150px;
    padding: 0;
    border: none;
    background: #1a1a1a;
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.35);
    cursor: pointer;
    overflow: hidden;
    display: block;
    text-align: left;
  }
  .room-preview .room-title {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -30px;
    height: 30px;
    line-height: 30px;
    padding: 0 10px;
    background-color: rgba(63, 81, 181, 0.8);
    transition: bottom 0.2s;
    color: #fff;
    font-size: 13px;
  }
  .room-preview:hover .room-title {
    bottom: 0;
  }

  .state-msg {
    padding: 36px 0;
    text-align: center;
    color: #888;
    font-size: 14px;
  }
  .state-msg.err {
    color: #e79da7;
  }
  .skel-section {
    pointer-events: none;
  }
  .skel-bar,
  .skel-box,
  .skel-room {
    background: linear-gradient(90deg, rgba(255, 255, 255, 0.04) 25%, rgba(255, 255, 255, 0.09) 50%, rgba(255, 255, 255, 0.04) 75%);
    background-size: 200% 100%;
    animation: prof-shimmer 1.3s ease-in-out infinite;
    border-radius: 6px;
  }
  .skel-title {
    width: 120px;
    height: 14px;
    margin-bottom: 10px;
  }
  .skel-boxes {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .skel-box {
    height: 54px;
  }
  .skel-room {
    width: 150px;
    height: 150px;
  }
  @keyframes prof-shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  :global(html.is-mobile) .skel-box {
    height: 46px;
  }
  :global(html.is-mobile) .skel-room {
    width: 100%;
    height: auto;
    aspect-ratio: 1 / 1;
  }
  :global(html.is-mobile) .page-scroll {
    padding-bottom: calc(var(--sab) + 18px);
  }
  :global(html.is-mobile) .profile {
    margin: 8px auto 0;
    padding: 0 8px;
  }
  :global(html.is-mobile) .fab-back {
    display: none;
  }
  :global(html.is-mobile) .header-jumbotron {
    padding: 10px 12px;
    margin-bottom: 8px;
    gap: 8px;
    border-radius: 8px;
    align-items: center;
  }
  :global(html.is-mobile) .jumbo-left {
    order: 1;
    flex: 1 1 auto;
    min-width: 0;
    gap: 10px;
  }
  :global(html.is-mobile) .portrait {
    width: 40px;
    height: 40px;
  }
  :global(html.is-mobile) .portrait-fallback {
    font-size: 17px;
  }
  :global(html.is-mobile) .profile-title {
    min-width: 0;
    flex: 1;
  }
  :global(html.is-mobile) .profile-title h1 {
    font-size: 18px;
    font-weight: 500;
    line-height: 1.2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(html.is-mobile) .jumbo-right {
    display: contents;
  }
  :global(html.is-mobile) .gcl {
    order: 2;
  }
  :global(html.is-mobile) .power {
    order: 3;
  }
  :global(html.is-mobile) .gcl,
  :global(html.is-mobile) .power {
    width: 44px;
    height: 44px;
    border-width: 3px;
  }
  :global(html.is-mobile) .gcl-title,
  :global(html.is-mobile) .power-title {
    font-size: 8.5px;
    margin-bottom: 1px;
  }
  :global(html.is-mobile) .ring-val {
    font-size: 14px;
  }
  :global(html.is-mobile) .md-btn {
    order: 4;
    flex: 1 1 calc(50% - 6px);
    padding: 6px 10px;
    font-size: 11px;
    border-radius: 5px;
    text-align: center;
  }
  :global(html.is-mobile) .md-btn.primary-flat {
    background: rgba(121, 134, 203, 0.12);
    border: 1px solid rgba(121, 134, 203, 0.25);
  }

  /* Compact leaderboard seasons strip */
  :global(html.is-mobile) .survival {
    padding: 8px 10px 6px;
    margin-bottom: 8px;
    border-radius: 8px;
  }
  :global(html.is-mobile) .profile-season {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 2px 0;
  }
  :global(html.is-mobile) .profile-season.compact {
    padding: 6px 0;
  }
  :global(html.is-mobile) .season-name {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  :global(html.is-mobile) .season-name-label {
    font-size: 12px;
    font-weight: 600;
    margin-bottom: 0;
  }
  :global(html.is-mobile) .season-name .value,
  :global(html.is-mobile) .compact-name {
    font-size: 11.5px;
  }
  :global(html.is-mobile) .season-boxes {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
  }
  :global(html.is-mobile) .rank-box {
    width: auto;
    height: auto;
    min-height: 46px;
    border-width: 2px;
    border-radius: 6px;
    padding: 4px 3px;
  }
  :global(html.is-mobile) .rank-box.compact {
    min-height: 32px;
    border-width: 1.5px;
  }
  :global(html.is-mobile) .rank-box .title {
    font-size: 9px;
    line-height: 1.15;
    margin-bottom: 2px;
    opacity: 0.72;
  }
  :global(html.is-mobile) .rank-box .val,
  :global(html.is-mobile) .rank-box .val-link {
    font-size: 14px;
  }
  :global(html.is-mobile) .rank-box.compact .val,
  :global(html.is-mobile) .rank-box.compact .val-link {
    font-size: 12.5px;
  }
  :global(html.is-mobile) .show-all-btn {
    margin-top: 4px;
    padding: 4px 6px;
    font-size: 11px;
  }

  /* Compact stats filter */
  :global(html.is-mobile) .stats-controls {
    margin-bottom: 6px;
  }
  :global(html.is-mobile) .off-select {
    padding: 4px 8px;
    font-size: 11.5px;
    border-radius: 5px;
  }

  /* Compact rooms section: strictly 3 columns per row */
  :global(html.is-mobile) .rooms {
    padding: 10px 10px 12px;
    border-radius: 8px;
  }
  :global(html.is-mobile) .profile-shard {
    margin-bottom: 10px;
  }
  :global(html.is-mobile) .profile-shard:last-child {
    margin-bottom: 0;
  }
  :global(html.is-mobile) .rooms h2 {
    font-size: 14px;
    font-weight: 500;
    margin: 0 0 8px 0;
  }
  :global(html.is-mobile) .rooms-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  :global(html.is-mobile) .room-preview {
    width: 100%;
    height: auto;
    aspect-ratio: 1 / 1;
    border-radius: 5px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.38);
  }
  :global(html.is-mobile) .room-preview :global(canvas),
  :global(html.is-mobile) .room-preview :global(img),
  :global(html.is-mobile) .room-preview :global(.room-thumb) {
    width: 100% !important;
    height: 100% !important;
  }
  :global(html.is-mobile) .room-preview .room-title {
    bottom: 0;
    height: 20px;
    line-height: 20px;
    padding: 0 4px;
    font-size: 10.5px;
    font-family: var(--font-mono);
    font-weight: 600;
    text-align: center;
    background-color: rgba(34, 42, 84, 0.86);
  }
</style>
