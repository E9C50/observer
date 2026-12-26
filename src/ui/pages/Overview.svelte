<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { gclLevel, gplLevel, fmtNum } from '../../lib/game/format';
  import { t, type PagesKey } from '../../lib/i18n/index.svelte';
  import RoomThumbnail from './RoomThumbnail.svelte';
  import Punchcard, { type PunchPoint } from './Punchcard.svelte';
  import ProfileStatsStrip from './ProfileStatsStrip.svelte';
  import { badgeUrl, jumpToRoom } from './helpers';

  interface RoomStatCard {
    room: string;
    shard: string | null;
    total: number;
    series: PunchPoint[];
    peak: number;
  }

  interface StatMeta {
    id: string;
    labelKey: PagesKey;
    roomLabelKey: PagesKey;
    unitKey: PagesKey;
    color: string;
  }

  // Exact official overview.html & overview-room.html stat options & colors
  const STATS: StatMeta[] = [
    { id: 'energyControl', labelKey: 'pages.overview.statControl', roomLabelKey: 'pages.overview.statControl', unitKey: 'pages.overview.unitPoints', color: '#A7FFEB' },
    { id: 'energyHarvested', labelKey: 'pages.overview.statHarvested', roomLabelKey: 'pages.overview.statHarvested', unitKey: 'pages.overview.unitEnergy', color: '#ffe56d' },
    { id: 'energyConstruction', labelKey: 'pages.overview.statConstruction', roomLabelKey: 'pages.overview.statConstructionShort', unitKey: 'pages.overview.unitPoints', color: '#ddd' },
    { id: 'energyCreeps', labelKey: 'pages.overview.statCreeps', roomLabelKey: 'pages.overview.statCreeps', unitKey: 'pages.overview.unitEnergy', color: '#ddd' },
    { id: 'creepsProduced', labelKey: 'pages.overview.statCreepsProduced', roomLabelKey: 'pages.overview.statCreepsProduced', unitKey: 'pages.overview.unitBodyParts', color: '#65fd62' },
    { id: 'creepsLost', labelKey: 'pages.overview.statCreepsLost', roomLabelKey: 'pages.overview.statCreepsLost', unitKey: 'pages.overview.unitBodyParts', color: '#f96e76' },
    { id: 'powerProcessed', labelKey: 'pages.overview.statPower', roomLabelKey: 'pages.overview.statPower', unitKey: 'pages.overview.unitPower', color: '#E04040' },
  ];

  // Exact official overview-room.html row order
  const ROOM_GRAPH_ORDER = [
    'energyHarvested',
    'energyConstruction',
    'energyControl',
    'energyCreeps',
    'creepsProduced',
    'creepsLost',
    'powerProcessed',
  ];

  const INTERVALS: { value: number; labelKey: PagesKey }[] = [
    { value: 8, labelKey: 'pages.overview.interval1h' },
    { value: 180, labelKey: 'pages.overview.interval24h' },
    { value: 1440, labelKey: 'pages.overview.interval7d' },
  ];

  // Exact official offsetLabels from build.min.js
  const OFFSET_LABELS: Record<number, string[]> = {
    8: ['-56m', '-48m', '-40m', '-32m', '-24m', '-16m', '-8m', '0'],
    180: ['-21h', '-18h', '-15h', '-12h', '-9h', '-6h', '-3h', '0'],
    1440: ['-6d', '-5d', '-4d', '-3d', '-2d', '-1d', '0'],
  };

  const RING_R = 50;
  const RING_C = 2 * Math.PI * RING_R;

  // Official defaults from build.min.js: viewMode='grid', statName='energyHarvested', interval=8
  let viewMode = $state<'grid' | 'list'>('grid');
  let statName = $state('energyHarvested');
  let interval = $state(8);
  let moreMenuOpen = $state(false);

  let loading = $state(false);
  let error = $state('');
  let rooms = $state<RoomStatCard[]>([]);
  let globalMax = $state(0);
  let overviewTotals = $state<Record<string, number>>({});
  let currentSeasonName = $state<string>('');
  let myRankWorld = $state<{ rank: number; score: number } | null>(null);
  let myRankPower = $state<{ rank: number; score: number } | null>(null);

  // Official single-room overview drill-down (section.game-overview-room)
  let selectedRoom = $state<{ room: string; shard: string | null } | null>(null);
  let roomDetailLoading = $state(false);
  let roomDetailError = $state('');
  let roomDetailOwner = $state<{ username?: string; badge?: any } | null>(null);
  let roomDetailTotals = $state<Record<string, number>>({});
  let roomDetailStats = $state<Record<string, { series: PunchPoint[]; peak: number }>>({});

  // Double-confirmation respawn modal
  let respawnStep = $state<0 | 1 | 2>(0);
  let respawning = $state(false);
  let respawnErr = $state('');

  let gcl = $derived(gclLevel(session.user?.gcl || 0));
  let gpl = $derived(gplLevel(session.user?.power || 0));
  let canRespawn = $derived(session.worldStatus === 'normal' || session.worldStatus === 'lost');
  let activeStatMeta = $derived(STATS.find((s) => s.id === statName) ?? STATS[1]);
  let offsetLabels = $derived(OFFSET_LABELS[interval] ?? OFFSET_LABELS[8]);

  let roomsByShard = $derived.by(() => {
    const map = new Map<string, RoomStatCard[]>();
    for (const r of rooms) {
      const key = r.shard || '';
      const arr = map.get(key);
      if (arr) arr.push(r);
      else map.set(key, [r]);
    }
    return [...map.entries()].map(([shard, items]) => ({ shard: shard || null, items }));
  });

  let reqSeq = 0;
  let roomReqSeq = 0;

  function parseSeries(raw: any): PunchPoint[] {
    if (!Array.isArray(raw)) return [];
    return raw.map((pt) => {
      if (typeof pt === 'number') return { value: pt };
      return { value: Number(pt?.value) || 0, endTime: pt?.endTime };
    });
  }

  function extractShardRooms(shardName: string | null, block: any): { items: RoomStatCard[]; max: number } {
    const roomIds: string[] = Array.isArray(block?.rooms) ? block.rooms : [];
    const statsObj: Record<string, any> = block?.stats || {};
    const totalsObj: Record<string, any> = block?.totals || {};
    let maxVal = Number(block?.statsMax) || 0;
    const allIds = roomIds.length ? roomIds : Object.keys(statsObj);
    const items: RoomStatCard[] = allIds.map((room) => {
      const series = parseSeries(statsObj[room]);
      const peak = series.reduce((m, p) => (p.value > m ? p.value : m), 0);
      if (peak > maxVal) maxVal = peak;
      const sum = series.reduce((s, p) => s + p.value, 0);
      const total = totalsObj[room] !== undefined && totalsObj[room] !== null ? Number(totalsObj[room]) : sum;
      return { room, shard: shardName, total: Number.isFinite(total) ? total : 0, series, peak };
    });
    return { items, max: maxVal };
  }

  async function loadOverview() {
    if (!session.api) return;
    const seq = ++reqSeq;
    loading = true;
    error = '';

    let collected: RoomStatCard[] = [];
    let maxVal = 0;
    let gotTotals: Record<string, number> | null = null;

    try {
      const res = await session.api.userOverview(interval, statName);
      if (seq !== reqSeq) return;
      if (res?.totals && typeof res.totals === 'object') {
        gotTotals = res.totals;
      }
      if (res?.shards && typeof res.shards === 'object') {
        for (const [sh, block] of Object.entries(res.shards)) {
          const parsed = extractShardRooms(sh, block);
          collected.push(...parsed.items);
          if (parsed.max > maxVal) maxVal = parsed.max;
        }
        if (Number(res.statsMax) > maxVal) maxVal = Number(res.statsMax);
      } else if (res && (Array.isArray(res.rooms) || res.stats)) {
        const parsed = extractShardRooms(session.shard, res);
        collected = parsed.items;
        maxVal = parsed.max;
      }
    } catch (e: any) {
      if (seq !== reqSeq) return;
      error = e?.message || t('pages.overview.errUnavailable');
    }

    // Fallback to user/stats for totals if server omitted overview.totals
    if (!gotTotals && session.userId && session.api) {
      try {
        const st = await session.api.userStats(session.userId, interval);
        if (seq === reqSeq && st?.stats) gotTotals = st.stats;
      } catch {
        /* ignore */
      }
    }

    if (collected.length === 0 && session.userId && session.api) {
      try {
        const r = await session.api.userRooms(session.userId);
        if (seq !== reqSeq) return;
        if (r?.shards && typeof r.shards === 'object') {
          for (const [sh, list] of Object.entries(r.shards)) {
            if (!Array.isArray(list)) continue;
            for (const room of list) collected.push({ room: String(room), shard: sh, total: 0, series: [], peak: 0 });
          }
        } else if (Array.isArray(r?.rooms)) {
          for (const room of r.rooms) collected.push({ room: String(room), shard: session.shard, total: 0, series: [], peak: 0 });
        }
        if (collected.length > 0) error = '';
      } catch {
        /* ignore */
      }
    }

    if (seq !== reqSeq) return;
    rooms = collected;
    globalMax = maxVal;
    if (gotTotals) overviewTotals = gotTotals;
    loading = false;
  }

  async function loadRoomDetail(target: { room: string; shard: string | null }) {
    if (!session.api) return;
    const seq = ++roomReqSeq;
    roomDetailLoading = true;
    roomDetailError = '';
    try {
      const res = await session.api.roomOverview(target.room, interval, target.shard ?? undefined);
      if (seq !== roomReqSeq) return;
      roomDetailOwner = res?.owner ?? null;
      const statsObj: Record<string, any> = res?.stats || {};
      const statsMaxObj: Record<string, any> = res?.statsMax && typeof res.statsMax === 'object' ? res.statsMax : {};
      const totalsObj: Record<string, any> = res?.totals && typeof res.totals === 'object' ? res.totals : {};

      const parsed: Record<string, { series: PunchPoint[]; peak: number }> = {};
      const computedTotals: Record<string, number> = {};
      for (const st of STATS) {
        const series = parseSeries(statsObj[st.id]);
        const seriesPeak = series.reduce((m, p) => (p.value > m ? p.value : m), 0);
        const maxKey = `${st.id}${interval}`;
        const peak = Math.max(seriesPeak, Number(statsMaxObj[maxKey]) || 0);
        const sum = series.reduce((s, p) => s + p.value, 0);
        computedTotals[st.id] = totalsObj[st.id] !== undefined && totalsObj[st.id] !== null ? Number(totalsObj[st.id]) : sum;
        parsed[st.id] = { series, peak };
      }
      roomDetailStats = parsed;
      roomDetailTotals = computedTotals;
    } catch (e: any) {
      if (seq !== roomReqSeq) return;
      roomDetailStats = {};
      roomDetailTotals = {};
      roomDetailError = e?.message || t('pages.overview.errRoomUnavailable');
    } finally {
      if (seq === roomReqSeq) roomDetailLoading = false;
    }
  }

  function openRoomDetail(room: string, shard: string | null) {
    selectedRoom = { room, shard };
  }

  $effect(() => {
    void [statName, interval];
    if (!selectedRoom) loadOverview();
  });

  $effect(() => {
    const sel = selectedRoom;
    void interval;
    if (sel) loadRoomDetail(sel);
  });

  onMount(() => {
    session.api?.me().then((me) => { if (me) session.applyMe(me); }).catch(() => {});
    session.api?.worldStatus().then((ws) => { if (ws?.status) session.worldStatus = ws.status; }).catch(() => {});

    if (session.api) {
      session.api.leaderboardSeasons().then((res) => {
        const first = Array.isArray(res?.seasons) ? res.seasons[0] : null;
        if (first) {
          currentSeasonName = first.name || first._id;
          const u = session.user?.username;
          if (u && session.api) {
            session.api.leaderboardFind(u, 'world', first._id).then((r) => {
              const entry = Array.isArray(r?.list) && r.list.length ? r.list[r.list.length - 1] : r;
              if (entry && typeof entry.rank === 'number') {
                myRankWorld = { rank: entry.rank + 1, score: Number(entry.score) || 0 };
              }
            }).catch(() => {});
            session.api.leaderboardFind(u, 'power', first._id).then((r) => {
              const entry = Array.isArray(r?.list) && r.list.length ? r.list[r.list.length - 1] : r;
              if (entry && typeof entry.rank === 'number') {
                myRankPower = { rank: entry.rank + 1, score: Number(entry.score) || 0 };
              }
            }).catch(() => {});
          }
        }
      }).catch(() => {});
    }
  });

  async function confirmRespawn() {
    if (!session.api || respawning) return;
    respawning = true;
    respawnErr = '';
    try {
      await session.api.respawn();
      session.worldStatus = 'empty';
      respawnStep = 0;
      ui.showToast(t('pages.overview.toastRespawn'));
      ui.page = 'world';
    } catch (e: any) {
      respawnErr = e?.message || t('pages.overview.errRespawnFailed');
    } finally {
      respawning = false;
    }
  }

  function ringOffset(pct: number): number {
    return RING_C * (1 - Math.max(0, Math.min(100, pct)) / 100);
  }
</script>

<div class="page-scroll" role="presentation" onclick={() => (moreMenuOpen = false)}>
  {#if selectedRoom}
    <!-- Exact official components/game/overview/room/overview-room.html -->
    <section class="game-overview-room">
      <div class="header-jumbotron room-jumbo">
        <button
          type="button"
          class="fab-back"
          title={t('pages.backToOverview')}
          aria-label={t('pages.backToOverview')}
          onclick={() => (selectedRoom = null)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
          </svg>
        </button>

        <h1>
          {t('pages.overview.roomTitle', { room: selectedRoom.room })}
          <div class="subtitle">
            {t('pages.overview.owner')}
            {#if roomDetailOwner?.username}
              <button type="button" class="owner-link" onclick={() => ui.openProfile(roomDetailOwner?.username)}>
                <img class="mini-badge" src={badgeUrl(roomDetailOwner.username)} alt="" />
                {roomDetailOwner.username}
              </button>
            {:else}
              <span>{t('pages.none')}</span>
            {/if}
          </div>
        </h1>

        <button
          type="button"
          class="jumbo-room-preview"
          title={t('pages.overview.viewRoom')}
          onclick={() => selectedRoom && jumpToRoom(selectedRoom.room, selectedRoom.shard)}
        >
          <RoomThumbnail room={selectedRoom.room} shard={selectedRoom.shard} size={100} />
        </button>
      </div>

      <!-- Exact official <app-profile-stats> strip -->
      <ProfileStatsStrip stats={roomDetailTotals} normalize={false} dim={roomDetailLoading} />

      <div class="overview-block">
        <div class="graph-head">
          <h2>{t('pages.overview.graph')}</h2>
          <select class="off-select" bind:value={interval} aria-label={t('pages.overview.statsInterval')}>
            {#each INTERVALS as iv}
              <option value={iv.value}>{t(iv.labelKey)}</option>
            {/each}
          </select>
        </div>

        {#if roomDetailLoading && Object.keys(roomDetailStats).length === 0}
          <div class="state-msg">{t('pages.overview.loadingRoomStats')}</div>
        {:else if roomDetailError}
          <div class="state-msg err">{roomDetailError}</div>
        {:else}
          <div class="overview-graph" class:dim={roomDetailLoading}>
            <div class="punchcard-header">
              {#each offsetLabels as lbl}
                <div class="punchcard-header-title">{lbl}</div>
              {/each}
            </div>
            {#each ROOM_GRAPH_ORDER as stId (stId)}
              {@const st = STATS.find((x) => x.id === stId)!}
              {@const d = roomDetailStats[st.id] ?? { series: [], peak: 0 }}
              <div class="graph-item">
                <div class="graph-label">{t(st.roomLabelKey)}</div>
                <Punchcard series={d.series} maxScale={d.peak} color={st.color} slots={offsetLabels.length} unitLabel={t(st.unitKey)} />
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </section>
  {:else}
    <!-- Exact official components/game/overview/overview.html -->
    <section class="game-overview">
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

        <h1>{t('pages.overview')}</h1>

        <!-- Official right .btn-more ellipsis dropdown (Stats Period + Respawn) -->
        <div class="btn-more">
          <button
            type="button"
            class="more-trigger"
            title={t('pages.overview.moreTitle')}
            aria-label={t('pages.overview.moreAria')}
            onclick={(e) => {
              e.stopPropagation();
              moreMenuOpen = !moreMenuOpen;
            }}
          >
            ⋮
          </button>
          {#if moreMenuOpen}
            <div
              class="more-menu"
              role="menu"
              tabindex="-1"
              onclick={(e) => e.stopPropagation()}
              onkeydown={(e) => e.key === 'Escape' && (moreMenuOpen = false)}
            >
              <div class="menu-header">{t('pages.overview.statsPeriod')}</div>
              {#each INTERVALS as iv}
                <button
                  type="button"
                  class="menu-item"
                  class:active={interval === iv.value}
                  onclick={() => {
                    interval = iv.value;
                    moreMenuOpen = false;
                  }}
                >
                  <span class="tick">{interval === iv.value ? '✓' : ''}</span>
                  <span>{t(iv.labelKey)}</span>
                </button>
              {/each}
              {#if canRespawn}
                <div class="menu-divider"></div>
                <button
                  type="button"
                  class="menu-item danger"
                  onclick={() => {
                    moreMenuOpen = false;
                    respawnErr = '';
                    respawnStep = 1;
                  }}
                >
                  <span class="tick"></span>
                  <span>{t('pages.overview.respawnMenu')}</span>
                </button>
              {/if}
            </div>
          {/if}
        </div>
      </div>

      <!-- Exact official 2-column GCL / GPL .overview-rank-block row -->
      <div class="rank-row">
        <div class="rank-col">
          <div class="overview-block overview-rank-block overview-gcl">
            <div class="overview-rank-left">
              <div
                class="overview-level-icon"
                title={t('pages.overview.nextLevelTip', {
                  progress: fmtNum(gcl.progress),
                  total: fmtNum(gcl.total),
                  pct: gcl.progressPct.toFixed(1),
                })}
              >
                <div class="overview-level-icon-title">GCL</div>
                <div class="overview-level-num">{gcl.level}</div>
                <svg viewBox="0 0 110 110" aria-hidden="true">
                  <g transform="translate(55,55)">
                    <circle cx="0" cy="0" r={RING_R} class="ring-bg" />
                    <circle
                      cx="0"
                      cy="0"
                      r={RING_R}
                      class="ring-fg"
                      stroke-dasharray={RING_C}
                      stroke-dashoffset={ringOffset(gcl.progressPct)}
                      transform="rotate(-90)"
                    />
                  </g>
                </svg>
              </div>
              <div class="rank-text">
                <div class="gcl-title">{t('pages.overview.gclTitle')}</div>
                <div class="gcl-sub">
                  <span class="gcl-rooms">{t('pages.overview.roomsLabel')} <strong>{gcl.level}</strong></span>
                  <span class="gcl-cpu">{t('pages.overview.cpuLabel')} <strong>{session.user?.cpu ?? 0}</strong></span>
                </div>
              </div>
            </div>

            <div class="overview-rank-right">
              {#if myRankWorld}
                <div class="rank-line">
                  <span class="rank-icon">#{myRankWorld.rank}</span>
                  {#if currentSeasonName}<span class="rank-season">{t('pages.overview.inSeason', { season: currentSeasonName })}</span>{/if}
                </div>
              {:else}
                <div class="rank-line">
                  <span class="rank-icon-empty">{t('pages.overview.noRank')}</span>
                  {#if currentSeasonName}<span class="rank-season">{t('pages.overview.inSeason', { season: currentSeasonName })}</span>{/if}
                </div>
              {/if}
              <button type="button" class="rank-leaderboard" onclick={() => (ui.page = 'leaderboard')}>
                {t('pages.overview.viewLeaderboard')}
              </button>
            </div>
          </div>
        </div>

        <div class="rank-col">
          <div class="overview-block overview-rank-block overview-power">
            <div class="overview-rank-left">
              <div
                class="overview-level-icon"
                title={t('pages.overview.nextLevelTip', {
                  progress: fmtNum(gpl.progress),
                  total: fmtNum(gpl.total),
                  pct: gpl.progressPct.toFixed(1),
                })}
              >
                <div class="overview-level-icon-title">GPL</div>
                <div class="overview-level-num">{gpl.level}</div>
                <svg viewBox="0 0 110 110" aria-hidden="true">
                  <g transform="translate(55,55)">
                    <circle cx="0" cy="0" r={RING_R} class="ring-bg" />
                    <circle
                      cx="0"
                      cy="0"
                      r={RING_R}
                      class="ring-fg"
                      stroke-dasharray={RING_C}
                      stroke-dashoffset={ringOffset(gpl.progressPct)}
                      transform="rotate(-90)"
                    />
                  </g>
                </svg>
              </div>
              <div class="rank-text">
                <div class="power-title">{t('pages.overview.gplTitle')}</div>
                <button type="button" class="overview-power-btn" onclick={() => (ui.page = 'power')}>
                  {t('pages.overview.managePowerCreeps')}
                </button>
              </div>
            </div>

            <div class="overview-rank-right">
              {#if myRankPower}
                <div class="rank-line">
                  <span class="rank-icon">#{myRankPower.rank}</span>
                  {#if currentSeasonName}<span class="rank-season">{t('pages.overview.inSeason', { season: currentSeasonName })}</span>{/if}
                </div>
              {:else}
                <div class="rank-line">
                  <span class="rank-icon-empty">{t('pages.overview.noRank')}</span>
                  {#if currentSeasonName}<span class="rank-season">{t('pages.overview.inSeason', { season: currentSeasonName })}</span>{/if}
                </div>
              {/if}
              <button type="button" class="rank-leaderboard" onclick={() => (ui.page = 'leaderboard')}>
                {t('pages.overview.viewLeaderboard')}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Exact official <app-profile-stats normalize="false"> 7-column strip -->
      <ProfileStatsStrip stats={overviewTotals} normalize={false} dim={loading} />

      <!-- Exact official Rooms overview-block -->
      <div class="overview-block rooms-block">
        <div class="overview-rooms-controls">
          {#if viewMode === 'list'}
            <div class="controls-group">
              <label for="ov-graph-select">{t('pages.overview.graphLabel')}</label>
              <select id="ov-graph-select" class="off-select" bind:value={statName}>
                {#each STATS as s}
                  <option value={s.id}>{t(s.labelKey)}</option>
                {/each}
              </select>
            </div>
          {/if}
          <div class="view-toggle-group">
            <button
              type="button"
              class="view-btn"
              class:active={viewMode === 'list'}
              title={t('pages.overview.listView')}
              aria-label={t('pages.overview.listView')}
              onclick={() => (viewMode = 'list')}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z" />
              </svg>
            </button>
            <button
              type="button"
              class="view-btn"
              class:active={viewMode === 'grid'}
              title={t('pages.overview.gridView')}
              aria-label={t('pages.overview.gridView')}
              onclick={() => (viewMode = 'grid')}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z" />
              </svg>
            </button>
          </div>
        </div>

        {#if loading && rooms.length === 0}
          <div class="state-msg">{t('pages.overview.loadingRooms')}</div>
        {:else if error && rooms.length === 0}
          <div class="state-msg err">{error}</div>
        {:else if rooms.length === 0}
          <div class="state-msg">
            {t('pages.overview.noRooms')}
            <button type="button" class="link-inline" onclick={() => (ui.page = 'world')}>{t('pages.overview.goToWorld')}</button>
          </div>
        {:else if viewMode === 'grid'}
          <!-- Official .overview-rooms-grid -->
          <div class="overview-rooms overview-rooms-grid">
            {#each roomsByShard as grp (grp.shard ?? 'default')}
              <div class="overview-shard">
                <h2>
                  {grp.items.length === 1
                    ? t('pages.roomCountOne', { count: 1 })
                    : t('pages.roomCountMany', { count: grp.items.length })}
                  {#if grp.shard}
                    <span class="overview-shard__title">{t('pages.onShard', { shard: grp.shard })}</span>
                  {/if}
                </h2>
                <div class="grid-tiles">
                  {#each grp.items as r (`${r.shard ?? ''}:${r.room}`)}
                    <div class="room-preview-150">
                      <button
                        type="button"
                        class="thumb-btn"
                        title={t('pages.overview.viewRoomNamed', { room: r.room })}
                        onclick={() => jumpToRoom(r.room, r.shard)}
                      >
                        <RoomThumbnail room={r.room} shard={r.shard} size={150} />
                      </button>
                      <div class="room-title">
                        <button type="button" class="rt-name" onclick={() => jumpToRoom(r.room, r.shard)}>
                          {r.room}
                        </button>
                        <button
                          type="button"
                          class="rt-list-btn"
                          title={t('pages.overview.roomOverview')}
                          aria-label={t('pages.overview.roomOverviewFor', { room: r.room })}
                          onclick={(e) => {
                            e.stopPropagation();
                            openRoomDetail(r.room, r.shard);
                          }}
                        >
                          ☰
                        </button>
                      </div>
                    </div>
                  {/each}
                </div>
              </div>
            {/each}
          </div>
        {:else}
          <!-- Official .overview-rooms-list with .punchcard-header -->
          <div class="overview-rooms overview-rooms-list" class:dim={loading}>
            <div class="punchcard-header">
              {#each offsetLabels as lbl}
                <div class="punchcard-header-title">{lbl}</div>
              {/each}
            </div>
            {#each roomsByShard as grp (grp.shard ?? 'default')}
              <div class="overview-shard">
                {#if grp.shard && roomsByShard.length > 1}
                  <h2>
                    {grp.items.length === 1
                      ? t('pages.roomCountOne', { count: 1 })
                      : t('pages.roomCountMany', { count: grp.items.length })}
                    <span class="overview-shard__title">{t('pages.onShard', { shard: grp.shard })}</span>
                  </h2>
                {/if}
                {#each grp.items as r (`${r.shard ?? ''}:${r.room}`)}
                  <div class="room-item">
                    <div class="room-item-left">
                      <button
                        type="button"
                        class="room-preview-50"
                        title={t('pages.overview.viewRoomNamed', { room: r.room })}
                        onclick={() => jumpToRoom(r.room, r.shard)}
                      >
                        <RoomThumbnail room={r.room} shard={r.shard} size={50} />
                      </button>
                      <button
                        type="button"
                        class="room-title-link"
                        title={t('pages.overview.openRoomOverviewFor', { room: r.room })}
                        onclick={() => openRoomDetail(r.room, r.shard)}
                      >
                        {r.room}
                      </button>
                    </div>
                    <Punchcard
                      series={r.series}
                      maxScale={globalMax || r.peak}
                      color={activeStatMeta.color}
                      slots={offsetLabels.length}
                      unitLabel={t(activeStatMeta.unitKey)}
                    />
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </section>
  {/if}
</div>

{#if respawnStep > 0}
  <div class="modal-backdrop" role="presentation" onclick={() => !respawning && (respawnStep = 0)}>
    <div
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-label={t('pages.overview.respawnAria')}
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === 'Escape' && !respawning && (respawnStep = 0)}
    >
      <h3>{respawnStep === 1 ? t('pages.overview.respawnStep1Title') : t('pages.overview.respawnStep2Title')}</h3>
      <p>
        {#if respawnStep === 1}
          {t('pages.overview.respawnStep1Body')}
        {:else}
          {t('pages.overview.respawnStep2Body')}
        {/if}
      </p>
      {#if respawnErr}
        <div class="modal-err">{respawnErr}</div>
      {/if}
      <div class="modal-actions">
        <button type="button" class="md-btn" disabled={respawning} onclick={() => (respawnStep = 0)}>{t('pages.cancel')}</button>
        {#if respawnStep === 1}
          <button type="button" class="md-btn warn" onclick={() => (respawnStep = 2)}>{t('pages.overview.respawnContinue')}</button>
        {:else}
          <button type="button" class="md-btn danger" disabled={respawning} onclick={confirmRespawn}>
            {respawning ? t('pages.overview.respawning') : t('pages.overview.respawnConfirm')}
          </button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .page-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 48px;
  }

  /* Exact official section.game-overview & section.game-overview-room */
  .game-overview,
  .game-overview-room {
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
    padding: 18px 30px;
    margin-bottom: 20px;
    background: linear-gradient(to bottom, #333 0%, #2a2a2a 100%);
    box-shadow: 0 5px 8px rgba(0, 0, 0, 0.25);
  }
  .header-jumbotron.room-jumbo {
    min-height: 112px;
    padding-right: 120px;
  }
  .header-jumbotron h1 {
    margin: 0;
    color: #ffd180;
    font-size: 30px;
    font-weight: 400;
    line-height: 1.2;
  }
  .header-jumbotron .subtitle {
    margin-top: 6px;
    font-size: 14px;
    font-weight: 300;
    color: #999;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .header-jumbotron .subtitle span {
    color: #eee;
  }
  .owner-link {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    font: inherit;
    cursor: pointer;
  }
  .owner-link:hover {
    text-decoration: underline;
    color: #6ab0f3;
  }
  .mini-badge {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.4);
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

  /* Official .btn-more ellipsis dropdown */
  .btn-more {
    position: relative;
  }
  .more-trigger {
    width: 44px;
    height: 36px;
    border: none;
    border-radius: 2px;
    background: #3b3b3b;
    color: #ddd;
    font-size: 22px;
    line-height: 1;
    cursor: pointer;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
  }
  .more-trigger:hover {
    background: #494949;
    color: #fff;
  }
  .more-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 40;
    min-width: 165px;
    background: #2b2b2b;
    border: 1px solid #3f3f3f;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
    padding: 6px 0;
  }
  .menu-header {
    padding: 4px 14px;
    font-size: 11px;
    text-transform: uppercase;
    color: #777;
    letter-spacing: 0.4px;
  }
  .menu-item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    background: none;
    border: none;
    color: #ccc;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }
  .menu-item:hover {
    background: #383838;
    color: #fff;
  }
  .menu-item.active {
    color: #ffd180;
  }
  .menu-item.danger {
    color: #f96e76;
  }
  .menu-item .tick {
    width: 12px;
    font-size: 12px;
    color: #ffd180;
  }
  .menu-divider {
    height: 1px;
    background: #3a3a3a;
    margin: 5px 0;
  }

  .jumbo-room-preview {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    padding: 0;
    border: none;
    background: #1a1a1a;
    cursor: pointer;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
    overflow: hidden;
  }

  /* Official 2-column GCL / GPL rank blocks */
  .rank-row {
    display: flex;
    gap: 16px;
  }
  .rank-col {
    flex: 1;
    min-width: 0;
  }
  @media (max-width: 760px) {
    .rank-row {
      flex-direction: column;
    }
  }
  .overview-block {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.2);
    padding: 15px;
    text-align: left;
  }
  .overview-block h2 {
    margin: 0 0 12px 0;
    color: #ffd180;
    font-size: 20px;
    font-weight: 400;
  }
  .overview-rank-block {
    display: flex;
    align-items: center;
    font-weight: 300;
    position: relative;
  }
  .overview-rank-left {
    display: flex;
    align-items: center;
    height: 75px;
    min-width: 0;
  }
  /* Exact official 73x73 ring with GCL/GPL title ON TOP, number BELOW */
  .overview-level-icon {
    position: relative;
    width: 73px;
    height: 73px;
    border-radius: 50%;
    box-shadow: 0 3px 4px rgba(0, 0, 0, 0.4);
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    margin-right: 14px;
    flex-shrink: 0;
    cursor: default;
  }
  .overview-level-icon svg {
    position: absolute;
    inset: 0;
    width: 73px;
    height: 73px;
  }
  .overview-level-icon .ring-bg,
  .overview-level-icon .ring-fg {
    fill: transparent;
    stroke-width: 10;
  }
  .overview-level-icon .ring-bg {
    opacity: 0.2;
  }
  .overview-gcl .overview-level-icon {
    color: #a7ffeb;
  }
  .overview-gcl .ring-bg,
  .overview-gcl .ring-fg {
    stroke: #4db6ac;
  }
  .overview-power .overview-level-icon {
    color: #ff9a9a;
  }
  .overview-power .ring-bg,
  .overview-power .ring-fg {
    stroke: #c54444;
  }
  .overview-level-icon-title {
    font-size: 11px;
    font-weight: 300;
    line-height: 1;
    margin-bottom: 1px;
  }
  .overview-level-num {
    font-size: 27px;
    font-weight: 700;
    line-height: 1;
  }

  .rank-text {
    min-width: 0;
  }
  .gcl-title {
    color: #a7ffeb;
    font-size: 15px;
    font-weight: 300;
    white-space: nowrap;
  }
  .power-title {
    color: #ff9a9a;
    font-size: 15px;
    font-weight: 300;
    white-space: nowrap;
  }
  .gcl-sub {
    margin-top: 3px;
    font-size: 13px;
    color: #999;
    white-space: nowrap;
  }
  .gcl-sub strong {
    color: #ccc;
    font-weight: 400;
  }
  .gcl-cpu {
    margin-left: 9px;
  }
  /* Exact official .overview-power-btn */
  .overview-power-btn {
    margin-top: 5px;
    padding: 4px 10px;
    background: transparent;
    border: 1px solid #c54444;
    border-radius: 2px;
    color: #ffb7ba;
    font-size: 11px;
    font-weight: 300;
    cursor: pointer;
    white-space: nowrap;
  }
  .overview-power-btn:hover {
    background: rgba(197, 68, 68, 0.14);
  }

  /* Official right rank column */
  .overview-rank-right {
    margin-left: 14px;
    border-left: 1px solid #444;
    padding: 4px 0 4px 14px;
    flex-grow: 1;
    font-size: 13px;
    min-width: 0;
  }
  .rank-line {
    display: flex;
    align-items: baseline;
    gap: 5px;
    flex-wrap: wrap;
  }
  .rank-icon {
    font-size: 22px;
    font-weight: 400;
  }
  .rank-icon-empty {
    font-size: 14px;
  }
  .overview-gcl .rank-icon,
  .overview-gcl .rank-icon-empty {
    color: #a7ffeb;
  }
  .overview-power .rank-icon,
  .overview-power .rank-icon-empty {
    color: #ff9a9a;
  }
  .rank-season {
    font-size: 12px;
    color: #aaa;
  }
  .rank-leaderboard {
    display: block;
    margin-top: 3px;
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    font-size: 12.5px;
    cursor: pointer;
  }
  .rank-leaderboard:hover {
    text-decoration: underline;
    color: #6ab0f3;
  }

  /* Rooms overview-block & official .overview-rooms-controls */
  .rooms-block {
    position: relative;
    padding: 18px 20px;
  }
  .overview-rooms-controls {
    float: right;
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 10px;
  }
  .controls-group {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-right: 16px;
  }
  .controls-group label {
    color: #666;
    font-size: 13px;
  }
  .off-select {
    background: #2b2b2b;
    color: #ddd;
    border: 1px solid #444;
    border-radius: 2px;
    padding: 5px 10px;
    font-size: 13px;
    cursor: pointer;
  }
  .view-toggle-group {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .view-btn {
    width: 32px;
    height: 30px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: #888;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .view-btn:hover {
    background: rgba(255, 255, 255, 0.06);
    color: #ddd;
  }
  .view-btn.active {
    background: #3f51b5;
    color: #fff;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.35);
  }
  .view-btn svg {
    width: 18px;
    height: 18px;
    fill: currentColor;
  }

  .overview-rooms {
    clear: both;
    padding-top: 4px;
    transition: opacity 0.15s;
  }
  .overview-rooms.dim {
    opacity: 0.6;
  }
  .overview-shard {
    margin-bottom: 14px;
  }
  .overview-shard h2 {
    margin: 0 0 14px 0;
    font-size: 20px;
    font-weight: 400;
    color: #ffd180;
  }
  .overview-shard__title {
    font-weight: 300;
    color: #aaa;
    margin-left: 4px;
  }

  /* Official Grid view (150x150 thumbnails with hover indigo bar) */
  .grid-tiles {
    display: flex;
    flex-wrap: wrap;
    gap: 15px;
  }
  .room-preview-150 {
    position: relative;
    width: 150px;
    height: 150px;
    overflow: hidden;
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.35);
    background: #1a1a1a;
  }
  .thumb-btn {
    display: block;
    padding: 0;
    border: none;
    background: transparent;
    cursor: pointer;
  }
  .room-preview-150 .room-title {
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
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .room-preview-150:hover .room-title {
    bottom: 0;
  }
  .rt-name,
  .rt-list-btn {
    background: none;
    border: none;
    padding: 0;
    color: #fff;
    cursor: pointer;
  }
  .rt-name {
    font-size: 13px;
    font-weight: 500;
  }
  .rt-list-btn {
    font-size: 14px;
    opacity: 0.85;
  }
  .rt-list-btn:hover {
    opacity: 1;
    color: #ffd180;
  }

  /* Official List view with .punchcard-header */
  .punchcard-header {
    display: flex;
    justify-content: flex-end;
    margin-bottom: 4px;
  }
  .punchcard-header-title {
    text-align: center;
    width: 70px;
    font-size: 11px;
    color: #666;
    flex-shrink: 0;
  }
  .room-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px solid #333;
    min-height: 70px;
    padding: 0;
  }
  .room-item-left {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-shrink: 0;
  }
  .room-preview-50 {
    padding: 0;
    border: none;
    background: #1a1a1a;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
    cursor: pointer;
    overflow: hidden;
  }
  .room-title-link {
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
    min-width: 72px;
    text-align: left;
  }
  .room-title-link:hover {
    text-decoration: underline;
    color: #6ab0f3;
  }

  /* Single-room overview Graph section */
  .graph-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }
  .graph-head h2 {
    margin: 0;
  }
  .overview-graph.dim {
    opacity: 0.6;
  }
  .graph-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px solid #333;
    min-height: 70px;
  }
  .graph-label {
    font-size: 13.5px;
    color: #ccc;
    font-weight: 400;
    padding-right: 12px;
  }

  .link-inline {
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    font: inherit;
    cursor: pointer;
  }
  .link-inline:hover {
    text-decoration: underline;
  }
  .state-msg {
    clear: both;
    padding: 32px 0;
    text-align: center;
    color: #888;
    font-size: 13.5px;
  }
  .state-msg.err {
    color: #e79da7;
  }

  /* Respawn confirmation modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 200;
    background: rgba(0, 0, 0, 0.65);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .modal {
    width: 100%;
    max-width: 440px;
    background: #252525;
    border: 1px solid #3c3c3c;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
    padding: 22px 24px;
    color: #ccc;
  }
  .modal h3 {
    margin: 0 0 10px 0;
    font-size: 18px;
    font-weight: 400;
    color: #ffd180;
  }
  .modal p {
    margin: 0 0 18px 0;
    font-size: 13px;
    line-height: 1.55;
    color: #bbb;
  }
  .modal-err {
    margin-bottom: 12px;
    padding: 8px 10px;
    background: rgba(244, 67, 54, 0.14);
    border-left: 3px solid #ef5350;
    color: #ff9e9e;
    font-size: 12px;
  }
  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
  .md-btn {
    padding: 7px 14px;
    border: none;
    border-radius: 2px;
    background: #3a3a3a;
    color: #ddd;
    font-size: 12px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    cursor: pointer;
  }
  .md-btn.warn { background: #61411c; color: #ffd180; }
  .md-btn.danger { background: #b73b3b; color: #fff; }

  :global(html.is-mobile) .page-scroll {
    padding-bottom: calc(var(--sab) + 20px);
  }
  :global(html.is-mobile) .game-overview,
  :global(html.is-mobile) .game-overview-room {
    margin: 8px auto 0;
    padding: 0 8px;
  }
  :global(html.is-mobile) .fab-back {
    display: none;
  }
  :global(html.is-mobile) .header-jumbotron {
    padding: 7px 12px;
    margin-bottom: 6px;
    border-radius: 8px;
  }
  :global(html.is-mobile) .header-jumbotron.room-jumbo {
    min-height: 78px;
    padding-left: 10px;
    padding-right: 84px;
    justify-content: flex-start;
    gap: 10px;
  }
  :global(html.is-mobile) .header-jumbotron.room-jumbo .fab-back {
    display: inline-flex;
    position: static;
    transform: none;
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: rgba(63, 81, 181, 0.28);
    border: 1px solid rgba(121, 134, 203, 0.45);
    color: #d6deff;
    box-shadow: none;
    flex-shrink: 0;
  }
  :global(html.is-mobile) .header-jumbotron.room-jumbo .fab-back:active {
    background: rgba(63, 81, 181, 0.5);
  }
  :global(html.is-mobile) .header-jumbotron.room-jumbo .fab-back svg {
    width: 20px;
    height: 20px;
  }
  :global(html.is-mobile) .jumbo-room-preview :global(canvas) {
    width: 68px !important;
    height: 68px !important;
  }
  :global(html.is-mobile) .header-jumbotron h1 {
    font-size: 18px;
  }
  :global(html.is-mobile) .header-jumbotron .subtitle {
    margin-top: 3px;
    font-size: 11.5px;
  }
  :global(html.is-mobile) .more-trigger {
    width: 34px;
    height: 30px;
    font-size: 18px;
  }
  :global(html.is-mobile) .rank-row {
    gap: 8px;
    margin-bottom: 8px;
  }
  :global(html.is-mobile) .overview-block {
    padding: 10px 10px;
    border-radius: 8px;
  }
  :global(html.is-mobile) .overview-block h2,
  :global(html.is-mobile) .overview-shard h2 {
    font-size: 14px;
    margin: 0 0 8px 0;
  }
  :global(html.is-mobile) .overview-rank-block {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  :global(html.is-mobile) .overview-rank-left {
    height: auto;
    flex: 1 1 auto;
  }
  :global(html.is-mobile) .overview-level-icon {
    width: 50px;
    height: 50px;
    margin-right: 10px;
  }
  :global(html.is-mobile) .overview-level-icon svg {
    width: 50px;
    height: 50px;
  }
  :global(html.is-mobile) .overview-level-icon-title {
    font-size: 9px;
  }
  :global(html.is-mobile) .overview-level-num {
    font-size: 18px;
  }
  :global(html.is-mobile) .gcl-title,
  :global(html.is-mobile) .power-title {
    font-size: 12.5px;
    white-space: normal;
  }
  :global(html.is-mobile) .gcl-sub {
    font-size: 11px;
    white-space: normal;
  }
  :global(html.is-mobile) .gcl-cpu {
    margin-left: 6px;
  }
  :global(html.is-mobile) .overview-power-btn {
    margin-top: 4px;
    padding: 3px 8px;
    font-size: 10.5px;
  }
  :global(html.is-mobile) .overview-rank-right {
    margin-left: 4px;
    margin-top: 0;
    border-left: 1px solid #3c3c3c;
    border-top: none;
    padding: 2px 0 2px 10px;
    flex: 0 0 auto;
    text-align: right;
  }
  :global(html.is-mobile) .rank-line {
    justify-content: flex-end;
    gap: 3px;
  }
  :global(html.is-mobile) .rank-icon {
    font-size: 16px;
  }
  :global(html.is-mobile) .rank-icon-empty {
    font-size: 11.5px;
  }
  :global(html.is-mobile) .rank-season {
    font-size: 10px;
  }
  :global(html.is-mobile) .rank-leaderboard {
    margin-left: auto;
    font-size: 11px;
  }
  :global(html.is-mobile) .rooms-block {
    padding: 10px;
  }
  :global(html.is-mobile) .overview-rooms-controls {
    float: none;
    flex-wrap: nowrap;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  :global(html.is-mobile) .view-toggle-group {
    margin-left: auto;
    gap: 4px;
  }
  :global(html.is-mobile) .controls-group {
    margin-right: 0;
    flex: 1 1 auto;
  }
  :global(html.is-mobile) .controls-group label {
    font-size: 11.5px;
  }
  :global(html.is-mobile) .off-select {
    padding: 4px 8px;
    font-size: 11.5px;
  }
  :global(html.is-mobile) .grid-tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  :global(html.is-mobile) .room-preview-150 {
    width: 100%;
    height: auto;
    aspect-ratio: 1 / 1;
    border-radius: 5px;
  }
  :global(html.is-mobile) .thumb-btn {
    width: 100%;
    height: 100%;
  }
  :global(html.is-mobile) .room-preview-150 :global(canvas) {
    width: 100% !important;
    height: 100% !important;
  }
  :global(html.is-mobile) .room-preview-150 .room-title {
    bottom: 0;
    height: 22px;
    line-height: 22px;
    padding: 0 5px;
    background-color: rgba(34, 42, 84, 0.86);
  }
  :global(html.is-mobile) .rt-name {
    font-size: 10.5px;
    font-family: var(--font-mono);
  }
  :global(html.is-mobile) .rt-list-btn {
    font-size: 11px;
  }
  :global(html.is-mobile) .overview-rooms-list,
  :global(html.is-mobile) .overview-graph {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }
  :global(html.is-mobile) .punchcard-header-title {
    width: 40px;
    font-size: 9.5px;
  }
  :global(html.is-mobile) .room-item,
  :global(html.is-mobile) .graph-item {
    min-height: 46px;
  }
  :global(html.is-mobile) .room-item-left {
    gap: 8px;
  }
  :global(html.is-mobile) .room-preview-50 :global(canvas) {
    width: 34px !important;
    height: 34px !important;
  }
  :global(html.is-mobile) .room-title-link {
    font-size: 12px;
    min-width: 54px;
  }
  :global(html.is-mobile) .graph-label {
    font-size: 11.5px;
    padding-right: 8px;
    white-space: nowrap;
  }
</style>
