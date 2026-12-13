<script lang="ts">
  import { onDestroy } from 'svelte';
  import { session } from '../lib/state/session.svelte';
  import { ui, type ToolMode } from '../lib/state/ui.svelte';
  import { FLAG_COLORS, MINERAL_COLORS } from '../lib/game/format';
  import { isRoomName } from '../lib/game/rooms';
  import { RoomHistory } from '../lib/world/RoomHistory';
  import { cancelMoveFlag } from './actions';

  // Floating official world-map search & shard selector
  let search = $state('');
  let searchErr = $state(false);
  let shardOpen = $state(false);

  async function doSearch(e: Event) {
    e.preventDefault();
    const q = search.trim().toUpperCase();
    if (!q) return;
    if (isRoomName(q)) {
      ui.world?.goToRoom(q, { roomPx: Math.min(ui.world.camera.width, ui.world.camera.height) * 0.9 });
      search = '';
      return;
    }
    try {
      const u = await session.api!.userFind({ username: search.trim() });
      const id = u?.user?._id;
      if (id) {
        const r = await session.api!.userRooms(id);
        const rooms: string[] = session.shard ? r?.shards?.[session.shard] || [] : r?.rooms || Object.values(r?.shards || {}).flat();
        if (rooms.length) {
          ui.world?.goToRoom(rooms[0], { roomPx: 650 });
          ui.showToast(`${u.user.username}: ${rooms.length} room(s)`);
          search = '';
          return;
        }
      }
    } catch {
      /* fallthrough */
    }
    searchErr = true;
    setTimeout(() => (searchErr = false), 500);
  }

  function pickShard(name: string) {
    shardOpen = false;
    session.setShard(name);
  }

  // Room history replay state
  let historyOpen = $state(false);
  let historyRoom = $state('');
  let historyTick = $state(0);
  let historyMin = $state(0);
  let historyMax = $state(0);
  let historyPlaying = $state(false);
  let historyLoading = $state(false);
  let historySpeed = $state(1);
  let historyError = $state('');
  let historyLoader: RoomHistory | null = null;
  let historyTimer: any = null;

  function toggleHistory() {
    if (historyOpen) {
      stopHistory();
      return;
    }
    const room = ui.selectedRoom || ui.cameraRoom;
    const d = ui.world?.details.get(room);
    if (!room || !d) {
      ui.showToast('Zoom into a room first to replay history', 'error');
      return;
    }
    const nowTick = session.gameTime || d.state.gameTime;
    if (!nowTick) {
      ui.showToast('Waiting for game time…', 'error');
      return;
    }
    historyRoom = room;
    historyLoader = new RoomHistory(room, session.shard ?? undefined);
    const sz = historyLoader.chunkSize;
    historyMax = Math.max(1, nowTick - 1);
    historyMin = Math.max(1, historyMax - sz * 10);
    historyTick = Math.max(historyMin, historyLoader.chunkBase(historyMax) - sz);
    historyOpen = true;
    historyError = '';
    seekHistory(historyTick);
  }

  async function seekHistory(t: number) {
    if (!historyLoader) return;
    historyTick = Math.max(historyMin, Math.min(historyMax, Math.floor(t)));
    historyLoading = true;
    historyError = '';
    const d = ui.world?.details.get(historyRoom);
    const st = await historyLoader.getStateAt(historyTick, d?.state.users || {});
    historyLoading = false;
    if (!historyOpen) return;
    if (!st) {
      historyError = `No history available for ${historyRoom} @ tick ${historyTick}`;
      historyPlaying = false;
      clearInterval(historyTimer);
      return;
    }
    d?.applyHistoryState(st, historyPlaying ? Math.max(0.1, 0.5 / historySpeed) : 0);
  }

  function toggleHistoryPlay() {
    historyPlaying = !historyPlaying;
    clearInterval(historyTimer);
    if (historyPlaying) {
      historyTimer = setInterval(() => {
        if (!historyOpen || historyLoading) return;
        if (historyTick >= historyMax) {
          historyPlaying = false;
          clearInterval(historyTimer);
          return;
        }
        seekHistory(historyTick + 1);
      }, Math.max(120, Math.round(600 / historySpeed)));
    }
  }

  function stopHistory() {
    clearInterval(historyTimer);
    historyPlaying = false;
    if (historyRoom) ui.world?.details.get(historyRoom)?.exitHistory();
    historyOpen = false;
    historyLoader = null;
    historyError = '';
  }

  onDestroy(() => {
    clearInterval(historyTimer);
  });

  function setMapOverlay(v: 'owner' | 'minerals' | 'none') {
    session.settings.mapOverlay = v;
    session.saveSettings();
  }

  function setMaxDetail(n: number) {
    session.settings.maxDetailRooms = n;
    session.saveSettings();
  }

  let hoverStats = $derived.by(() => {
    void ui.roomTick;
    const h = ui.hover;
    if (!h || !ui.world || h.detailed) return null;
    const st = ui.world.getRoomStats(h.room);
    if (!st) return null;
    const own = st.own ? ui.world.getMapUser(st.own.user) : null;
    return { st, own };
  });

  let flagNameLoading = $state(false);

  async function refreshFlagName(force = false) {
    if (!session.api || flagNameLoading) return;
    if (!force && ui.flagName.trim()) return;
    flagNameLoading = true;
    try {
      const gen = await session.api.genUniqueFlagName(session.shard ?? undefined);
      if (gen?.name) ui.flagName = gen.name;
    } catch {
      if (!ui.flagName.trim()) ui.flagName = 'Flag1';
    } finally {
      flagNameLoading = false;
    }
  }

  function setMode(m: ToolMode) {
    if (m !== 'moveFlag') ui.movingFlag = null;
    ui.mode = ui.mode === m && m !== 'view' ? 'view' : m;
    if (ui.mode === 'construct') ui.asideOpen = true;
    if (ui.mode === 'flag') void refreshFlagName(true);
    syncGhost();
  }

  function syncGhost() {
    const w = ui.world;
    if (!w) return;
    if (ui.mode === 'construct') w.ghost = { kind: 'construct', color: 0x78a178, label: ui.constructType };
    else if (ui.mode === 'flag')
      w.ghost = {
        kind: 'flag',
        color: parseInt(FLAG_COLORS[ui.flagColor].slice(1), 16),
        label: ui.flagName.trim() || undefined,
      };
    else if (ui.mode === 'moveFlag' && ui.movingFlag) {
      const hex = FLAG_COLORS[ui.movingFlag.color] || '#FFFFFF';
      w.ghost = { kind: 'flag', color: parseInt(hex.slice(1), 16), label: ui.movingFlag.name };
    } else if (ui.mode === 'spawn') w.ghost = { kind: 'spawn', color: 0x65fd62 };
    else w.ghost = { kind: null };
  }

  $effect(() => {
    void ui.mode;
    void ui.constructType;
    void ui.flagName;
    void ui.flagColor;
    void ui.movingFlag;
    syncGhost();
  });

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && ui.mode !== 'view') {
      ui.movingFlag = null;
      ui.mode = 'view';
    }
  }

  function zoom(f: number) {
    ui.world?.zoomBy(f);
  }

  function fitRoom() {
    const w = ui.world;
    if (!w) return;
    w.goToRoom(w.centerRoom, { roomPx: Math.min(w.camera.width, w.camera.height) * 0.92 });
  }

  function overviewGrid(side: number) {
    const w = ui.world;
    if (!w) return;
    const count = side * side;
    if (session.settings.maxDetailRooms < count) {
      session.settings.maxDetailRooms = count;
      session.saveSettings();
    }
    const minPx = count >= 25 ? 110 : count >= 16 ? 150 : session.settings.detailMinRoomPx + 12;
    w.goToRoom(w.centerRoom, { roomPx: Math.max(minPx, Math.min(w.camera.width, w.camera.height) / (side + 0.08)) });
  }

  function worldMap() {
    const w = ui.world;
    if (!w) return;
    w.goToRoom(w.centerRoom, { roomPx: 70 });
  }
</script>

<svelte:window onclick={() => (shardOpen = false)} onkeydown={onWindowKeydown} />

<!-- Official top-left world-map search & shard bar (floating clear of .left-controls) -->
<div class="map-search-bar">
  {#if session.shards.length > 1}
    <div class="shard-wrap" role="presentation" onclick={(e) => e.stopPropagation()}>
      <button type="button" class="shard-btn" onclick={() => (shardOpen = !shardOpen)} title="Switch shard">
        <span class="shard-num">{session.shard?.replace('shard', '') ?? '0'}</span>
      </button>
      {#if shardOpen}
        <div class="shard-dd">
          {#each session.shards as s}
            <button type="button" class:active={s.name === session.shard} onclick={() => pickShard(s.name)}>
              <b>{s.name}</b>
              <span>{s.rooms ?? ''} rooms · {s.users ?? ''} users · {s.tick ? (s.tick / 1000).toFixed(2) + 's' : ''}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
    <span class="slash">/</span>
  {/if}
  <form class="search-form" class:shake={searchErr} onsubmit={doSearch}>
    <input placeholder="Search by room or player name..." bind:value={search} />
  </form>
</div>

<!-- Official top-center .room-controls (exact official order & SVGs: eye, flag, cube) -->
<div class="room-controls">
  <button
    type="button"
    class="tool"
    class:selected={ui.mode === 'view'}
    title="View / Pan"
    onclick={() => setMode('view')}
  >
    <img src="/icons/eye.svg" alt="View / Pan" />
  </button>
  {#if session.worldStatus === 'empty' || session.worldStatus === 'lost'}
    <button
      type="button"
      class="tool spawn"
      class:selected={ui.mode === 'spawn'}
      title="Place spawn"
      onclick={() => setMode('spawn')}
    >
      <img src="/icons/cube.svg" alt="Place spawn" />
    </button>
  {:else}
    <button
      type="button"
      class="tool"
      class:selected={ui.mode === 'flag'}
      title="Create Flag"
      onclick={() => setMode('flag')}
    >
      <img src="/icons/flag.svg" alt="Create Flag" />
    </button>
    <button
      type="button"
      class="tool"
      class:selected={ui.mode === 'construct'}
      title="Construct"
      onclick={() => setMode('construct')}
    >
      <img src="/icons/cube.svg" alt="Construct" />
    </button>
  {/if}
</div>

{#if historyOpen}
  <div class="history-controls" class:striped={historyLoading}>
    <button type="button" class="btn small flat" onclick={toggleHistoryPlay}>{historyPlaying ? '❚❚' : '▶'}</button>
    <button type="button" class="btn small flat" onclick={() => seekHistory(historyTick - 1)} title="Previous tick">◀</button>
    <input
      type="range"
      min={historyMin}
      max={historyMax}
      value={historyTick}
      oninput={(e) => seekHistory(Number((e.currentTarget as HTMLInputElement).value))}
    />
    <button type="button" class="btn small flat" onclick={() => seekHistory(historyTick + 1)} title="Next tick">▶</button>
    <button
      type="button"
      class="btn small flat"
      onclick={() => (historySpeed = historySpeed === 1 ? 2 : historySpeed === 2 ? 4 : 1)}
      title="Playback speed"
    >
      {historySpeed}×
    </button>
    <span class="hist-tick">Tick # {historyTick} ({historyRoom})</span>
    <button type="button" class="btn small flat" onclick={stopHistory} title="Exit history view">✕ Exit</button>
    {#if historyError}<div class="hist-err">{historyError}</div>{/if}
  </div>
{/if}

<!-- Official top-right world-map display pill + display options gear (always inside map viewport) -->
<div class="map-display-bar">
  <label class="disp-item">
    <span class="disp-lbl">Display:</span>
    <select value={session.settings.mapOverlay} onchange={(e) => setMapOverlay((e.currentTarget as HTMLSelectElement).value as any)}>
      <option value="owner">Owner control level</option>
      <option value="minerals">Minerals</option>
      <option value="none">None</option>
    </select>
  </label>
  <label class="disp-item" title="Maximum rooms rendered in full detail simultaneously (up to 5×5 = 25)">
    <span class="disp-lbl">Detail:</span>
    <select value={session.settings.maxDetailRooms} onchange={(e) => setMaxDetail(Number((e.currentTarget as HTMLSelectElement).value))}>
      {#each [1, 4, 9, 16, 25] as n}
        <option value={n}>≤{n}{n === 4 ? ' (2×2)' : n === 9 ? ' (3×3)' : n === 16 ? ' (4×4)' : n === 25 ? ' (5×5)' : ' room'}</option>
      {/each}
      {#if ![1, 4, 9, 16, 25].includes(session.settings.maxDetailRooms)}
        <option value={session.settings.maxDetailRooms}>≤{session.settings.maxDetailRooms} (custom)</option>
      {/if}
    </select>
  </label>
</div>

<div class="map-gear-wrap">
  <button
    type="button"
    class="map-gear-btn"
    title="Display options"
    aria-label="Display options"
    onclick={() => (ui.displayOptionsOpen = true)}
  >
    <img src="/icons/cog.svg" alt="Display options" />
  </button>
</div>

{#if ui.mode === 'flag'}
  <div class="tool-popup fade-in">
    <div class="popup-title">Flag name</div>
    <div class="flag-name-row">
      <input
        type="text"
        class="flag-name-input"
        maxlength="60"
        placeholder="Auto-generated if empty…"
        bind:value={ui.flagName}
      />
      <button
        type="button"
        class="flag-gen-btn"
        disabled={flagNameLoading}
        title="Generate unique flag name"
        onclick={() => refreshFlagName(true)}
      >
        ↻
      </button>
    </div>
    <div class="popup-title">Flag color</div>
    <div class="colors">
      {#each Object.entries(FLAG_COLORS) as [id, c]}
        <button type="button" class="swatch" class:active={ui.flagColor === +id} style="background:{c}" aria-label="color {id}" onclick={() => (ui.flagColor = +id)}></button>
      {/each}
    </div>
    <div class="popup-title">Secondary color</div>
    <div class="colors">
      {#each Object.entries(FLAG_COLORS) as [id, c]}
        <button type="button" class="swatch" class:active={ui.flagSecondary === +id} style="background:{c}" aria-label="secondary {id}" onclick={() => (ui.flagSecondary = +id)}></button>
      {/each}
    </div>
    <div class="hint">Click a tile in a detailed room to place directly (Shift+Click for multiple)</div>
  </div>
{:else if ui.mode === 'moveFlag' && ui.movingFlag}
  <div class="tool-popup fade-in">
    <div class="popup-title">Move flag: <span class="amber">{ui.movingFlag.name}</span></div>
    <div class="hint">Click any tile (even in another room) to move this flag. Right-click or Esc to cancel.</div>
    <button type="button" class="btn small block" style="margin-top:6px" onclick={cancelMoveFlag}>Cancel</button>
  </div>
{:else if ui.mode === 'spawn'}
  <div class="tool-popup fade-in">
    <div class="popup-title">Place your spawn</div>
    <div class="hint">Zoom into a free room (green = novice area, blue = respawn area) and click a plain tile.</div>
  </div>
{/if}

<!-- Official .left-controls (exact official icons: World, Overview, History + 30px gap + Zoom +/-) -->
<div class="left-controls">
  <button type="button" class="lbtn" title="World map" onclick={worldMap}>
    <img src="/icons/ic_language_white_36px.svg" alt="World" />
  </button>
  <button type="button" class="lbtn" title="Room overview" onclick={() => (ui.page = 'overview')}>
    <img src="/icons/ic_event_note_white_36px.svg" alt="Overview" />
  </button>
  <button type="button" class="lbtn" class:active={historyOpen} title="Replay room history" onclick={toggleHistory}>
    <img src="/icons/ic_videocam_white_36px.svg" alt="Replay history" />
  </button>

  <div class="zoom-controls">
    <button type="button" class="zbtn" title="Zoom in (+)" onclick={() => zoom(1.4)}>+</button>
    <button type="button" class="zbtn" title="Zoom out (-)" onclick={() => zoom(1 / 1.4)}>−</button>
    <button type="button" class="zbtn small" title="Fit single room" onclick={fitRoom}>1</button>
    <button type="button" class="zbtn small" title="3×3 rooms (9 live)" onclick={() => overviewGrid(3)}>9</button>
    <button type="button" class="zbtn small" title="4×4 rooms (16 live)" onclick={() => overviewGrid(4)}>16</button>
    <button type="button" class="zbtn small" title="5×5 rooms (25 live)" onclick={() => overviewGrid(5)}>25</button>
  </div>
</div>

<!-- Map hover float tooltip (only over zoomed-out / summary rooms, matching official .map-float-info) -->
{#if ui.hover && hoverStats}
  <div class="map-float-info" style="left:{ui.hover.screenX + 18}px; top:{ui.hover.screenY + 18}px">
    <div class="mf-head">
      <b>{ui.hover.room}</b>
      {#if hoverStats.st.own?.level}<span class="rcl">{hoverStats.st.own.level}</span>{/if}
    </div>
    {#if hoverStats.own}
      <div><span class="lbl">{hoverStats.st.own.level ? 'Owner' : 'Reservation'}:</span> {hoverStats.own.username}</div>
    {/if}
    {#if hoverStats.st.minerals0}
      {@const m = hoverStats.st.minerals0}
      <div>
        <span class="lbl">Mineral:</span>
        <span class="mineral" style="color:{MINERAL_COLORS[m.type]?.text};background:{MINERAL_COLORS[m.type]?.fill}">{m.type}</span>
        <span class="dens d{m.density}">{['', 'Low', 'Moderate', 'High', 'Ultra'][m.density] || ''}</span>
      </div>
    {/if}
    {#if hoverStats.st.safeMode}<div class="amber">Safe mode</div>{/if}
    {#if hoverStats.st.novice && hoverStats.st.novice > Date.now()}<div style="color:var(--novice)">Novice area</div>{/if}
    {#if hoverStats.st.respawnArea && hoverStats.st.respawnArea > Date.now()}<div style="color:var(--respawn)">Respawn area</div>{/if}
    {#if hoverStats.st.sign}
      <div class="sign">{hoverStats.st.sign.text}</div>
    {/if}
  </div>
{/if}

<!-- Compact bottom-right status & metrics pill -->
<div class="status-bar">
  {#if session.gameTime}
    <span class="tick-pill" title="Game tick & tick rate">Tick {session.gameTime}{#if session.tickRate} · {session.tickRate.toFixed(2)}s{/if}</span>
  {/if}
  <span class="perf" title={ui.maxMs ? `Worst frame in last 1s: ${ui.maxMs}ms` : ''}>{ui.fps} fps · {ui.metrics.objects} obj</span>
</div>

<!-- Official bottom-right aside collapse button (anchored inside map viewport, never overlapping Console) -->
<div class="aside-toggle-wrap">
  <button
    type="button"
    class="aside-collapse-btn"
    class:collapsed={!ui.asideOpen}
    title={ui.asideOpen ? 'Hide side panel' : 'Show side panel'}
    aria-label={ui.asideOpen ? 'Hide side panel' : 'Show side panel'}
    aria-expanded={ui.asideOpen}
    onclick={() => (ui.asideOpen = !ui.asideOpen)}
  >
    <img src="/icons/log-in.svg" alt="" class:flipped={!ui.asideOpen} />
  </button>
</div>

<style>
  /* Official top-left world-map search/shard block */
  .map-search-bar {
    position: absolute;
    top: 10px;
    left: 62px;
    height: 38px;
    background: rgba(25, 27, 33, 0.9);
    border: 1px solid rgba(236, 239, 255, 0.08);
    border-radius: 4px;
    display: flex;
    align-items: center;
    padding: 0 8px;
    gap: 6px;
    z-index: 21;
  }
  .shard-wrap {
    position: relative;
  }
  .shard-btn {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: none;
    background: linear-gradient(135deg, #5973ff, #3f44ca);
    color: #fff;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .slash {
    color: rgba(236, 239, 255, 0.25);
    font-size: 15px;
  }
  .search-form input {
    width: 215px;
    height: 26px;
    background: transparent;
    border: none;
    padding: 0 4px;
    font-size: 13px;
    color: rgba(236, 239, 255, 0.85);
  }
  .search-form input::placeholder {
    color: rgba(236, 239, 255, 0.35);
  }
  .search-form input:focus {
    box-shadow: none;
  }
  .search-form.shake {
    animation: shake 0.4s;
  }
  @keyframes shake {
    25% { transform: translateX(-6px); }
    75% { transform: translateX(6px); }
  }
  .shard-dd {
    position: absolute;
    top: calc(100% + 8px);
    left: -8px;
    min-width: 240px;
    background: #191b21;
    border: 1px solid rgba(236, 239, 255, 0.1);
    border-radius: 4px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
    display: flex;
    flex-direction: column;
    z-index: 50;
  }
  .shard-dd button {
    background: none;
    border: none;
    padding: 8px 12px;
    text-align: left;
    cursor: pointer;
    color: rgba(236, 239, 255, 0.85);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .shard-dd button span {
    font-size: 11px;
    color: rgba(236, 239, 255, 0.4);
  }
  .shard-dd button:hover,
  .shard-dd button.active {
    background: #22242d;
    color: #5973ff;
  }

  /* Official top-center .room-controls */
  .room-controls {
    position: absolute;
    top: 0;
    left: 50%;
    transform: translateX(-50%);
    padding: 10px;
    background: rgba(0, 0, 0, 0.2);
    border-radius: 0 0 10px 10px;
    display: flex;
    z-index: 21;
  }
  .tool {
    width: 40px;
    height: 40px;
    margin: 0 5px;
    border: none;
    border-radius: 50%;
    background: transparent;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.2s, box-shadow 0.2s;
  }
  .tool img {
    width: 20px;
    height: 20px;
    opacity: 0.7;
    display: block;
  }
  .tool:hover {
    background: rgba(255, 255, 255, 0.08);
  }
  .tool.selected {
    background: #3f51b5;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.35);
  }
  .tool.selected img {
    opacity: 1;
  }

  /* Official .left-controls */
  .left-controls {
    position: absolute;
    left: 10px;
    top: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    z-index: 21;
  }
  .lbtn {
    width: 40px;
    height: 40px;
    margin-top: 10px;
    padding: 8px;
    border: none;
    border-radius: 2px;
    background: rgba(68, 68, 68, 0.88);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.26);
    transition: background 0.15s;
  }
  .lbtn img {
    width: 22px;
    height: 22px;
    opacity: 0.8;
    display: block;
  }
  .lbtn:hover {
    background: #555;
  }
  .lbtn.active {
    background: #3f51b5;
  }
  .lbtn.active img {
    opacity: 1;
  }

  .zoom-controls {
    margin-top: 26px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .zbtn {
    width: 30px;
    height: 30px;
    border-radius: 2px;
    border: none;
    background: rgba(68, 68, 68, 0.88);
    color: #ccc;
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.26);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .zbtn.small {
    font-size: 11px;
    font-weight: 600;
  }
  .zbtn:hover {
    background: #555;
  }

  .tool-popup {
    position: absolute;
    top: 66px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(45, 45, 45, 0.96);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
    border-radius: 3px;
    padding: 10px 12px;
    z-index: 22;
    min-width: 260px;
  }
  .popup-title {
    font-size: 10px;
    text-transform: uppercase;
    font-weight: bold;
    color: #aaa;
    margin: 4px 0 6px;
  }
  .flag-name-row {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-bottom: 8px;
  }
  .flag-name-input {
    flex: 1;
    min-width: 0;
    height: 26px;
    background: #1d1f24;
    border: 1px solid #555;
    border-radius: 2px;
    padding: 0 7px;
    color: #eee;
    font-size: 12px;
  }
  .flag-name-input:focus {
    outline: none;
    border-color: #5973ff;
  }
  .flag-gen-btn {
    width: 26px;
    height: 26px;
    border: 1px solid #555;
    border-radius: 2px;
    background: #383838;
    color: #ccc;
    font-size: 13px;
    cursor: pointer;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .flag-gen-btn:hover:not(:disabled) {
    background: #4b4b4b;
    color: #fff;
  }
  .flag-gen-btn:disabled {
    opacity: 0.45;
    cursor: wait;
  }
  .hint {
    margin-top: 8px;
    font-size: 11px;
    color: #777;
  }
  .colors {
    display: flex;
    flex-wrap: nowrap;
    gap: 5px;
    align-items: center;
    margin-bottom: 6px;
  }
  .swatch {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: none;
    cursor: pointer;
    transition: transform 0.15s;
  }
  .swatch.active {
    transform: scale(1.6);
    box-shadow: 0 0 0 1px #222;
  }

  /* Official top-right display bar (shifted left of gear button) */
  .map-display-bar {
    position: absolute;
    top: 10px;
    right: 58px;
    display: flex;
    align-items: center;
    gap: 8px;
    background: rgba(25, 27, 33, 0.88);
    border: 1px solid rgba(236, 239, 255, 0.08);
    border-radius: 4px;
    padding: 4px 10px;
    z-index: 21;
  }
  .map-gear-wrap {
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 21;
  }
  .map-gear-btn {
    width: 40px;
    height: 40px;
    padding: 10px;
    border: none;
    border-radius: 2px;
    background: transparent;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s;
  }
  .map-gear-btn img {
    width: 20px;
    height: 20px;
    opacity: 0.55;
    display: block;
    transition: opacity 0.15s;
  }
  .map-gear-btn:hover {
    background: rgba(255, 255, 255, 0.08);
  }
  .map-gear-btn:hover img {
    opacity: 0.95;
  }
  .disp-item {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
  }
  .disp-lbl {
    color: var(--ui-text-40);
  }
  .map-display-bar select {
    background-color: #22242d;
    color: var(--ui-text-80);
    padding: 3px 22px 3px 8px;
    border-radius: 3px;
    cursor: pointer;
  }
  .map-display-bar select:hover {
    color: var(--ui-accent);
  }

  /* Responsive top overlay bars when map viewport is split side-by-side with Console */
  @container (max-width: 960px) {
    .search-form input {
      width: 140px;
    }
    .disp-lbl {
      display: none;
    }
  }
  @container (max-width: 720px) {
    .map-search-bar {
      top: 56px;
      left: 62px;
      height: 32px;
    }
    .map-display-bar {
      top: 56px;
      right: 10px;
      padding: 3px 6px;
      gap: 5px;
    }
    .search-form input {
      width: 120px;
      font-size: 12px;
    }
  }

  .map-float-info {
    position: absolute;
    background: rgba(68, 68, 68, 0.92);
    border-radius: 3px;
    padding: 8px 10px;
    font-size: 12px;
    color: #bbb;
    pointer-events: none;
    min-width: 150px;
    max-width: 240px;
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .mf-head {
    display: flex;
    justify-content: space-between;
  }
  .mf-head b { color: #ddd; }
  .rcl {
    background: #555;
    border-radius: 2px;
    padding: 0 5px;
    color: #ddd;
  }
  .lbl { color: #888; }
  .mineral {
    border-radius: 50%;
    padding: 0 5px;
    font-weight: bold;
    font-size: 11px;
  }
  .dens.d1 { color: #ff5964; }
  .dens.d2 { color: #f1e283; }
  .dens.d3 { color: #84f184; }
  .dens.d4 { color: #88f1ef; }
  .sign {
    border-top: 1px solid #555;
    padding-top: 4px;
    margin-top: 2px;
    font-style: italic;
  }

  .status-bar {
    position: absolute;
    right: 44px;
    bottom: 10px;
    display: flex;
    gap: 8px;
    align-items: center;
    font-size: 11px;
    z-index: 21;
    background: rgba(0, 0, 0, 0.38);
    padding: 3px 8px;
    border-radius: 3px;
    color: #999;
    font-variant-numeric: tabular-nums;
  }
  .tick-pill {
    color: #bbb;
  }
  .perf {
    color: #888;
  }

  .aside-toggle-wrap {
    position: absolute;
    right: 8px;
    bottom: 8px;
    z-index: 22;
  }
  .aside-collapse-btn {
    width: 30px;
    height: 30px;
    padding: 5px;
    border: none;
    border-radius: 2px;
    background: transparent;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s, box-shadow 0.15s;
  }
  .aside-collapse-btn img {
    width: 18px;
    height: 18px;
    opacity: 0.35;
    display: block;
    transition: opacity 0.15s, transform 0.25s;
  }
  .aside-collapse-btn:hover img {
    opacity: 0.85;
  }
  .aside-collapse-btn.collapsed {
    background: #3f51b5;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.35);
  }
  .aside-collapse-btn.collapsed img {
    opacity: 1;
  }
  .aside-collapse-btn img.flipped {
    transform: rotate(180deg);
  }

  .history-controls {
    position: absolute;
    top: 64px;
    left: 18%;
    right: 18%;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
    padding: 6px 14px;
    border-radius: 3px;
    display: flex;
    align-items: center;
    gap: 8px;
    z-index: 23;
    flex-wrap: wrap;
  }
  .history-controls input[type='range'] {
    flex: 1;
    min-width: 140px;
    accent-color: var(--primary-light);
  }
  .hist-tick {
    font-size: 11px;
    color: #7986cb;
    font-family: var(--font-mono);
    white-space: nowrap;
  }
  .hist-err {
    width: 100%;
    font-size: 11px;
    color: var(--error-soft);
  }
  .history-controls.striped {
    background-image: linear-gradient(
      135deg,
      rgba(255, 255, 255, 0.08) 25%,
      transparent 25%,
      transparent 50%,
      rgba(255, 255, 255, 0.08) 50%,
      rgba(255, 255, 255, 0.08) 75%,
      transparent 75%,
      transparent
    );
    background-size: 40px 40px;
    animation: stripes 2s linear infinite;
  }
</style>
