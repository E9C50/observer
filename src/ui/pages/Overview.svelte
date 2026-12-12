<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { gclLevel, gplLevel, fmtNum, fmtRound } from '../../lib/game/format';
  import PageBar from './PageBar.svelte';
  import { badgeUrl, fmtCredits, jumpToRoom } from './helpers';

  interface StatPoint {
    value: number;
    endTime?: number;
  }

  interface RoomStatCard {
    room: string;
    shard: string | null;
    total: number;
    series: StatPoint[];
    peak: number;
  }

  const STATS: { id: string; label: string }[] = [
    { id: 'energyHarvested', label: 'Energy harvested' },
    { id: 'energyConstruction', label: 'Energy spent on construction' },
    { id: 'energyCreeps', label: 'Energy spent on creeps' },
    { id: 'energyControl', label: 'Energy spent on control' },
    { id: 'creepsProduced', label: 'Creeps produced' },
    { id: 'creepsLost', label: 'Creeps lost' },
    { id: 'powerProcessed', label: 'Power processed' },
  ];

  const INTERVALS: { value: number; label: string; desc: string }[] = [
    { value: 8, label: '1h', desc: 'Last 1 hour' },
    { value: 180, label: '24h', desc: 'Last 24 hours' },
    { value: 1440, label: '7d', desc: 'Last 7 days' },
  ];

  const RING_R = 32;
  const RING_C = 2 * Math.PI * RING_R;

  let statName = $state('energyHarvested');
  let interval = $state(8);
  let normalizeScale = $state(false);
  let loading = $state(false);
  let error = $state('');
  let rooms = $state<RoomStatCard[]>([]);
  let globalMax = $state(0);
  let usedFallback = $state(false);
  let powerCreepCount = $state<number | null>(null);
  let myRankWorld = $state<{ rank: number; score: number } | null>(null);
  let myRankPower = $state<{ rank: number; score: number } | null>(null);

  // Double-confirmation respawn modal state
  let respawnStep = $state<0 | 1 | 2>(0);
  let respawning = $state(false);
  let respawnErr = $state('');

  let gcl = $derived(gclLevel(session.user?.gcl || 0));
  let gpl = $derived(gplLevel(session.user?.power || 0));
  let myBadge = $derived(session.user?.username ? badgeUrl(session.user.username) : '');
  let badgeFailed = $state(false);
  let totalAllRooms = $derived(rooms.reduce((acc, r) => acc + r.total, 0));
  let canRespawn = $derived(session.worldStatus === 'normal' || session.worldStatus === 'lost');

  let reqSeq = 0;

  function parseSeries(raw: any): StatPoint[] {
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
    usedFallback = false;

    let collected: RoomStatCard[] = [];
    let maxVal = 0;

    try {
      const res = await session.api.userOverview(interval, statName);
      if (seq !== reqSeq) return;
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
      error = e?.message || 'Overview endpoint unavailable';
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
        if (collected.length > 0) {
          usedFallback = true;
          error = '';
        }
      } catch {
        /* ignore */
      }
    }

    if (seq !== reqSeq) return;
    rooms = collected;
    globalMax = maxVal;
    loading = false;
  }

  $effect(() => {
    void [statName, interval];
    loadOverview();
  });

  onMount(() => {
    session.api?.me().then((me) => { if (me) session.user = me; }).catch(() => {});
    session.api?.worldStatus().then((ws) => { if (ws?.status) session.worldStatus = ws.status; }).catch(() => {});
    session.api?.powerCreepsList().then((r) => {
      if (Array.isArray(r?.list)) powerCreepCount = r.list.length;
    }).catch(() => {});
    if (session.user?.username && session.api) {
      const u = session.user.username;
      session.api.leaderboardFind(u, 'world').then((r) => {
        const entry = Array.isArray(r?.list) && r.list.length ? r.list[r.list.length - 1] : r;
        if (entry && typeof entry.rank === 'number') myRankWorld = { rank: entry.rank + 1, score: Number(entry.score) || 0 };
      }).catch(() => {});
      session.api.leaderboardFind(u, 'power').then((r) => {
        const entry = Array.isArray(r?.list) && r.list.length ? r.list[r.list.length - 1] : r;
        if (entry && typeof entry.rank === 'number') myRankPower = { rank: entry.rank + 1, score: Number(entry.score) || 0 };
      }).catch(() => {});
    }
  });

  function buildSparkPath(series: StatPoint[], maxScale: number, width = 220, height = 46): { line: string; area: string } {
    if (!series.length) return { line: '', area: '' };
    const top = Math.max(1, maxScale);
    const padY = 4;
    const usableH = height - padY * 2;
    const n = series.length;
    const pts = series.map((p, i) => {
      const x = n === 1 ? width / 2 : (i / (n - 1)) * width;
      const y = padY + usableH * (1 - Math.max(0, Math.min(1, p.value / top)));
      return [x, y] as const;
    });
    const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${height} L${pts[0][0].toFixed(1)},${height} Z`;
    return { line, area };
  }

  async function confirmRespawn() {
    if (!session.api || respawning) return;
    respawning = true;
    respawnErr = '';
    try {
      await session.api.respawn();
      session.worldStatus = 'empty';
      respawnStep = 0;
      ui.showToast('Respawn initiated — select a new room on the World Map');
      ui.page = 'world';
    } catch (e: any) {
      respawnErr = e?.message || 'Respawn failed';
    } finally {
      respawning = false;
    }
  }

  function ringOffset(pct: number): number {
    return RING_C * (1 - Math.max(0, Math.min(100, pct)) / 100);
  }
</script>

<div class="page-scroll">
  <section class="game-overview">
    <PageBar
      title="Overview"
      subtitle="{session.user?.username ?? ''} · {session.server?.name ?? ''}{session.shard ? ` · ${session.shard}` : ''}"
      maxWidth="900px"
    >
      {#snippet leading()}
        {#if myBadge && !badgeFailed}
          <img class="ov-badge" src={myBadge} alt="" onerror={() => (badgeFailed = true)} />
        {/if}
      {/snippet}
      {#snippet actions()}
        <button type="button" class="md-btn" onclick={() => ui.openProfile()}>Profile</button>
        <button type="button" class="md-btn primary" onclick={() => (ui.page = 'power')}>Power Creeps</button>
        {#if canRespawn}
          <button
            type="button"
            class="md-btn warn"
            onclick={() => {
              respawnErr = '';
              respawnStep = 1;
            }}
          >
            Respawn
          </button>
        {/if}
      {/snippet}
    </PageBar>

    <div class="overview-body">
      <!-- Official 2-column GCL / GPL .overview-block cards -->
      <div class="rank-grid">
        <div class="overview-block">
          <h2>Global Control Level</h2>
          <div class="rank-row">
            <div class="level-ring gcl">
              <svg viewBox="0 0 74 74" aria-hidden="true">
                <circle cx="37" cy="37" r={RING_R} class="ring-track" />
                <circle
                  cx="37"
                  cy="37"
                  r={RING_R}
                  class="ring-fill gcl-stroke"
                  stroke-dasharray={RING_C}
                  stroke-dashoffset={ringOffset(gcl.progressPct)}
                />
              </svg>
              <div class="ring-text">
                <div class="ring-num">{gcl.level}</div>
                <div class="ring-lbl">GCL</div>
              </div>
            </div>
            <div class="rank-info">
              <div class="rank-stat">
                <span class="k">Progress:</span>
                <span class="v" title="{fmtNum(gcl.progress)} / {fmtNum(gcl.total)}">
                  {fmtRound(gcl.progress)} / {fmtRound(gcl.total)} ({gcl.progressPct.toFixed(1)}%)
                </span>
              </div>
              <div class="rank-stat">
                <span class="k">Max rooms:</span>
                <span class="v">{gcl.level}</span>
              </div>
              {#if myRankWorld}
                <div class="rank-stat">
                  <span class="k">World rank:</span>
                  <button type="button" class="link-inline" onclick={() => (ui.page = 'leaderboard')}>
                    #{myRankWorld.rank} ({fmtRound(myRankWorld.score)})
                  </button>
                </div>
              {/if}
              <div class="rank-stat">
                <span class="k">CPU / Credits:</span>
                <span class="v">
                  {session.user?.cpu ?? 0} CPU · {fmtCredits(session.user?.money ?? 0)} cr
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="overview-block">
          <div class="block-head">
            <h2>Global Power Level</h2>
            <button type="button" class="link-inline" onclick={() => (ui.page = 'power')}>
              Manage Power Creeps →
            </button>
          </div>
          <div class="rank-row">
            <div class="level-ring gpl">
              <svg viewBox="0 0 74 74" aria-hidden="true">
                <circle cx="37" cy="37" r={RING_R} class="ring-track" />
                <circle
                  cx="37"
                  cy="37"
                  r={RING_R}
                  class="ring-fill gpl-stroke"
                  stroke-dasharray={RING_C}
                  stroke-dashoffset={ringOffset(gpl.progressPct)}
                />
              </svg>
              <div class="ring-text">
                <div class="ring-num">{gpl.level}</div>
                <div class="ring-lbl">GPL</div>
              </div>
            </div>
            <div class="rank-info">
              <div class="rank-stat">
                <span class="k">Progress:</span>
                <span class="v" title="{fmtNum(gpl.progress)} / {fmtNum(gpl.total)}">
                  {fmtRound(gpl.progress)} / {fmtRound(gpl.total)} ({gpl.progressPct.toFixed(1)}%)
                </span>
              </div>
              <div class="rank-stat">
                <span class="k">Total Power:</span>
                <span class="v">{fmtNum(session.user?.power ?? 0)}</span>
              </div>
              {#if powerCreepCount !== null}
                <div class="rank-stat">
                  <span class="k">Power Creeps:</span>
                  <button type="button" class="link-inline" onclick={() => (ui.page = 'power')}>
                    {powerCreepCount} created
                  </button>
                </div>
              {/if}
              {#if myRankPower}
                <div class="rank-stat">
                  <span class="k">Power rank:</span>
                  <button type="button" class="link-inline" onclick={() => (ui.page = 'leaderboard')}>
                    #{myRankPower.rank} ({fmtRound(myRankPower.score)})
                  </button>
                </div>
              {/if}
            </div>
          </div>
        </div>
      </div>

      <!-- Official Room Statistics block -->
      <div class="overview-block">
        <div class="stats-toolbar">
          <div class="stats-title">
            <h2>Room Statistics</h2>
            <span class="total-badge">
              {rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}
              {#if totalAllRooms > 0}
                · Total: <b>{fmtRound(totalAllRooms)}</b>
              {/if}
            </span>
          </div>

          <div class="stats-controls">
            <select class="off-select" bind:value={statName} aria-label="Statistic metric">
              {#each STATS as s}
                <option value={s.id}>{s.label}</option>
              {/each}
            </select>

            <div class="interval-group" role="group" aria-label="Time interval">
              {#each INTERVALS as iv}
                <button
                  type="button"
                  class="iv-btn"
                  class:active={interval === iv.value}
                  title={iv.desc}
                  onclick={() => (interval = iv.value)}
                >
                  {iv.label}
                </button>
              {/each}
            </div>

            <label class="norm-check" title="Use same vertical scale across all room graphs">
              <input type="checkbox" bind:checked={normalizeScale} />
              <span>Same scale</span>
            </label>
          </div>
        </div>

        {#if loading && rooms.length === 0}
          <div class="state-msg">Loading room statistics…</div>
        {:else if error && rooms.length === 0}
          <div class="state-msg err">{error}</div>
        {:else if rooms.length === 0}
          <div class="state-msg">
            No controlled rooms found.
            <button type="button" class="link-inline" onclick={() => (ui.page = 'world')}>Go to World Map</button>
          </div>
        {:else}
          {#if usedFallback}
            <div class="fallback-note">Room graph history unavailable on this server — showing controlled rooms list.</div>
          {/if}
          <div class="rooms-grid">
            {#each rooms as r (`${r.shard ?? ''}:${r.room}`)}
              {@const scale = normalizeScale ? globalMax : r.peak}
              {@const paths = buildSparkPath(r.series, scale)}
              <button
                type="button"
                class="room-card"
                onclick={() => jumpToRoom(r.room, r.shard)}
              >
                <div class="rc-top">
                  <div class="rc-name">
                    <span class="room-id">{r.room}</span>
                    {#if r.shard}
                      <span class="shard-pill">{r.shard}</span>
                    {/if}
                  </div>
                  <div class="rc-total" title={fmtNum(r.total)}>{fmtRound(r.total)}</div>
                </div>
                {#if r.series.length > 0}
                  <svg class="spark" viewBox="0 0 220 46" preserveAspectRatio="none" aria-hidden="true">
                    <path d={paths.area} class="spark-area" />
                    <path d={paths.line} class="spark-line" />
                  </svg>
                {:else}
                  <div class="spark-empty">Click to view room</div>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </section>
</div>

{#if respawnStep > 0}
  <div class="modal-backdrop" role="presentation" onclick={() => !respawning && (respawnStep = 0)}>
    <div
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm Respawn"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === 'Escape' && !respawning && (respawnStep = 0)}
    >
      <h3>{respawnStep === 1 ? 'Respawn in a new location?' : 'Final confirmation'}</h3>
      <p>
        {#if respawnStep === 1}
          Respawning will remove all your existing rooms, structures, creeps, and construction sites. Your GCL, GPL,
          Power Creeps, credits, and code remain intact.
        {:else}
          This action cannot be undone. Are you completely sure you want to destroy all your rooms and respawn?
        {/if}
      </p>
      {#if respawnErr}
        <div class="modal-err">{respawnErr}</div>
      {/if}
      <div class="modal-actions">
        <button type="button" class="md-btn" disabled={respawning} onclick={() => (respawnStep = 0)}>Cancel</button>
        {#if respawnStep === 1}
          <button type="button" class="md-btn warn" onclick={() => (respawnStep = 2)}>Continue</button>
        {:else}
          <button type="button" class="md-btn danger" disabled={respawning} onclick={confirmRespawn}>
            {respawning ? 'Respawning…' : 'Confirm Respawn'}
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
    padding-bottom: 40px;
  }
  .game-overview {
    width: 100%;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }
  .ov-badge {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.45);
    display: block;
  }
  .overview-body {
    max-width: 900px;
    margin: 20px auto 0 auto;
    padding: 0 24px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .rank-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px;
  }
  @media (max-width: 720px) {
    .rank-grid {
      grid-template-columns: 1fr;
    }
  }
  /* Official .overview-block */
  .overview-block {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.25);
    padding: 16px 18px;
    text-align: left;
  }
  .overview-block h2 {
    margin: 0 0 12px 0;
    font-size: 18px;
    font-weight: 400;
    color: #ffd180;
  }
  .block-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }
  .block-head h2 {
    margin: 0;
  }
  .rank-row {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  /* Official 73x73 circular GCL / GPL ring */
  .level-ring {
    position: relative;
    width: 74px;
    height: 74px;
    border-radius: 50%;
    background: #2c2c2c;
    box-shadow: 0 3px 4px rgba(0, 0, 0, 0.4);
    flex-shrink: 0;
  }
  .level-ring svg {
    position: absolute;
    inset: 0;
    width: 74px;
    height: 74px;
    transform: rotate(-90deg);
  }
  .ring-track {
    fill: none;
    stroke: #3a3a3a;
    stroke-width: 5.5;
  }
  .ring-fill {
    fill: none;
    stroke-width: 5.5;
    stroke-linecap: round;
    transition: stroke-dashoffset 0.35s ease;
  }
  .gcl-stroke {
    stroke: #4db6ac;
  }
  .gpl-stroke {
    stroke: #c54444;
  }
  .ring-text {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    line-height: 1;
  }
  .ring-num {
    font-size: 24px;
    font-weight: 700;
  }
  .level-ring.gcl .ring-num {
    color: #a7ffeb;
  }
  .level-ring.gpl .ring-num {
    color: #ff9a9a;
  }
  .ring-lbl {
    font-size: 10px;
    font-weight: 400;
    color: #aaa;
    margin-top: 2px;
    letter-spacing: 0.4px;
  }
  .rank-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 13px;
  }
  .rank-stat {
    display: flex;
    gap: 6px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .rank-stat .k {
    color: #888;
  }
  .rank-stat .v {
    color: #ddd;
    font-variant-numeric: tabular-nums;
  }
  .link-inline {
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .link-inline:hover {
    text-decoration: underline;
    color: #6ab0f3;
  }

  /* Room Stats */
  .stats-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 14px;
    padding-bottom: 12px;
    border-bottom: 1px solid #333;
  }
  .stats-title {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .stats-title h2 {
    margin: 0;
  }
  .total-badge {
    font-size: 12px;
    color: #888;
  }
  .total-badge b {
    color: #ddd;
    font-weight: 500;
  }
  .stats-controls {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .off-select {
    background: #2b2b2b;
    color: #ddd;
    border: 1px solid #444;
    border-radius: 2px;
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .interval-group {
    display: inline-flex;
    border: 1px solid #444;
    border-radius: 2px;
    overflow: hidden;
  }
  .iv-btn {
    background: #2b2b2b;
    border: none;
    border-right: 1px solid #444;
    color: #aaa;
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .iv-btn:last-child {
    border-right: none;
  }
  .iv-btn:hover {
    background: #383838;
    color: #fff;
  }
  .iv-btn.active {
    background: #3f51b5;
    color: #fff;
  }
  .norm-check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: #999;
    cursor: pointer;
  }
  .norm-check input {
    accent-color: #3f51b5;
  }

  .rooms-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 10px;
  }
  .room-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    background: #2a2a2a;
    border: 1px solid #353535;
    text-align: left;
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s;
  }
  .room-card:hover {
    background: #313131;
    border-color: #3f51b5;
  }
  .rc-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .rc-name {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .room-id {
    font-size: 14px;
    font-weight: 600;
    color: #eee;
  }
  .shard-pill {
    font-size: 10px;
    color: #999;
    background: #1e1e1e;
    padding: 1px 5px;
    border-radius: 2px;
  }
  .rc-total {
    font-size: 13px;
    font-weight: 500;
    color: #a7ffeb;
    font-variant-numeric: tabular-nums;
  }
  .spark {
    width: 100%;
    height: 44px;
    display: block;
    background: #1f1f1f;
  }
  .spark-area {
    fill: rgba(77, 182, 172, 0.18);
  }
  .spark-line {
    fill: none;
    stroke: #4db6ac;
    stroke-width: 1.5;
  }
  .spark-empty {
    height: 30px;
    display: flex;
    align-items: center;
    font-size: 11px;
    color: #666;
  }
  .state-msg {
    padding: 24px 0;
    text-align: center;
    color: #888;
    font-size: 13px;
  }
  .state-msg.err {
    color: #e79da7;
  }
  .fallback-note {
    margin-bottom: 10px;
    font-size: 12px;
    color: #888;
  }

  /* Official Material buttons */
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
    transition: background 0.15s;
  }
  .md-btn:hover:not(:disabled) {
    background: #484848;
  }
  .md-btn.primary {
    background: #3f51b5;
    color: #fff;
  }
  .md-btn.primary:hover:not(:disabled) {
    background: #4d5ec1;
  }
  .md-btn.warn {
    background: #5a3a18;
    color: #ffb74d;
  }
  .md-btn.warn:hover:not(:disabled) {
    background: #70491f;
  }
  .md-btn.danger {
    background: #c62828;
    color: #fff;
  }
  .md-btn.danger:hover:not(:disabled) {
    background: #d32f2f;
  }
  .md-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  /* Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.65);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1500;
  }
  .modal {
    width: 420px;
    max-width: 92vw;
    background: #2b2b2b;
    padding: 20px 24px;
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.6);
    color: #ccc;
  }
  .modal h3 {
    margin: 0 0 10px 0;
    color: #ffd180;
    font-size: 18px;
    font-weight: 400;
  }
  .modal p {
    margin: 0 0 16px 0;
    font-size: 13px;
    line-height: 1.5;
    color: #aaa;
  }
  .modal-err {
    margin-bottom: 12px;
    padding: 8px 10px;
    background: rgba(244, 67, 54, 0.15);
    color: #ff8a80;
    font-size: 12px;
  }
  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
