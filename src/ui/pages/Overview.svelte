<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { gclLevel, gplLevel, fmtNum, fmtShort } from '../../lib/game/format';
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

  const STATS: { id: string; label: string; short: string }[] = [
    { id: 'energyHarvested', label: 'Energy Harvested', short: 'Harvested' },
    { id: 'energyConstruction', label: 'Energy Construction', short: 'Construction' },
    { id: 'energyCreeps', label: 'Energy Creeps', short: 'Creeps' },
    { id: 'energyControl', label: 'Energy Control', short: 'Control' },
    { id: 'creepsProduced', label: 'Creeps Produced', short: 'Produced' },
    { id: 'creepsLost', label: 'Creeps Lost', short: 'Lost' },
    { id: 'powerProcessed', label: 'Power Processed', short: 'Power' },
  ];

  const INTERVALS: { value: number; label: string; range: [string, string] }[] = [
    { value: 8, label: '1h', range: ['-56m', 'now'] },
    { value: 180, label: '24h', range: ['-21h', 'now'] },
    { value: 1440, label: '7d', range: ['-6d', 'now'] },
  ];

  let statName = $state('energyHarvested');
  let interval = $state(8);
  let normalizeScale = $state(false);
  let loading = $state(false);
  let error = $state('');
  let rooms = $state<RoomStatCard[]>([]);
  let globalMax = $state(0);
  let usedFallback = $state(false);
  let badgeFailed = $state(false);

  // Double-confirmation respawn modal state: 0 = closed, 1 = step 1, 2 = step 2
  let respawnStep = $state<0 | 1 | 2>(0);
  let respawning = $state(false);
  let respawnErr = $state('');

  let gcl = $derived(gclLevel(session.user?.gcl || 0));
  let gpl = $derived(gplLevel(session.user?.power || 0));
  let myBadge = $derived(session.user?.badge ? badgeUrl(session.user?.username) : '');
  let activeInterval = $derived(INTERVALS.find((i) => i.value === interval) ?? INTERVALS[0]);
  let activeStat = $derived(STATS.find((s) => s.id === statName) ?? STATS[0]);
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

    // Also include any room key present in statsObj if rooms list was omitted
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

    // Fallback to user/rooms if overview returned empty or failed
    if (collected.length === 0 && session.userId && session.api) {
      try {
        const r = await session.api.userRooms(session.userId);
        if (seq !== reqSeq) return;
        if (r?.shards && typeof r.shards === 'object') {
          for (const [sh, list] of Object.entries(r.shards)) {
            if (!Array.isArray(list)) continue;
            for (const room of list) {
              collected.push({ room: String(room), shard: sh, total: 0, series: [], peak: 0 });
            }
          }
        } else if (Array.isArray(r?.rooms)) {
          for (const room of r.rooms) {
            collected.push({ room: String(room), shard: session.shard, total: 0, series: [], peak: 0 });
          }
        }
        if (collected.length > 0) {
          usedFallback = true;
          error = '';
        }
      } catch {
        /* keep existing error or empty state */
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
    // Refresh /me and worldStatus gently on page entry
    session.api?.me().then((me) => { if (me) session.user = me; }).catch(() => {});
    session.api?.worldStatus().then((ws) => { if (ws?.status) session.worldStatus = ws.status; }).catch(() => {});
  });

  function sparklineGeometry(series: StatPoint[], scaleMax: number) {
    const W = 240;
    const H = 64;
    const padX = 4;
    const padTop = 8;
    const padBottom = 6;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBottom;
    const denom = scaleMax > 0 ? scaleMax : 1;

    if (series.length === 0) return null;

    const coords = series.map((pt, i) => {
      const x = series.length === 1 ? padX + plotW / 2 : padX + (i / (series.length - 1)) * plotW;
      const ratio = Math.max(0, Math.min(1, pt.value / denom));
      const y = padTop + plotH * (1 - ratio);
      return { x, y, value: pt.value };
    });

    const line = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const baseY = (padTop + plotH).toFixed(1);
    const firstX = coords[0].x.toFixed(1);
    const lastX = coords[coords.length - 1].x.toFixed(1);
    const area = `M ${firstX},${baseY} L ${coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' L ')} L ${lastX},${baseY} Z`;

    return { W, H, coords, line, area, baseY: padTop + plotH };
  }

  function openRoom(card: RoomStatCard) {
    jumpToRoom(card.room, card.shard);
  }

  async function executeRespawn() {
    if (!session.api || respawning) return;
    respawning = true;
    respawnErr = '';
    try {
      await session.api.respawn();
      session.worldStatus = 'empty';
      respawnStep = 0;
      ui.showToast('Respawn initiated. Choose a room in the World view to place your new spawn.');
      await loadOverview();
    } catch (e: any) {
      respawnErr = e?.message || 'Respawn failed';
    } finally {
      respawning = false;
    }
  }
</script>

<div class="page">
  <PageBar title="Overview" subtitle="{session.server?.name ?? ''}{session.shard ? ` · ${session.shard}` : ''}">
    {#snippet actions()}
      <button class="ui-ghost-btn" onclick={loadOverview} disabled={loading}>
        {loading ? 'Loading…' : '↻ Refresh'}
      </button>
      {#if canRespawn}
        <button class="ui-danger-btn" onclick={() => ((respawnErr = ''), (respawnStep = 1))}>
          Respawn
        </button>
      {/if}
    {/snippet}
  </PageBar>

  <div class="scroll">
    <div class="container">
      <!-- Account summary grid -->
      <section class="summary-grid">
        <div class="card profile-card">
          <div class="avatar-wrap">
            {#if myBadge && !badgeFailed}
              <img
                src={myBadge}
                alt={session.user?.username ?? 'Badge'}
                class="badge-img"
                onerror={() => (badgeFailed = true)}
              />
            {:else}
              <div class="badge-fallback">{(session.user?.username || '?').slice(0, 2).toUpperCase()}</div>
            {/if}
          </div>
          <div class="profile-meta">
            <div class="username">{session.user?.username ?? '—'}</div>
            <div class="server-line">
              <span>{session.server?.name ?? 'Unknown server'}</span>
              {#if session.worldStatus}
                <span class="status-pill" class:normal={session.worldStatus === 'normal'} class:lost={session.worldStatus === 'lost'} class:empty={session.worldStatus === 'empty'}>
                  {session.worldStatus}
                </span>
              {/if}
            </div>
            <div class="shard-line">
              {#if session.shards.length > 0}
                {session.shards.length} {session.shards.length === 1 ? 'shard' : 'shards'} · active: <span class="amber">{session.shard}</span>
              {:else}
                Single-shard / Private server
              {/if}
            </div>
          </div>
        </div>

        <div class="card stat-card">
          <div class="card-head">
            <span class="card-label">Global Control Level</span>
            <span class="big-val accent">GCL {gcl.level}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill gcl" style="width: {Math.max(0, Math.min(100, gcl.progressPct))}%"></div>
          </div>
          <div class="card-foot">
            <span>{fmtShort(gcl.progress)} / {fmtShort(gcl.total)}</span>
            <span>{gcl.progressPct.toFixed(1)}%</span>
          </div>
        </div>

        <div class="card stat-card">
          <div class="card-head">
            <span class="card-label">Global Power Level</span>
            <span class="big-val power">GPL {gpl.level}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill gpl" style="width: {Math.max(0, Math.min(100, gpl.progressPct))}%"></div>
          </div>
          <div class="card-foot">
            <span>{fmtShort(gpl.progress)} / {fmtShort(gpl.total)}</span>
            <span>{gpl.progressPct.toFixed(1)}%</span>
          </div>
        </div>

        <div class="card stat-card">
          <div class="card-head">
            <span class="card-label">CPU Limit</span>
            <span class="big-val">{session.user?.cpu ?? '—'}</span>
          </div>
          <div class="metric-sub">
            Live usage: <span class="mono bright">{session.cpu.cpu}</span> / {session.user?.cpu ?? '—'}
          </div>
          <div class="card-foot">
            <span>Memory: {(session.cpu.memory / 1024).toFixed(1)} KB</span>
            <span>Tick: {session.gameTime ? fmtNum(session.gameTime) : '—'}</span>
          </div>
        </div>

        <div class="card stat-card">
          <div class="card-head">
            <span class="card-label">Credits</span>
            <span class="big-val amber">{fmtCredits(session.user?.money ?? 0)}</span>
          </div>
          <div class="metric-sub">
            Rooms controlled: <span class="bright">{rooms.length}</span>
          </div>
          <div class="card-foot">
            <button class="link-btn" onclick={() => (ui.page = 'market')}>Open Market →</button>
            <button class="link-btn" onclick={() => (ui.page = 'leaderboard')}>Leaderboard →</button>
          </div>
        </div>
      </section>

      <!-- Room statistics controls -->
      <section class="rooms-section">
        <div class="section-bar">
          <div class="section-title-group">
            <h2>Rooms</h2>
            <span class="pill-count">{rooms.length}</span>
            {#if totalAllRooms > 0}
              <span class="total-sum">
                Total {activeStat.label}: <b class="amber">{fmtNum(totalAllRooms)}</b>
              </span>
            {/if}
          </div>

          <div class="controls">
            <select class="ui-select" bind:value={statName} aria-label="Statistic">
              {#each STATS as st}
                <option value={st.id}>{st.label}</option>
              {/each}
            </select>

            <div class="segmented" role="group" aria-label="Interval">
              {#each INTERVALS as iv}
                <button class:active={interval === iv.value} onclick={() => (interval = iv.value)}>
                  {iv.label}
                </button>
              {/each}
            </div>

            <label class="toggle-inline" title="Scale each room chart independently">
              <input type="checkbox" bind:checked={normalizeScale} />
              <span>Normalize</span>
            </label>
          </div>
        </div>

        {#if error}
          <div class="banner warn">{error}</div>
        {/if}
        {#if usedFallback}
          <div class="banner info">
            Detailed overview telemetry is unavailable on this server; displaying owned rooms list.
          </div>
        {/if}

        {#if loading && rooms.length === 0}
          <div class="empty-card">Loading room statistics…</div>
        {:else if rooms.length === 0}
          <div class="empty-card">
            <div class="empty-title">No controlled rooms found</div>
            <div class="empty-sub">
              {#if session.worldStatus === 'empty'}
                You haven't placed a spawn yet. Head to the World view to choose a starting room.
              {:else}
                Rooms with claimed controllers will appear here with telemetry sparklines.
              {/if}
            </div>
            <button class="ui-btn primary-sm" onclick={() => (ui.page = 'world')}>Explore World</button>
          </div>
        {:else}
          <div class="rooms-grid">
            {#each rooms as card (card.shard ? `${card.shard}/${card.room}` : card.room)}
              {@const scaleMax = normalizeScale ? card.peak : Math.max(globalMax, card.peak)}
              {@const geo = sparklineGeometry(card.series, scaleMax)}
              {@const gradId = `spark-${(card.shard || 'x')}-${card.room}`}
              <button class="room-card" onclick={() => openRoom(card)}>
                <div class="room-head">
                  <div class="room-ident">
                    <span class="room-name">{card.room}</span>
                    {#if card.shard}
                      <span class="shard-tag">{card.shard}</span>
                    {/if}
                  </div>
                  <div class="room-total" title="{activeStat.label}: {fmtNum(card.total)}">
                    <span class="total-num">{card.series.length > 0 || card.total > 0 ? fmtShort(card.total) : '—'}</span>
                    <span class="total-lbl">{activeStat.short}</span>
                  </div>
                </div>

                <div class="spark-box">
                  {#if geo}
                    <svg viewBox="0 0 {geo.W} {geo.H}" class="spark-svg" preserveAspectRatio="none">
                      <defs>
                        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stop-color="#5973FF" stop-opacity="0.35" />
                          <stop offset="100%" stop-color="#5973FF" stop-opacity="0.02" />
                        </linearGradient>
                      </defs>
                      <line x1="4" y1={geo.baseY} x2={geo.W - 4} y2={geo.baseY} stroke="rgba(236,239,255,0.08)" stroke-width="1" />
                      <line x1="4" y1="32" x2={geo.W - 4} y2="32" stroke="rgba(236,239,255,0.05)" stroke-dasharray="3,3" stroke-width="1" />
                      <path d={geo.area} fill={`url(#${gradId})`} />
                      <polyline
                        points={geo.line}
                        fill="none"
                        stroke="#5973FF"
                        stroke-width="2"
                        stroke-linejoin="round"
                        stroke-linecap="round"
                      />
                      {#each geo.coords as pt, idx}
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={idx === geo.coords.length - 1 ? 3 : 1.75}
                          fill={idx === geo.coords.length - 1 ? '#FFD180' : '#5973FF'}
                        >
                          <title>{fmtNum(pt.value)}</title>
                        </circle>
                      {/each}
                    </svg>
                    <div class="spark-axis">
                      <span>{activeInterval.range[0]}</span>
                      <span>peak {fmtShort(card.peak)}</span>
                      <span>{activeInterval.range[1]}</span>
                    </div>
                  {:else}
                    <div class="spark-empty">
                      <svg viewBox="0 0 240 44" class="spark-svg muted-line" preserveAspectRatio="none">
                        <line x1="4" y1="36" x2="236" y2="36" stroke="rgba(236,239,255,0.12)" stroke-dasharray="4,4" stroke-width="1.5" />
                      </svg>
                      <span>No stats for this interval</span>
                    </div>
                  {/if}
                </div>

                <div class="room-foot">
                  <span>Open in World View</span>
                  <span class="go-arrow">→</span>
                </div>
              </button>
            {/each}
          </div>
        {/if}
      </section>
    </div>
  </div>
</div>

<!-- Double-confirmation Respawn Modal -->
{#if respawnStep > 0}
  <div class="modal-backdrop" role="presentation" onclick={() => !respawning && (respawnStep = 0)}>
    <div class="modal" role="dialog" aria-modal="true" aria-label="Confirm Respawn" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === 'Escape' && !respawning && (respawnStep = 0)}>
      {#if respawnStep === 1}
        <div class="modal-head danger">
          <h3>Respawn your empire?</h3>
          <span class="step-tag">Step 1 of 2</span>
        </div>
        <div class="modal-body">
          <p>
            Respawning will <strong>permanently destroy all your creeps, structures, construction sites, and unclaim all your rooms</strong> on this server.
          </p>
          <p class="muted-p">
            Your GCL, GPL, credits, and scripts are preserved. You will be able to choose a new starting room afterwards.
          </p>
        </div>
        <div class="modal-foot">
          <button class="ui-ghost-btn" onclick={() => (respawnStep = 0)}>Cancel</button>
          <button class="ui-danger-btn solid" onclick={() => (respawnStep = 2)}>I understand, continue →</button>
        </div>
      {:else}
        <div class="modal-head danger">
          <h3>Final Confirmation</h3>
          <span class="step-tag">Step 2 of 2</span>
        </div>
        <div class="modal-body">
          <p>
            Are you <strong>absolutely sure</strong> you want to respawn <strong>{session.user?.username}</strong>? This action cannot be undone.
          </p>
          {#if respawnErr}
            <div class="banner warn">{respawnErr}</div>
          {/if}
        </div>
        <div class="modal-foot">
          <button class="ui-ghost-btn" disabled={respawning} onclick={() => (respawnStep = 1)}>← Back</button>
          <button class="ui-danger-btn solid" disabled={respawning} onclick={executeRespawn}>
            {respawning ? 'Respawning…' : 'Confirm Respawn'}
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .scroll {
    flex: 1;
    overflow-y: auto;
    padding: 24px;
  }
  .container {
    max-width: 1240px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }

  .summary-grid {
    display: grid;
    grid-template-columns: minmax(250px, 1.45fr) repeat(4, minmax(175px, 1fr));
    gap: 14px;
  }
  @media (max-width: 1120px) {
    .summary-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .profile-card {
      grid-column: 1 / -1;
    }
  }
  @media (max-width: 600px) {
    .summary-grid {
      grid-template-columns: 1fr;
    }
  }
  .card {
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.06);
    border-radius: 4px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 10px;
  }
  .profile-card {
    flex-direction: row;
    align-items: center;
    justify-content: flex-start;
    gap: 14px;
  }
  .avatar-wrap {
    width: 56px;
    height: 56px;
    flex-shrink: 0;
    border-radius: 50%;
    overflow: hidden;
    background: #131416;
    border: 2px solid rgba(89, 115, 255, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .badge-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .badge-fallback {
    font-size: 18px;
    font-weight: 600;
    color: var(--ui-accent);
  }
  .profile-meta {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .username {
    font-size: 20px;
    font-weight: 500;
    color: var(--ui-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .server-line {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--ui-text-60);
    flex-wrap: wrap;
  }
  .shard-line {
    font-size: 12px;
    color: var(--ui-text-40);
  }
  .status-pill {
    padding: 1px 7px;
    border-radius: 10px;
    font-size: 10px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    background: rgba(236, 239, 255, 0.1);
    color: var(--ui-text-60);
  }
  .status-pill.normal {
    background: rgba(128, 212, 123, 0.16);
    color: var(--ui-success);
  }
  .status-pill.lost {
    background: rgba(255, 115, 120, 0.18);
    color: var(--ui-warning);
  }
  .status-pill.empty {
    background: rgba(255, 209, 128, 0.16);
    color: var(--amber);
  }

  .card-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .card-label {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: var(--ui-text-40);
    font-weight: 500;
  }
  .big-val {
    font-size: 19px;
    font-weight: 600;
    color: var(--ui-text);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .big-val.accent {
    color: var(--ui-accent);
  }
  .big-val.power {
    color: #ff7378;
  }
  .big-val.amber {
    color: var(--amber);
  }
  .progress-track {
    height: 6px;
    background: rgba(236, 239, 255, 0.08);
    border-radius: 3px;
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    border-radius: 3px;
    transition: width 0.35s ease;
  }
  .progress-fill.gcl {
    background: linear-gradient(90deg, var(--ui-primary), var(--ui-accent));
  }
  .progress-fill.gpl {
    background: linear-gradient(90deg, #b83b44, #ff7378);
  }
  .metric-sub {
    font-size: 12px;
    color: var(--ui-text-60);
  }
  .bright {
    color: var(--ui-text);
    font-weight: 500;
  }
  .card-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    color: var(--ui-text-40);
  }
  .link-btn {
    background: none;
    border: none;
    padding: 0;
    color: var(--ui-accent);
    font-size: 12px;
    cursor: pointer;
  }
  .link-btn:hover {
    color: var(--ui-accent-hover);
    text-decoration: underline;
  }

  .rooms-section {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .section-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
  }
  .section-title-group {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .pill-count {
    background: rgba(89, 115, 255, 0.18);
    color: var(--ui-accent);
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 10px;
  }
  .total-sum {
    font-size: 12px;
    color: var(--ui-text-60);
    margin-left: 6px;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .ui-select {
    height: 32px;
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.12);
    border-radius: 3px;
    color: var(--ui-text-80);
    padding: 0 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .ui-select:focus {
    border-color: var(--ui-accent);
    box-shadow: none;
  }
  .segmented {
    display: inline-flex;
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.1);
    border-radius: 3px;
    overflow: hidden;
  }
  .segmented button {
    background: none;
    border: none;
    padding: 6px 12px;
    font-size: 12px;
    color: var(--ui-text-60);
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
  }
  .segmented button:hover {
    color: var(--ui-text);
  }
  .segmented button.active {
    background: var(--ui-primary);
    color: #fff;
    font-weight: 500;
  }
  .toggle-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--ui-text-60);
    cursor: pointer;
  }

  .banner {
    padding: 10px 14px;
    border-radius: 4px;
    font-size: 12px;
  }
  .banner.warn {
    background: rgba(255, 115, 120, 0.12);
    border: 1px solid rgba(255, 115, 120, 0.3);
    color: var(--ui-warning);
  }
  .banner.info {
    background: rgba(89, 115, 255, 0.1);
    border: 1px solid rgba(89, 115, 255, 0.25);
    color: var(--ui-text-80);
  }

  .empty-card {
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.06);
    border-radius: 4px;
    padding: 40px 24px;
    text-align: center;
    color: var(--ui-text-60);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }
  .empty-title {
    font-size: 16px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .empty-sub {
    font-size: 13px;
    color: var(--ui-text-40);
    max-width: 440px;
  }
  .primary-sm {
    height: 36px;
    padding: 0 18px;
    font-size: 13px;
    margin-top: 6px;
  }

  .rooms-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(265px, 1fr));
    gap: 14px;
  }
  .room-card {
    text-align: left;
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.07);
    border-radius: 4px;
    padding: 14px 16px 12px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color 0.2s, box-shadow 0.2s, transform 0.15s;
  }
  .room-card:hover {
    border-color: rgba(89, 115, 255, 0.5);
    box-shadow: 0 4px 24px rgba(89, 115, 255, 0.12);
    transform: translateY(-1px);
  }
  .room-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
  }
  .room-ident {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .room-name {
    font-size: 16px;
    font-weight: 600;
    color: var(--amber);
    font-family: var(--font-mono);
  }
  .shard-tag {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 3px;
    background: rgba(89, 115, 255, 0.15);
    color: var(--ui-accent);
    font-weight: 500;
  }
  .room-total {
    text-align: right;
    display: flex;
    flex-direction: column;
  }
  .total-num {
    font-size: 15px;
    font-weight: 600;
    color: var(--ui-text);
  }
  .total-lbl {
    font-size: 10px;
    text-transform: uppercase;
    color: var(--ui-text-40);
  }

  .spark-box {
    background: rgba(15, 16, 18, 0.45);
    border-radius: 3px;
    padding: 6px 8px 4px;
  }
  .spark-svg {
    width: 100%;
    height: 64px;
    display: block;
  }
  .spark-svg.muted-line {
    height: 44px;
  }
  .spark-axis {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    color: var(--ui-text-40);
    margin-top: 2px;
  }
  .spark-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding-bottom: 4px;
    font-size: 11px;
    color: var(--ui-text-40);
  }

  .room-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    color: var(--ui-text-40);
    padding-top: 2px;
  }
  .room-card:hover .room-foot {
    color: var(--ui-accent);
  }
  .go-arrow {
    transition: transform 0.2s;
  }
  .room-card:hover .go-arrow {
    transform: translateX(3px);
  }

  .ui-ghost-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.14);
    background: rgba(236, 239, 255, 0.04);
    color: var(--ui-text-80);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
  }
  .ui-ghost-btn:hover:not(:disabled) {
    background: rgba(236, 239, 255, 0.1);
    border-color: rgba(236, 239, 255, 0.25);
  }
  .ui-ghost-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ui-danger-btn {
    height: 34px;
    padding: 0 14px;
    border-radius: 3px;
    border: 1px solid rgba(255, 115, 120, 0.45);
    background: rgba(255, 115, 120, 0.12);
    color: var(--ui-warning);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }
  .ui-danger-btn:hover:not(:disabled) {
    background: rgba(236, 58, 60, 0.25);
    border-color: #ff7378;
    color: #fff;
  }
  .ui-danger-btn.solid {
    background: #c83336;
    border-color: #ec3a3c;
    color: #fff;
  }
  .ui-danger-btn.solid:hover:not(:disabled) {
    background: #dc3c40;
  }
  .ui-danger-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 16, 18, 0.78);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 200;
    padding: 20px;
  }
  .modal {
    width: 100%;
    max-width: 460px;
    background: var(--ui-bg);
    border: 1px solid rgba(255, 115, 120, 0.35);
    border-radius: 6px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65);
    overflow: hidden;
  }
  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px;
    background: rgba(236, 58, 60, 0.12);
    border-bottom: 1px solid rgba(255, 115, 120, 0.2);
  }
  .modal-head h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 500;
    color: var(--ui-warning);
  }
  .step-tag {
    font-size: 11px;
    color: var(--ui-text-60);
    background: rgba(236, 239, 255, 0.08);
    padding: 2px 8px;
    border-radius: 10px;
  }
  .modal-body {
    padding: 18px 20px;
    color: var(--ui-text-80);
    line-height: 1.55;
    font-size: 13px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .modal-body p {
    margin: 0;
  }
  .muted-p {
    color: var(--ui-text-60);
    font-size: 12px;
  }
  .modal-foot {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 14px 20px;
    background: rgba(15, 16, 18, 0.4);
    border-top: 1px solid rgba(236, 239, 255, 0.06);
  }
</style>
