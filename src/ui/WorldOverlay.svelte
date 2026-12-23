<script lang="ts">
  import { onDestroy } from 'svelte';
  import { session } from '../lib/state/session.svelte';
  import { ui, type ToolMode } from '../lib/state/ui.svelte';
  import { FLAG_COLORS, MINERAL_COLORS } from '../lib/game/format';
  import { isRoomName } from '../lib/game/rooms';
  import { RoomHistory } from '../lib/world/RoomHistory';
  import { openExternalUrl } from '../lib/api/http';
  import { planner } from '../lib/planner/strategies.svelte';
  import { t } from '../lib/i18n/index.svelte';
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
          ui.showToast(t('world.search.userRooms', { username: u.user.username, count: rooms.length }));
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

  // Room history replay state (24-hour window)
  const HISTORY_WINDOW_SEC = 24 * 3600;
  const HISTORY_SPEEDS = [1, 2, 4, 8, 16];
  let historyOpen = $state(false);
  let historyRoom = $state('');
  let historyTick = $state(0);
  let historyMin = $state(0);
  let historyMax = $state(0);
  let historyChunkSize = $state(100);
  let historyTickSec = $state(3);
  let historyTimestamp = $state<number | null>(null);
  let historyPlaying = $state(false);
  let historyLoading = $state(false);
  let historySpeed = $state(1);
  let historyErrorTarget = $state<{ room: string; tick: number } | null>(null);
  let historyError = $derived(
    historyErrorTarget ? t('world.history.noData', { room: historyErrorTarget.room, tick: historyErrorTarget.tick }) : '',
  );
  let historyLoader: RoomHistory | null = null;
  let historyTimer: any = null;
  let historyScrubTimer: any = null;
  let historySeekSeq = 0;

  let historyBigStep = $derived(Math.max(historyChunkSize, 100));

  let historySpanLabel = $derived.by(() => {
    const sec = Math.max(0, (historyMax - historyMin) * historyTickSec);
    const hrs = sec / 3600;
    if (hrs >= 23.5) return '-24h';
    if (hrs >= 1) return `-${hrs.toFixed(hrs >= 10 ? 0 : 1)}h`;
    const mins = Math.max(1, Math.round(sec / 60));
    return `-${mins}m`;
  });

  let historyTimeLabel = $derived.by(() => {
    if (historyTimestamp) {
      const d = new Date(historyTimestamp);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
    const deltaTicks = Math.max(0, historyMax - historyTick);
    const agoSec = Math.round(deltaTicks * historyTickSec);
    if (agoSec < 60) return `-${agoSec}s`;
    const m = Math.floor(agoSec / 60);
    if (m < 60) return `-${m}m`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return rm > 0 ? `-${h}h ${rm}m` : `-${h}h`;
  });

  function toggleHistory() {
    if (historyOpen) {
      stopHistory();
      return;
    }
    const room = ui.selectedRoom || ui.cameraRoom;
    const d = ui.world?.details.get(room);
    if (!room || !d) {
      ui.showToast(t('world.history.zoomFirst'), 'error');
      return;
    }
    const nowTick = session.gameTime || d.state.gameTime;
    if (!nowTick) {
      ui.showToast(t('world.history.waitingGameTime'), 'error');
      return;
    }
    historyRoom = room;
    historyLoader = new RoomHistory(room, session.shard ?? undefined);
    const sz = historyLoader.chunkSize;
    historyChunkSize = sz;
    const tickSec = session.tickRate > 0.05 ? session.tickRate : session.isOfficial ? 3.5 : 1.0;
    historyTickSec = tickSec;
    // End on the latest completed history chunk (in-progress chunk is not persisted yet)
    const latestCompleteEnd = historyLoader.chunkBase(nowTick) - 1;
    historyMax = Math.max(1, latestCompleteEnd > 0 ? latestCompleteEnd : nowTick - 1);
    const span24h = Math.ceil(HISTORY_WINDOW_SEC / tickSec);
    const alignedSpan = Math.max(sz * 10, Math.ceil(span24h / sz) * sz);
    historyMin = Math.max(1, historyLoader.chunkBase(Math.max(1, historyMax - alignedSpan)));
    historyTick = Math.max(historyMin, historyLoader.chunkBase(historyMax));
    historyTimestamp = null;
    historyOpen = true;
    historyErrorTarget = null;
    void seekHistory(historyTick);
  }

  async function seekHistory(tickNum: number, animate = false) {
    if (!historyLoader) return;
    clearTimeout(historyScrubTimer);
    const target = Math.max(historyMin, Math.min(historyMax, Math.floor(tickNum)));
    historyTick = target;
    const seq = ++historySeekSeq;
    historyLoading = true;
    historyErrorTarget = null;
    const d = ui.world?.details.get(historyRoom);
    const snap = await historyLoader.getSnapshotAt(target, d?.state.users || {});
    if (!historyOpen || seq !== historySeekSeq) return;
    historyLoading = false;
    if (!snap) {
      historyTimestamp = null;
      historyErrorTarget = { room: historyRoom, tick: target };
      historyPlaying = false;
      clearInterval(historyTimer);
      return;
    }
    historyTimestamp =
      snap.timestamp !== null ? snap.timestamp + Math.max(0, target - snap.base) * historyTickSec * 1000 : null;
    d?.applyHistoryState(snap.state, animate ? Math.max(0.08, 0.5 / historySpeed) : 0);
    // Preload next chunk in background when approaching chunk end during playback
    if (historyPlaying) {
      const sz = historyLoader.chunkSize;
      if (target - snap.base >= Math.floor(sz * 0.6) && target + sz <= historyMax) {
        historyLoader.prefetchForTick(target + sz);
      }
    }
  }

  function onHistoryScrubInput(tickNum: number) {
    const target = Math.max(historyMin, Math.min(historyMax, Math.floor(tickNum)));
    historyTick = target;
    historyTimestamp = null;
    historyErrorTarget = null;
    clearTimeout(historyScrubTimer);
    historyScrubTimer = setTimeout(() => {
      void seekHistory(historyTick, false);
    }, 120);
  }

  function onHistoryScrubCommit(tickNum: number) {
    clearTimeout(historyScrubTimer);
    void seekHistory(tickNum, false);
  }

  function stepHistory(delta: number) {
    if (historyPlaying) {
      historyPlaying = false;
      clearInterval(historyTimer);
    }
    void seekHistory(historyTick + delta, false);
  }

  function startHistoryInterval() {
    clearInterval(historyTimer);
    historyTimer = setInterval(() => {
      if (!historyOpen || historyLoading) return;
      if (historyTick >= historyMax) {
        historyPlaying = false;
        clearInterval(historyTimer);
        return;
      }
      void seekHistory(historyTick + 1, true);
    }, Math.max(60, Math.round(600 / historySpeed)));
  }

  function toggleHistoryPlay() {
    historyPlaying = !historyPlaying;
    clearInterval(historyTimer);
    if (historyPlaying) {
      if (historyTick >= historyMax) {
        void seekHistory(historyMin, false);
      }
      startHistoryInterval();
    }
  }

  function cycleHistorySpeed() {
    const idx = HISTORY_SPEEDS.indexOf(historySpeed);
    historySpeed = HISTORY_SPEEDS[(idx + 1) % HISTORY_SPEEDS.length];
    if (historyPlaying) startHistoryInterval();
  }

  function stopHistory() {
    clearInterval(historyTimer);
    clearTimeout(historyScrubTimer);
    historySeekSeq++;
    historyPlaying = false;
    historyLoading = false;
    if (historyRoom) ui.world?.details.get(historyRoom)?.exitHistory();
    historyOpen = false;
    historyLoader = null;
    historyTimestamp = null;
    historyErrorTarget = null;
  }

  onDestroy(() => {
    clearInterval(historyTimer);
    clearTimeout(historyScrubTimer);
  });

  // Automatically exit history replay if user switches shard
  let lastHistoryShard = session.shard;
  $effect(() => {
    const sh = session.shard;
    if (sh !== lastHistoryShard) {
      lastHistoryShard = sh;
      if (historyOpen) stopHistory();
    }
  });

  function formatDurationCompact(sec: number): string {
    if (sec <= 0) return '0s';
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m < 60) return s > 0 ? `${m}m${s}s` : `${m}m`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return rm > 0 ? `${h}h${rm}m` : `${h}h`;
  }

  function formatDurationLocalized(sec: number): string {
    if (sec < 60) return t('world.duration.sec', { s: sec });
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m < 60) return s > 0 ? t('world.duration.minSec', { m, s }) : t('world.duration.min', { m });
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return rm > 0 ? t('world.duration.hourMin', { h, m: rm }) : t('world.duration.hour', { h });
  }

  function mineralDensityLabel(density: number): string {
    if (density === 1) return t('world.mineral.low');
    if (density === 2) return t('world.mineral.moderate');
    if (density === 3) return t('world.mineral.high');
    if (density === 4) return t('world.mineral.ultra');
    return '';
  }

  let tickPillTitle = $derived.by(() => {
    const parts: string[] = [];
    if (session.tickRate) parts.push(t('world.status.tickDuration', { sec: session.tickRate.toFixed(2) }));
    if (session.wsUpdateInterval) {
      const tpp = Math.round(session.wsTicksPerPush * 10) / 10;
      parts.push(
        tpp > 1.2
          ? t('world.status.wsIntervalBatch', { sec: session.wsUpdateInterval.toFixed(2), ticks: Math.round(tpp) })
          : t('world.status.wsInterval', { sec: session.wsUpdateInterval.toFixed(2) }),
      );
    }
    if (session.socketUpdateThrottleMs) {
      parts.push(t('world.status.throttle', { ms: session.socketUpdateThrottleMs }));
    }
    return parts.join(' · ') || t('world.status.tickTitleFallback');
  });

  let rateLimitTooltip = $derived.by(() => {
    const list = session.activeRateLimits;
    if (!list.length) return '';
    const now = session.rateLimitNow;
    const lines = [session.rateLimitUnlockUrl() ? t('world.rateLimit.tooltipUnlock') : t('world.rateLimit.tooltip')];
    for (const b of list.slice(0, 5)) {
      const rem = b.remaining ?? 0;
      const lim = b.limit ?? '?';
      const wait = b.resetAt !== null ? Math.max(0, Math.ceil((b.resetAt - now) / 1000)) : null;
      const suffix =
        wait !== null
          ? wait <= 0
            ? t('world.rateLimit.resetsSoon')
            : t('world.rateLimit.resetsIn', { duration: formatDurationLocalized(wait) })
          : '';
      lines.push(`• ${b.endpoint}: ${rem}/${lim}${b.status429 ? ' [429]' : ''}${suffix}`);
    }
    return lines.join('\n');
  });

  async function onRateLimitClick() {
    const url = session.rateLimitUnlockUrl();
    if (url) {
      session.markRateLimitUnlockOpened();
      const ok = await openExternalUrl(url);
      if (ok) {
        ui.showToast(t('world.rateLimit.openedUnlock'));
      } else {
        ui.showToast(t('world.rateLimit.openManual', { url }), 'error');
      }
      return;
    }
    const sec = session.rateLimitResetInSec;
    ui.showToast(
      sec !== null
        ? sec <= 0
          ? t('world.rateLimit.toastSoon')
          : t('world.rateLimit.toastWait', { duration: formatDurationLocalized(sec) })
        : t('world.rateLimit.toastGeneric'),
      'error',
    );
  }

  $effect(() => {
    if (!session.isRateLimited) return;
    let checkTimer: any = null;
    const onFocus = () => {
      if (!session.hasRecentlyOpenedRateLimitUnlock) return;
      clearTimeout(checkTimer);
      checkTimer = setTimeout(async () => {
        const cleared = await session.checkRateLimitRecovered();
        if (cleared) ui.showToast(t('world.rateLimit.recovered'));
      }, 700);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(checkTimer);
      window.removeEventListener('focus', onFocus);
    };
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
    const area = Math.max(1, w.camera.width * w.camera.height);
    // Stay strictly inside the 5×5 (25-room) detail ceiling so detail rooms activate cleanly
    const minPxFor5x5 = Math.sqrt(area / 24.5);
    const minPx = count >= 25 ? 110 : count >= 16 ? 150 : session.settings.detailMinRoomPx + 12;
    const fitShort = Math.min(w.camera.width, w.camera.height) / (side + 0.08);
    w.goToRoom(w.centerRoom, { roomPx: Math.max(minPx, minPxFor5x5, fitShort) });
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
      <button type="button" class="shard-btn" onclick={() => (shardOpen = !shardOpen)} title={t('world.shard.switch')}>
        <span class="shard-num">{session.shard?.replace('shard', '') ?? '0'}</span>
      </button>
      {#if shardOpen}
        <div class="shard-dd">
          {#each session.shards as s}
            <button type="button" class:active={s.name === session.shard} onclick={() => pickShard(s.name)}>
              <b>{s.name}</b>
              <span>
                {t('world.shard.meta', { rooms: s.rooms ?? '', users: s.users ?? '' })}{s.tick ? ` · ${(s.tick / 1000).toFixed(2)}s` : ''}
              </span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
    <span class="slash">/</span>
  {/if}
  <form class="search-form" class:shake={searchErr} onsubmit={doSearch}>
    <input placeholder={t('world.search.placeholder')} bind:value={search} />
  </form>
</div>

<!-- Official top-center .room-controls (exact official order & SVGs: eye, flag, cube) -->
<div class="room-controls">
  <button
    type="button"
    class="tool"
    class:selected={ui.mode === 'view'}
    title={t('world.tool.view')}
    onclick={() => setMode('view')}
  >
    <img src="/icons/eye.svg" alt={t('world.tool.view')} />
  </button>
  {#if session.worldStatus === 'empty' || session.worldStatus === 'lost'}
    <button
      type="button"
      class="tool spawn"
      class:selected={ui.mode === 'spawn'}
      title={t('world.tool.spawn')}
      onclick={() => setMode('spawn')}
    >
      <img src="/icons/cube.svg" alt={t('world.tool.spawn')} />
    </button>
  {:else}
    <button
      type="button"
      class="tool"
      class:selected={ui.mode === 'flag'}
      title={t('world.tool.flag')}
      onclick={() => setMode('flag')}
    >
      <img src="/icons/flag.svg" alt={t('world.tool.flag')} />
    </button>
    <button
      type="button"
      class="tool"
      class:selected={ui.mode === 'construct'}
      title={t('world.tool.construct')}
      onclick={() => setMode('construct')}
    >
      <img src="/icons/cube.svg" alt={t('world.tool.construct')} />
    </button>
  {/if}
</div>

<!-- Official top-right world-map display pill + display options gear (always inside map viewport) -->
<div class="map-display-bar">
  <label class="disp-item">
    <span class="disp-lbl">{t('world.display.label')}</span>
    <select value={session.settings.mapOverlay} onchange={(e) => setMapOverlay((e.currentTarget as HTMLSelectElement).value as any)}>
      <option value="owner">{t('world.display.owner')}</option>
      <option value="minerals">{t('world.display.minerals')}</option>
      <option value="none">{t('world.display.none')}</option>
    </select>
  </label>
  <label class="disp-item" title={t('world.detail.title')}>
    <span class="disp-lbl">{t('world.detail.label')}</span>
    <select value={session.settings.maxDetailRooms} onchange={(e) => setMaxDetail(Number((e.currentTarget as HTMLSelectElement).value))}>
      {#each [1, 4, 9, 16, 25] as n}
        <option value={n}>
          {n === 1 ? t('world.detail.oneRoom') : `≤${n}${n === 4 ? ' (2×2)' : n === 9 ? ' (3×3)' : n === 16 ? ' (4×4)' : ' (5×5)'}`}
        </option>
      {/each}
      {#if ![1, 4, 9, 16, 25].includes(session.settings.maxDetailRooms)}
        <option value={session.settings.maxDetailRooms}>{t('world.detail.custom', { n: session.settings.maxDetailRooms })}</option>
      {/if}
    </select>
  </label>
</div>

<div class="map-gear-wrap">
  <button
    type="button"
    class="map-gear-btn"
    title={t('world.displayOptions')}
    aria-label={t('world.displayOptions')}
    onclick={() => (ui.displayOptionsOpen = true)}
  >
    <img src="/icons/cog.svg" alt={t('world.displayOptions')} />
  </button>
</div>

{#if ui.mode === 'flag'}
  <div class="tool-popup fade-in" class:below-planner={planner.previewEnabled}>
    <div class="popup-title">{t('world.flag.name')}</div>
    <div class="flag-name-row">
      <input
        type="text"
        class="flag-name-input"
        maxlength="60"
        placeholder={t('world.flag.namePlaceholder')}
        bind:value={ui.flagName}
      />
      <button
        type="button"
        class="flag-gen-btn"
        disabled={flagNameLoading}
        title={t('world.flag.genNameTitle')}
        onclick={() => refreshFlagName(true)}
      >
        ↻
      </button>
    </div>
    <div class="popup-title">{t('world.flag.color')}</div>
    <div class="colors">
      {#each Object.entries(FLAG_COLORS) as [id, c]}
        <button type="button" class="swatch" class:active={ui.flagColor === +id} style="background:{c}" aria-label={t('world.flag.colorAria', { id })} onclick={() => (ui.flagColor = +id)}></button>
      {/each}
    </div>
    <div class="popup-title">{t('world.flag.secondaryColor')}</div>
    <div class="colors">
      {#each Object.entries(FLAG_COLORS) as [id, c]}
        <button type="button" class="swatch" class:active={ui.flagSecondary === +id} style="background:{c}" aria-label={t('world.flag.secondaryColorAria', { id })} onclick={() => (ui.flagSecondary = +id)}></button>
      {/each}
    </div>
    <div class="hint">{t('world.flag.hint')}</div>
  </div>
{:else if ui.mode === 'moveFlag' && ui.movingFlag}
  <div class="tool-popup fade-in" class:below-planner={planner.previewEnabled}>
    <div class="popup-title">{t('world.moveFlag.title')} <span class="amber">{ui.movingFlag.name}</span></div>
    <div class="hint">{t('world.moveFlag.hint')}</div>
    <button type="button" class="btn small block" style="margin-top:6px" onclick={cancelMoveFlag}>{t('common.cancel')}</button>
  </div>
{:else if ui.mode === 'spawn'}
  <div class="tool-popup fade-in" class:below-planner={planner.previewEnabled}>
    <div class="popup-title">{t('world.spawn.title')}</div>
    <div class="hint">{t('world.spawn.hint')}</div>
  </div>
{/if}

<!-- Official .left-controls (exact official icons: World, Overview, History + 30px gap + Zoom +/-) -->
<div class="left-controls">
  <button type="button" class="lbtn" title={t('world.left.worldMap')} onclick={worldMap}>
    <img src="/icons/ic_language_white_36px.svg" alt={t('menu.world')} />
  </button>
  <button type="button" class="lbtn" title={t('world.left.roomOverview')} onclick={() => (ui.page = 'overview')}>
    <img src="/icons/ic_event_note_white_36px.svg" alt={t('menu.overview')} />
  </button>
  <button type="button" class="lbtn" class:active={historyOpen} title={t('world.left.replayHistory')} onclick={toggleHistory}>
    <img src="/icons/ic_videocam_white_36px.svg" alt={t('world.left.replayHistory')} />
  </button>
  <button
    type="button"
    class="lbtn planner-lbtn"
    class:active={planner.previewEnabled || planner.editorOpen}
    title={t('world.left.autoLayout')}
    onclick={() => planner.togglePreview()}
  >
    <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
      <path
        d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm10 0h2v2h2v2h-2v2h-2v-2h-2v-2h2v-2z"
        fill="currentColor"
      />
    </svg>
  </button>

  <div class="zoom-controls">
    <button type="button" class="zbtn" title={t('world.zoom.in')} onclick={() => zoom(1.4)}>+</button>
    <button type="button" class="zbtn" title={t('world.zoom.out')} onclick={() => zoom(1 / 1.4)}>−</button>
    <button type="button" class="zbtn small" title={t('world.zoom.fitOne')} onclick={fitRoom}>1</button>
    <button type="button" class="zbtn small" title={t('world.zoom.grid', { dim: '3×3', count: 9 })} onclick={() => overviewGrid(3)}>9</button>
    <button type="button" class="zbtn small" title={t('world.zoom.grid', { dim: '4×4', count: 16 })} onclick={() => overviewGrid(4)}>16</button>
    <button type="button" class="zbtn small" title={t('world.zoom.grid', { dim: '5×5', count: 25 })} onclick={() => overviewGrid(5)}>25</button>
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
      <div><span class="lbl">{hoverStats.st.own.level ? t('world.hover.owner') : t('world.hover.reservation')}:</span> {hoverStats.own.username}</div>
    {/if}
    {#if hoverStats.st.minerals0}
      {@const m = hoverStats.st.minerals0}
      <div>
        <span class="lbl">{t('world.hover.mineral')}:</span>
        <span class="mineral" style="color:{MINERAL_COLORS[m.type]?.text};background:{MINERAL_COLORS[m.type]?.fill}">{m.type}</span>
        <span class="dens d{m.density}">{mineralDensityLabel(m.density)}</span>
      </div>
    {/if}
    {#if hoverStats.st.safeMode}<div class="amber">{t('world.hover.safeMode')}</div>{/if}
    {#if hoverStats.st.novice && hoverStats.st.novice > Date.now()}<div style="color:var(--novice)">{t('world.hover.noviceArea')}</div>{/if}
    {#if hoverStats.st.respawnArea && hoverStats.st.respawnArea > Date.now()}<div style="color:var(--respawn)">{t('world.hover.respawnArea')}</div>{/if}
    {#if hoverStats.st.sign}
      <div class="sign">{hoverStats.st.sign.text}</div>
    {/if}
  </div>
{/if}

<!-- Compact top-center floating Auto-Layout Planner preview bar -->
{#if planner.previewEnabled}
  {@const pRes = planner.lastResult}
  <div class="planner-bar fade-in">
    <span class="pb-badge" title={t('world.plannerBar.badgeTitle')}>{t('world.plannerBar.badge')}</span>
    <select
      class="pb-select"
      value={planner.activeId}
      onchange={(e) => planner.selectStrategy((e.currentTarget as HTMLSelectElement).value)}
      aria-label={t('world.plannerBar.selectAria')}
      title={t('world.plannerBar.selectTitle')}
    >
      {#each planner.strategies as st (st.id)}
        <option value={st.id}>{st.name}</option>
      {/each}
    </select>
    <select
      class="pb-rcl"
      value={planner.rclFilter}
      onchange={(e) => planner.setRclFilter(Number((e.currentTarget as HTMLSelectElement).value))}
      aria-label={t('world.plannerBar.rclAria')}
      title={t('world.plannerBar.rclTitle')}
    >
      {#each [1, 2, 3, 4, 5, 6, 7, 8] as lv}
        <option value={lv}>RCL {lv}</option>
      {/each}
    </select>
    <label class="pb-alpha" title={t('world.plannerBar.opacityTitle', { pct: Math.round(planner.opacity * 100) })}>
      <input
        type="range"
        min="0.2"
        max="0.95"
        step="0.05"
        value={planner.opacity}
        oninput={(e) => planner.setOpacity(Number((e.currentTarget as HTMLInputElement).value))}
      />
    </label>
    {#if planner.running}
      <span class="pb-stat">{t('world.plannerBar.computing')}</span>
    {:else if pRes?.error}
      <button
        type="button"
        class="pb-err"
        title={pRes.error}
        onclick={() => (planner.editorOpen = true)}
      >
        {t('world.plannerBar.error')}
      </button>
    {:else if pRes}
      <span
        class="pb-stat"
        title={`${t('world.plannerBar.statTitle', { room: pRes.roomName, count: pRes.buildings.length, ms: pRes.durationMs.toFixed(1) })}${pRes.wallConflicts ? t('world.plannerBar.wallConflictSuffix', { count: pRes.wallConflicts }) : ''}`}
      >
        {pRes.roomName} · {pRes.buildings.length}
        {#if pRes.wallConflicts > 0}
          <span class="pb-warn">⚠{pRes.wallConflicts}</span>
        {/if}
      </span>
    {/if}
    <button
      type="button"
      class="pb-hide-btn"
      class:active={planner.hideExisting}
      onclick={() => planner.toggleHideExisting()}
      title={planner.hideExisting ? t('world.plannerBar.hideExistingActiveTitle') : t('world.plannerBar.hideExistingTitle')}
      aria-pressed={planner.hideExisting}
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
        {#if planner.hideExisting}
          <path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46A11.804 11.804 0 001 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z" />
        {:else}
          <path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z" />
        {/if}
      </svg>
      <span>{planner.hideExisting ? t('world.plannerBar.hideExistingOn') : t('world.plannerBar.hideExistingBtn')}</span>
    </button>
    <button
      type="button"
      class="pb-edit-btn"
      onclick={() => (planner.editorOpen = true)}
      title={t('world.plannerBar.editTitle')}
    >
      {t('world.plannerBar.editBtn')}
    </button>
    <button
      type="button"
      class="pb-close-btn"
      onclick={() => planner.setPreviewEnabled(false)}
      title={t('world.plannerBar.closeTitle')}
      aria-label={t('world.plannerBar.closeTitle')}
    >
      ✕
    </button>
  </div>
{/if}

<!-- Bottom-right yellow API rate-limit warning button -->
{#if session.isRateLimited}
  {@const primaryRl = session.primaryRateLimit}
  {@const resetSec = session.rateLimitResetInSec}
  {@const hasUnlockUrl = Boolean(session.rateLimitUnlockUrl())}
  <button
    type="button"
    class="rate-limit-warn-btn"
    class:history-open={historyOpen}
    class:pulse={Boolean(primaryRl?.status429)}
    title={rateLimitTooltip}
    aria-label={t('world.rateLimit.ariaLabel')}
    onclick={onRateLimitClick}
  >
    <svg class="rl-icon" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path
        fill="currentColor"
        d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"
      />
    </svg>
    <span class="rl-text">{primaryRl?.status429 ? t('world.rateLimit.limited') : t('world.rateLimit.exhausted')}</span>
    {#if resetSec !== null && resetSec > 0}
      <span class="rl-cd">{formatDurationCompact(resetSec)}</span>
    {/if}
    {#if hasUnlockUrl}
      <span class="rl-sep">·</span>
      <span class="rl-action">{t('world.rateLimit.unlock')}</span>
      <svg class="rl-ext" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
        <path
          fill="currentColor"
          d="M14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7zm-2 16H5V7h7V5H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-7h-2v7h-5z"
        />
      </svg>
    {/if}
  </button>
{/if}

<!-- Compact bottom-right status & metrics pill -->
<div class="status-bar" class:history-open={historyOpen}>
  {#if session.gameTime}
    <span class="tick-pill" title={tickPillTitle}>Tick {session.gameTime}{#if session.tickRate} · {session.tickRate.toFixed(2)}s{/if}</span>
  {/if}
  <span class="perf" title={ui.maxMs ? t('world.status.worstFrame', { ms: ui.maxMs }) : ''}>
    {t('world.status.perf', { fps: ui.fps, objects: ui.metrics.objects })}
  </span>
</div>

<!-- Bottom-docked 24h Room History Replay bar (anchored inside .viewport so it moves smoothly with Console drag) -->
{#if historyOpen}
  <div class="history-controls" class:striped={historyLoading}>
    <div class="hist-row">
      <!-- Distinct circular primary Play / Pause button -->
      <button
        type="button"
        class="hist-play-btn"
        class:playing={historyPlaying}
        onclick={toggleHistoryPlay}
        title={historyPlaying ? t('world.history.pause') : t('world.history.play')}
        aria-label={historyPlaying ? t('world.history.pause') : t('world.history.play')}
      >
        {#if historyPlaying}
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
            <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
          </svg>
        {:else}
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11.02-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z" fill="currentColor" />
          </svg>
        {/if}
      </button>

      <!-- Left time-step controls (clean stroke chevrons, unmistakably distinct from Play) -->
      <div class="hist-steps">
        <button
          type="button"
          class="hist-step-btn"
          disabled={historyTick <= historyMin}
          onclick={() => stepHistory(-historyBigStep)}
          title={t('world.history.rewind', { steps: historyBigStep })}
          aria-label={t('world.history.rewind', { steps: historyBigStep })}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="M11.5 17L6.5 12l5-5M17.5 17l-5-5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          class="hist-step-btn"
          disabled={historyTick <= historyMin}
          onclick={() => stepHistory(-1)}
          title={t('world.history.prevTick')}
          aria-label={t('world.history.prevTick')}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="M7 6v12M16.5 17L11 12l5.5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
      </div>

      <!-- 24h timeline slider -->
      <div class="hist-slider-wrap">
        <span class="hist-bound">{historySpanLabel}</span>
        <input
          type="range"
          min={historyMin}
          max={historyMax}
          step="1"
          value={historyTick}
          oninput={(e) => onHistoryScrubInput(Number((e.currentTarget as HTMLInputElement).value))}
          onchange={(e) => onHistoryScrubCommit(Number((e.currentTarget as HTMLInputElement).value))}
          aria-label={t('world.history.timelineAria')}
        />
        <span class="hist-bound">{t('world.history.latest')}</span>
      </div>

      <!-- Right time-step controls -->
      <div class="hist-steps">
        <button
          type="button"
          class="hist-step-btn"
          disabled={historyTick >= historyMax}
          onclick={() => stepHistory(1)}
          title={t('world.history.nextTick')}
          aria-label={t('world.history.nextTick')}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="M7.5 17L13 12 7.5 7M17 6v12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          class="hist-step-btn"
          disabled={historyTick >= historyMax}
          onclick={() => stepHistory(historyBigStep)}
          title={t('world.history.forward', { steps: historyBigStep })}
          aria-label={t('world.history.forward', { steps: historyBigStep })}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="M6.5 17l5-5-5-5M12.5 17l5-5-5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
      </div>

      <!-- Playback speed -->
      <button
        type="button"
        class="hist-speed-btn"
        onclick={cycleHistorySpeed}
        title={t('world.history.speedTitle')}
      >
        {historySpeed}×
      </button>

      <!-- Tick & timestamp readout -->
      <div class="hist-meta" title={t('world.history.metaTitle', { room: historyRoom, tick: historyTick, time: historyTimeLabel })}>
        <span class="hist-tick">#{historyTick}</span>
        <span class="hist-room">{historyRoom}</span>
        <span class="hist-time">{historyTimeLabel}</span>
      </div>

      <!-- Exit history -->
      <button type="button" class="hist-exit-btn" onclick={stopHistory} title={t('world.history.exitTitle')}>
        {t('world.history.exitBtn')}
      </button>
    </div>
    {#if historyError}<div class="hist-err">{historyError}</div>{/if}
  </div>
{/if}

<!-- Official bottom-right aside collapse button (anchored inside map viewport, never overlapping Console) -->
<div class="aside-toggle-wrap">
  <button
    type="button"
    class="aside-collapse-btn"
    class:collapsed={!ui.asideOpen}
    title={ui.asideOpen ? t('world.aside.hide') : t('world.aside.show')}
    aria-label={ui.asideOpen ? t('world.aside.hide') : t('world.aside.show')}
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
  .planner-lbtn {
    color: rgba(255, 255, 255, 0.8);
  }
  .planner-lbtn.active {
    background: #2b7b9e;
    color: #fff;
    box-shadow: 0 0 10px rgba(106, 216, 255, 0.45);
  }

  .planner-bar {
    position: absolute;
    top: 66px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 23;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 5px 10px;
    border-radius: 5px;
    background: rgba(20, 26, 36, 0.9);
    border: 1px solid rgba(106, 216, 255, 0.35);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(5px);
    max-width: calc(100% - 120px);
    font-size: 11.5px;
  }
  .pb-badge {
    padding: 2px 6px;
    border-radius: 3px;
    background: rgba(106, 216, 255, 0.18);
    color: #8ee4ff;
    font-weight: 600;
    font-size: 11px;
    white-space: nowrap;
  }
  .pb-select,
  .pb-rcl {
    height: 24px;
    background: #141822;
    border: 1px solid rgba(236, 239, 255, 0.16);
    border-radius: 3px;
    color: #e4e8f7;
    font-size: 11.5px;
    padding: 0 6px;
    cursor: pointer;
    outline: none;
  }
  .pb-select {
    max-width: 190px;
  }
  .pb-select:focus,
  .pb-rcl:focus {
    border-color: #6ad8ff;
  }
  .pb-alpha {
    display: inline-flex;
    align-items: center;
  }
  .pb-alpha input[type='range'] {
    width: 62px;
    accent-color: #6ad8ff;
    cursor: pointer;
    margin: 0;
  }
  .pb-stat {
    font-family: var(--font-mono);
    font-size: 11px;
    color: #9be8ff;
    white-space: nowrap;
  }
  .pb-warn {
    color: #ffd180;
    margin-left: 3px;
  }
  .pb-err {
    border: 1px solid rgba(255, 100, 110, 0.5);
    background: rgba(220, 60, 60, 0.22);
    color: #ff9fa4;
    border-radius: 3px;
    padding: 2px 6px;
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
  }
  .pb-hide-btn {
    height: 24px;
    padding: 0 8px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.18);
    background: rgba(255, 255, 255, 0.05);
    color: rgba(228, 232, 247, 0.85);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }
  .pb-hide-btn:hover {
    background: rgba(106, 216, 255, 0.14);
    border-color: rgba(106, 216, 255, 0.45);
    color: #fff;
  }
  .pb-hide-btn.active {
    background: rgba(240, 152, 55, 0.24);
    border-color: rgba(255, 193, 94, 0.65);
    color: #ffd89b;
  }
  .pb-hide-btn.active:hover {
    background: rgba(240, 152, 55, 0.36);
    color: #fff;
  }
  .pb-edit-btn {
    height: 24px;
    padding: 0 8px;
    border-radius: 3px;
    border: 1px solid rgba(106, 216, 255, 0.4);
    background: rgba(63, 81, 181, 0.45);
    color: #e6f6ff;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  .pb-edit-btn:hover {
    background: rgba(89, 115, 255, 0.65);
    color: #fff;
  }
  .pb-close-btn {
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 3px;
    background: transparent;
    color: #9aa2bc;
    font-size: 13px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .pb-close-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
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
  .tool-popup.below-planner {
    top: 108px;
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
    .planner-bar {
      top: 96px;
      max-width: calc(100% - 76px);
      gap: 5px;
      padding: 4px 7px;
    }
    .pb-badge,
    .pb-alpha {
      display: none;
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

  .rate-limit-warn-btn {
    position: absolute;
    right: 10px;
    bottom: 44px;
    z-index: 23;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 10px;
    border-radius: 4px;
    border: 1px solid #ffe57f;
    background: linear-gradient(180deg, #ffd23f 0%, #f0ad00 100%);
    color: #1f1600;
    font-size: 12px;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
    box-shadow: 0 2px 10px rgba(245, 184, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.35);
    transition: bottom 0.15s ease, transform 0.12s ease, filter 0.15s ease, box-shadow 0.15s ease;
    font-variant-numeric: tabular-nums;
  }
  .rate-limit-warn-btn:hover {
    filter: brightness(1.07);
    transform: translateY(-1px);
    box-shadow: 0 4px 14px rgba(255, 202, 40, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.45);
  }
  .rate-limit-warn-btn:active {
    transform: translateY(0);
    filter: brightness(0.98);
  }
  .rate-limit-warn-btn.pulse {
    animation: rl-pulse 2.2s ease-in-out infinite;
  }
  @keyframes rl-pulse {
    0%, 100% {
      box-shadow: 0 2px 10px rgba(245, 184, 0, 0.4), 0 0 0 0 rgba(255, 210, 63, 0.55);
    }
    50% {
      box-shadow: 0 2px 12px rgba(245, 184, 0, 0.65), 0 0 0 5px rgba(255, 210, 63, 0);
    }
  }
  .rate-limit-warn-btn .rl-icon,
  .rate-limit-warn-btn .rl-ext {
    flex-shrink: 0;
    display: block;
  }
  .rate-limit-warn-btn .rl-cd {
    padding: 2px 5px;
    border-radius: 3px;
    background: rgba(31, 22, 0, 0.14);
    font-size: 11px;
    font-weight: 700;
  }
  .rate-limit-warn-btn .rl-sep {
    opacity: 0.45;
  }
  .rate-limit-warn-btn .rl-action {
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .rate-limit-warn-btn.history-open {
    bottom: 96px;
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
    transition: bottom 0.15s ease, right 0.15s ease;
  }
  .status-bar.history-open {
    bottom: 64px;
    right: 12px;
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

  /* Bottom-docked 24h room history bar (inside .viewport -> moves directly with Console drag) */
  .history-controls {
    position: absolute;
    bottom: 10px;
    left: 50%;
    transform: translateX(-50%);
    width: min(880px, calc(100% - 96px));
    background: rgba(24, 26, 33, 0.92);
    border: 1px solid rgba(236, 239, 255, 0.14);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(6px);
    padding: 7px 12px;
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    z-index: 24;
  }
  .hist-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .hist-play-btn {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: none;
    background: #3f51b5;
    color: #fff;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-shadow: 0 2px 6px rgba(63, 81, 181, 0.45);
    transition: background 0.15s, transform 0.12s, box-shadow 0.15s;
    padding: 0;
  }
  .hist-play-btn:hover {
    background: #5366cf;
    transform: scale(1.06);
  }
  .hist-play-btn.playing {
    background: #5973ff;
    box-shadow: 0 0 10px rgba(89, 115, 255, 0.65);
  }
  .hist-steps {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
  }
  .hist-step-btn {
    width: 26px;
    height: 26px;
    border-radius: 4px;
    border: 1px solid rgba(236, 239, 255, 0.14);
    background: rgba(255, 255, 255, 0.05);
    color: #c5cbe3;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    transition: background 0.12s, border-color 0.12s, color 0.12s;
  }
  .hist-step-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.14);
    border-color: rgba(236, 239, 255, 0.3);
    color: #fff;
  }
  .hist-step-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .hist-slider-wrap {
    flex: 1;
    min-width: 110px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .hist-bound {
    font-size: 10px;
    color: #7d859f;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .hist-slider-wrap input[type='range'] {
    flex: 1;
    min-width: 70px;
    accent-color: #5973ff;
    cursor: pointer;
    margin: 0;
  }
  .hist-speed-btn {
    min-width: 36px;
    height: 26px;
    padding: 0 7px;
    border-radius: 4px;
    border: 1px solid rgba(236, 239, 255, 0.14);
    background: rgba(255, 255, 255, 0.06);
    color: #d7dcf0;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    flex-shrink: 0;
  }
  .hist-speed-btn:hover {
    background: rgba(89, 115, 255, 0.22);
    border-color: rgba(89, 115, 255, 0.5);
    color: #fff;
  }
  .hist-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
    padding: 0 4px;
  }
  .hist-tick {
    color: #8fa4ff;
    font-weight: 600;
  }
  .hist-room {
    color: #d2d6e8;
  }
  .hist-time {
    color: #8b93ae;
  }
  .hist-exit-btn {
    height: 26px;
    padding: 0 9px;
    border-radius: 4px;
    border: 1px solid rgba(255, 115, 120, 0.35);
    background: rgba(220, 60, 60, 0.16);
    color: #ffb0b3;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .hist-exit-btn:hover {
    background: rgba(220, 60, 60, 0.32);
    color: #fff;
  }
  .hist-err {
    font-size: 11px;
    color: var(--error-soft);
    padding-left: 38px;
  }
  .history-controls.striped {
    background-image: linear-gradient(
      135deg,
      rgba(255, 255, 255, 0.06) 25%,
      transparent 25%,
      transparent 50%,
      rgba(255, 255, 255, 0.06) 50%,
      rgba(255, 255, 255, 0.06) 75%,
      transparent 75%,
      transparent
    );
    background-size: 40px 40px;
    animation: stripes 2s linear infinite;
  }
  @container (max-width: 720px) {
    .history-controls {
      left: 10px;
      transform: none;
      width: calc(100% - 56px);
      padding: 6px 8px;
    }
    .hist-bound,
    .hist-time {
      display: none;
    }
  }
</style>
