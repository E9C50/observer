<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { gclLevel, gplLevel, fmtNum, fmtRound } from '../../lib/game/format';
  import PageBar from './PageBar.svelte';
  import { badgeUrl, fmtCredits, jumpToRoom } from './helpers';

  interface ProfileStatItem {
    key: string;
    label: string;
    color: string;
    total: number;
    perTick: number;
  }

  const STAT_META = [
    { key: 'energyHarvested', label: 'Energy harvested', color: '#FFE56D' },
    { key: 'energyConstruction', label: 'Construction', color: '#84B012' },
    { key: 'energyCreeps', label: 'Creeps', color: '#50D7F9' },
    { key: 'energyControl', label: 'Control', color: '#A7FFEB' },
    { key: 'creepsProduced', label: 'Creeps built', color: '#7986CB' },
    { key: 'creepsLost', label: 'Creeps lost', color: '#FF7B7B' },
    { key: 'powerProcessed', label: 'Power', color: '#FF5252' },
  ];

  const INTERVALS = [
    { value: 8, label: '1 hour' },
    { value: 180, label: '24 hours' },
    { value: 1440, label: '7 days' },
  ];

  let targetUsername = $derived(ui.profileUsername || session.user?.username || '');
  let isSelf = $derived(
    !ui.profileUsername || ui.profileUsername.toLowerCase() === (session.user?.username || '').toLowerCase(),
  );

  let loading = $state(true);
  let error = $state('');
  let userObj = $state<any>(null);
  let roomsByShard = $state<{ shard: string | null; rooms: string[] }[]>([]);
  let interval = $state(180);
  let stats = $state<ProfileStatItem[]>([]);
  let statsLoading = $state(false);
  let powerCreepsCount = $state<number | null>(null);
  let badgeFailed = $state(false);

  let gcl = $derived(gclLevel(userObj?.gcl || 0));
  let gpl = $derived(gplLevel(userObj?.power || 0));
  let avatarUrl = $derived(userObj?.username ? badgeUrl(userObj.username) : '');
  let totalRooms = $derived(roomsByShard.reduce((s, b) => s + b.rooms.length, 0));

  async function loadProfile() {
    if (!session.api) return;
    loading = true;
    error = '';
    badgeFailed = false;
    try {
      if (isSelf) {
        const me = await session.api.me().catch(() => session.user);
        if (me) {
          session.user = me;
          userObj = me;
        } else {
          userObj = session.user;
        }
      } else {
        const found = await session.api.userFind({ username: targetUsername });
        userObj = found?.user || null;
        if (!userObj) error = `User "${targetUsername}" not found`;
      }

      if (userObj?._id) {
        const r = await session.api.userRooms(userObj._id).catch(() => null);
        const groups: { shard: string | null; rooms: string[] }[] = [];
        if (r?.shards && typeof r.shards === 'object') {
          for (const [sh, list] of Object.entries(r.shards)) {
            if (Array.isArray(list) && list.length > 0) groups.push({ shard: sh, rooms: list.map(String) });
          }
        } else if (Array.isArray(r?.rooms) && r.rooms.length > 0) {
          groups.push({ shard: session.shard, rooms: r.rooms.map(String) });
        }
        roomsByShard = groups;
        await loadStats(userObj._id);
      }

      if (isSelf) {
        session.api.powerCreepsList().then((res) => {
          if (Array.isArray(res?.list)) powerCreepsCount = res.list.length;
        }).catch(() => {});
      }
    } catch (e: any) {
      error = e?.message || 'Failed to load profile';
    } finally {
      loading = false;
    }
  }

  async function loadStats(uid: string) {
    if (!session.api) return;
    statsLoading = true;
    try {
      const res = await session.api.userStats(uid, interval);
      const raw = res?.stats || res || {};
      const ticksApprox = interval === 8 ? 1200 : interval === 180 ? 28800 : 201600;
      stats = STAT_META.map((m) => {
        const val = Number(raw[m.key]) || 0;
        return {
          ...m,
          total: val,
          perTick: val / ticksApprox,
        };
      });
    } catch {
      stats = [];
    } finally {
      statsLoading = false;
    }
  }

  onMount(() => {
    loadProfile();
  });

  function switchInterval(iv: number) {
    interval = iv;
    if (userObj?._id) loadStats(userObj._id);
  }
</script>

<div class="page-scroll">
  <section class="profile">
    <PageBar
      title={userObj?.username || targetUsername || 'Profile'}
      subtitle={isSelf
        ? `${session.server?.name ?? ''}${session.shard ? ` · ${session.shard}` : ''} · My Profile`
        : `${session.server?.name ?? ''} · Player Profile`}
      maxWidth="900px"
    >
      {#snippet leading()}
        <div class="portrait">
          {#if avatarUrl && !badgeFailed}
            <img src={avatarUrl} alt="" onerror={() => (badgeFailed = true)} />
          {:else}
            <span class="portrait-fallback">{(targetUsername || '?').slice(0, 1).toUpperCase()}</span>
          {/if}
        </div>
      {/snippet}
      {#snippet actions()}
        <div class="header-rings">
          <div class="ring-circle gcl" title="Global Control Level {gcl.level} ({fmtNum(userObj?.gcl || 0)})">
            <div class="num">{gcl.level}</div>
            <div class="lbl">GCL</div>
          </div>
          <div class="ring-circle power" title="Global Power Level {gpl.level} ({fmtNum(userObj?.power || 0)})">
            <div class="num">{gpl.level}</div>
            <div class="lbl">POWER</div>
          </div>
        </div>
        {#if isSelf}
          <button type="button" class="md-btn primary" onclick={() => (ui.page = 'settings')}>Manage account</button>
        {:else}
          <button type="button" class="md-btn primary" onclick={() => (ui.page = 'messages')}>Send message</button>
        {/if}
      {/snippet}
    </PageBar>

    <div class="profile-body">
      {#if loading}
        <div class="state-msg">Loading profile…</div>
      {:else if error}
        <div class="state-msg err">{error}</div>
      {:else if userObj}
        <!-- Official 7-column .profile-stats strip -->
        <div class="stats-header">
          <span class="stats-lbl">Statistics for:</span>
          <div class="iv-pills">
            {#each INTERVALS as iv}
              <button
                type="button"
                class="iv-pill"
                class:active={interval === iv.value}
                onclick={() => switchInterval(iv.value)}
              >
                {iv.label}
              </button>
            {/each}
          </div>
        </div>

        <div class="profile-stats" class:dim={statsLoading}>
          {#each stats.length ? stats : STAT_META.map((m) => ({ ...m, total: 0, perTick: 0 })) as st (st.key)}
            <div class="stat-card">
              <div class="stat-title">{st.label}</div>
              <div class="stat-value" style="color:{st.color}" title={fmtNum(st.total)}>
                {fmtRound(st.total)}
              </div>
              <div class="stat-per-tick" style="border-color:{st.color}44">
                {st.perTick >= 1 ? st.perTick.toFixed(1) : st.perTick.toFixed(2)}/tick
              </div>
            </div>
          {/each}
        </div>

        <!-- Account Information block (official .account-block style) -->
        {#if isSelf}
          <div class="profile-block">
            <div class="block-head">
              <h2>Account Information</h2>
              <div class="head-btns">
                <button type="button" class="md-btn" onclick={() => (ui.page = 'power')}>Power Creeps</button>
                <button type="button" class="md-btn primary" onclick={() => (ui.page = 'settings')}>Account &amp; Settings</button>
              </div>
            </div>

            <div class="info-grid">
              <div class="info-row">
                <span class="k">Username</span>
                <span class="v strong">{userObj.username}</span>
              </div>
              <div class="info-row">
                <span class="k">User ID</span>
                <span class="v mono">{userObj._id}</span>
              </div>
              {#if userObj.email}
                <div class="info-row">
                  <span class="k">Email</span>
                  <span class="v">{userObj.email}</span>
                </div>
              {/if}
              <div class="info-row">
                <span class="k">CPU Limit</span>
                <span class="v accent">{userObj.cpu ?? 0}</span>
              </div>
              <div class="info-row">
                <span class="k">Credits</span>
                <span class="v amber">{fmtCredits(userObj.money ?? 0)}</span>
              </div>
              <div class="info-row">
                <span class="k">GCL Progress</span>
                <span class="v">{fmtRound(gcl.progress)} / {fmtRound(gcl.total)} ({gcl.progressPct.toFixed(1)}%)</span>
              </div>
              <div class="info-row">
                <span class="k">GPL Progress</span>
                <span class="v">{fmtRound(gpl.progress)} / {fmtRound(gpl.total)} ({gpl.progressPct.toFixed(1)}%)</span>
              </div>
              <div class="info-row">
                <span class="k">Power Creeps</span>
                <span class="v">
                  {#if powerCreepsCount !== null}
                    <button type="button" class="link-inline" onclick={() => (ui.page = 'power')}>
                      {powerCreepsCount} Power {powerCreepsCount === 1 ? 'Creep' : 'Creeps'}
                    </button>
                  {:else}
                    —
                  {/if}
                </span>
              </div>
              {#if userObj.resources}
                <div class="info-row">
                  <span class="k">Account Resources</span>
                  <span class="v res-inline">
                    <span class="res-chip cpu">CPU Unlock: {userObj.resources.cpuUnlock || 0}</span>
                    <span class="res-chip px">Pixels: {userObj.resources.pixel || 0}</span>
                    <span class="res-chip key">Keys: {userObj.resources.accessKey || 0}</span>
                  </span>
                </div>
              {/if}
            </div>
          </div>
        {/if}

        <!-- Controlled Rooms block -->
        <div class="profile-block">
          <div class="block-head">
            <h2>Controlled Rooms</h2>
            <span class="muted-count">{totalRooms} {totalRooms === 1 ? 'room' : 'rooms'}</span>
          </div>
          {#if roomsByShard.length === 0}
            <div class="empty-msg">No controlled rooms on this server.</div>
          {:else}
            {#each roomsByShard as group (group.shard ?? 'default')}
              {#if group.shard}
                <div class="shard-sub">{group.shard} ({group.rooms.length})</div>
              {/if}
              <div class="room-chips">
                {#each group.rooms as rm (rm)}
                  <button type="button" class="room-chip" onclick={() => jumpToRoom(rm, group.shard)}>
                    {rm}
                  </button>
                {/each}
              </div>
            {/each}
          {/if}
        </div>
      {/if}
    </div>
  </section>
</div>

<style>
  .page-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 40px;
  }
  .profile {
    width: 100%;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }
  .portrait {
    width: 50px;
    height: 50px;
    border-radius: 50%;
    overflow: hidden;
    background: #444;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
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
  .header-rings {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  /* Official 73x73 GCL & Power circles from app.css section.profile */
  .ring-circle {
    width: 68px;
    height: 68px;
    border-radius: 50%;
    background: #333;
    box-shadow: 0 3px 4px rgba(0, 0, 0, 0.4);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    line-height: 1;
    cursor: default;
  }
  .ring-circle.gcl {
    border: 5px solid #4db6ac;
    color: #a7ffeb;
  }
  .ring-circle.power {
    border: 5px solid #c54444;
    color: #ff9a9a;
  }
  .ring-circle .num {
    font-size: 24px;
    font-weight: 700;
  }
  .ring-circle .lbl {
    font-size: 10px;
    font-weight: 300;
    margin-top: 2px;
  }

  .profile-body {
    max-width: 900px;
    margin: 18px auto 0 auto;
    padding: 0 24px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .stats-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: -8px;
  }
  .stats-lbl {
    font-size: 12px;
    color: #888;
  }
  .iv-pills {
    display: inline-flex;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    overflow: hidden;
  }
  .iv-pill {
    background: #252525;
    border: none;
    border-right: 1px solid #3c3c3c;
    color: #999;
    padding: 4px 10px;
    font-size: 11px;
    cursor: pointer;
  }
  .iv-pill:last-child {
    border-right: none;
  }
  .iv-pill:hover {
    background: #333;
    color: #ddd;
  }
  .iv-pill.active {
    background: #3f51b5;
    color: #fff;
  }

  /* Official 7-column .profile-stats */
  .profile-stats {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 10px;
    transition: opacity 0.15s;
  }
  .profile-stats.dim {
    opacity: 0.6;
  }
  @media (max-width: 820px) {
    .profile-stats {
      grid-template-columns: repeat(auto-fill, minmax(115px, 1fr));
    }
  }
  .stat-card {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.25);
    padding: 12px 6px 10px;
    text-align: center;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 6px;
  }
  .stat-title {
    font-size: 10px;
    text-transform: uppercase;
    color: #999;
    line-height: 1.25;
    min-height: 25px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .stat-value {
    font-size: 22px;
    font-weight: 300;
    font-variant-numeric: tabular-nums;
  }
  .stat-per-tick {
    border-top: 1px solid #3a3a3a;
    margin: 2px 8px 0;
    padding-top: 4px;
    font-size: 10px;
    color: #888;
    font-variant-numeric: tabular-nums;
  }

  .profile-block {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.25);
    padding: 16px 20px;
  }
  .block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }
  .block-head h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 400;
    color: #ffd180;
  }
  .head-btns {
    display: flex;
    gap: 8px;
  }
  .muted-count {
    font-size: 12px;
    color: #888;
  }

  .info-grid {
    display: flex;
    flex-direction: column;
  }
  .info-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 0;
    border-bottom: 1px solid #333;
    font-size: 13px;
  }
  .info-row:last-child {
    border-bottom: none;
  }
  .info-row .k {
    color: #888;
    flex-shrink: 0;
  }
  .info-row .v {
    color: #ddd;
    text-align: right;
  }
  .info-row .v.strong {
    font-weight: 600;
    color: #fff;
  }
  .info-row .v.mono {
    font-family: var(--font-mono);
    font-size: 12px;
    color: #999;
  }
  .info-row .v.accent {
    color: #4db6ac;
    font-weight: 600;
  }
  .info-row .v.amber {
    color: #ffd180;
    font-variant-numeric: tabular-nums;
  }
  .res-inline {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .res-chip {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 2px;
    background: #2c2c2c;
  }
  .res-chip.cpu { color: #47b165; }
  .res-chip.px { color: #ff7378; }
  .res-chip.key { color: #ccbc30; }

  .shard-sub {
    margin: 10px 0 6px;
    font-size: 11px;
    text-transform: uppercase;
    color: #888;
    letter-spacing: 0.4px;
  }
  .room-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .room-chip {
    padding: 5px 10px;
    background: #2c2c2c;
    border: 1px solid #3d3d3d;
    border-radius: 2px;
    color: #428bca;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .room-chip:hover {
    background: #363636;
    border-color: #3f51b5;
    color: #6ab0f3;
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
  .empty-msg,
  .state-msg {
    padding: 20px 0;
    text-align: center;
    color: #888;
    font-size: 13px;
  }
  .state-msg.err {
    color: #e79da7;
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
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  }
  .md-btn:hover {
    background: #484848;
  }
  .md-btn.primary {
    background: #3f51b5;
    color: #fff;
  }
  .md-btn.primary:hover {
    background: #4d5ec1;
  }
</style>
