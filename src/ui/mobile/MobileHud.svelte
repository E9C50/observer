<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui, type ToolMode } from '../../lib/state/ui.svelte';
  import { FLAG_COLORS } from '../../lib/game/format';
  import { isRoomName } from '../../lib/game/rooms';
  import { terrainRepo } from '../../lib/game/terrain';
  import { RoomHistory } from '../../lib/world/RoomHistory';
  import { openExternalUrl, proxify } from '../../lib/api/http';
  import { badgeToDataUrl, normalizeBadge } from '../../lib/game/badgeSvg';
  import { planner } from '../../lib/planner/strategies.svelte';
  import { t, LOCALE_OPTIONS, i18n, setLocale, type AsideKey, type PanelKey } from '../../lib/i18n/index.svelte';
  import { cancelMoveFlag, clearSelection, moveCreep } from '../actions';
  import ObjectView from '../aside/ObjectView.svelte';
  import ConstructBlock from '../aside/ConstructBlock.svelte';
  import DisplayOptionsModal from '../aside/DisplayOptionsModal.svelte';
  import Console from '../panel/Console.svelte';
  import Memory from '../panel/Memory.svelte';
  import Script from '../panel/Script.svelte';

  type TabId = 'console' | 'memory' | 'script';

  const CONSOLE_TABS: { id: TabId; labelKey: PanelKey }[] = [
    { id: 'console', labelKey: 'panel.console' },
    { id: 'memory', labelKey: 'panel.memory' },
    { id: 'script', labelKey: 'panel.script' },
  ];

  // Lazily mount Console/Memory/Script tabs on first open
  let mountedTabs = $state<Record<TabId, boolean>>({
    console: false,
    memory: false,
    script: false,
  });

  // Floating HUD sub-popovers
  let flagSheetOpen = $state(false);
  let flagNameLoading = $state(false);
  let dpadCollapsed = $state(true);
  let dpadSending = $state(false);
  let dpadQueuedDir = $state<number | null>(null);
  let dpadQueuedTick = $state(0);

  // Freely draggable bottom-sheet heights (dvh %) & landscape side-drawer width (px)
  let inspectorHeightPct = $state(46);
  let consoleHeightPct = $state(58);
  let sideDrawerWidthPx = $state(340);
  let draggingDrawer = $state<'inspector' | 'console' | 'side' | null>(null);
  let dragStartPos = 0;
  let dragStartSize = 0;
  let dragMoved = false;

  function onSheetHandleDown(e: PointerEvent, which: 'inspector' | 'console') {
    if (ui.isLandscape) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    draggingDrawer = which;
    dragStartPos = e.clientY;
    const pct = which === 'inspector' ? inspectorHeightPct : consoleHeightPct;
    dragStartSize = (pct / 100) * Math.max(320, ui.viewportH);
    dragMoved = false;
  }

  function onSheetHandleMove(e: PointerEvent, which: 'inspector' | 'console') {
    if (draggingDrawer !== which) return;
    const dy = e.clientY - dragStartPos;
    if (Math.abs(dy) > 3) dragMoved = true;
    if (!dragMoved) return;
    const vh = Math.max(320, ui.viewportH);
    const nextPx = dragStartSize - dy;
    const nextPct = Math.max(20, Math.min(92, (nextPx / vh) * 100));
    if (which === 'inspector') {
      inspectorHeightPct = Math.round(nextPct * 10) / 10;
      ui.mobileInspectorExpanded = nextPct >= 74;
    } else {
      consoleHeightPct = Math.round(nextPct * 10) / 10;
      ui.mobileConsoleExpanded = nextPct >= 78;
    }
  }

  function onSheetHandleUp(e: PointerEvent, which: 'inspector' | 'console') {
    if (draggingDrawer !== which) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const wasDrag = dragMoved;
    draggingDrawer = null;
    dragMoved = false;
    if (!wasDrag) {
      toggleDrawerExpand(which);
    }
  }

  function onSideHandleDown(e: PointerEvent) {
    if (!ui.isLandscape) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    draggingDrawer = 'side';
    dragStartPos = e.clientX;
    dragStartSize = sideDrawerWidthPx;
    dragMoved = false;
  }

  function onSideHandleMove(e: PointerEvent) {
    if (draggingDrawer !== 'side') return;
    const dx = e.clientX - dragStartPos;
    if (Math.abs(dx) > 3) dragMoved = true;
    if (!dragMoved) return;
    const maxW = Math.max(260, ui.viewportW - 48);
    sideDrawerWidthPx = Math.round(Math.max(240, Math.min(maxW, dragStartSize - dx)));
  }

  function onSideHandleUp(e: PointerEvent) {
    if (draggingDrawer !== 'side') return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    draggingDrawer = null;
    dragMoved = false;
  }

  function toggleDrawerExpand(which: 'inspector' | 'console') {
    if (which === 'inspector') {
      const expand = !ui.mobileInspectorExpanded && inspectorHeightPct < 74;
      ui.mobileInspectorExpanded = expand;
      inspectorHeightPct = expand ? 86 : 46;
    } else {
      const expand = !ui.mobileConsoleExpanded && consoleHeightPct < 78;
      ui.mobileConsoleExpanded = expand;
      consoleHeightPct = expand ? 90 : 58;
    }
  }

  // Search modal state
  let search = $state('');
  let searchErr = $state(false);
  let searchBusy = $state(false);

  // Unread error tracking for Console button badge
  let lastSeenErrorId = 0;

  // 24h Room History Replay state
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
  let historyError = $state('');
  let historyLoader: RoomHistory | null = null;
  let historyTimer: any = null;
  let historyScrubTimer: any = null;
  let historySeekSeq = 0;

  const DPAD_GRID: { dir: number; dx: number; dy: number; angle: number; labelKey?: AsideKey }[] = [
    { dir: 8, dx: -1, dy: -1, angle: -45, labelKey: 'aside.movePad.dir.8' },
    { dir: 1, dx: 0, dy: -1, angle: 0, labelKey: 'aside.movePad.dir.1' },
    { dir: 2, dx: 1, dy: -1, angle: 45, labelKey: 'aside.movePad.dir.2' },
    { dir: 7, dx: -1, dy: 0, angle: -90, labelKey: 'aside.movePad.dir.7' },
    { dir: 0, dx: 0, dy: 0, angle: 0 },
    { dir: 3, dx: 1, dy: 0, angle: 90, labelKey: 'aside.movePad.dir.3' },
    { dir: 6, dx: -1, dy: 1, angle: -135, labelKey: 'aside.movePad.dir.6' },
    { dir: 5, dx: 0, dy: 1, angle: 180, labelKey: 'aside.movePad.dir.5' },
    { dir: 4, dx: 1, dy: 1, angle: 135, labelKey: 'aside.movePad.dir.4' },
  ];

  let badgeUrl = $derived.by(() => {
    const v = session.badgeVersion;
    if (session.user?.badge && (!session.isOfficial || session.resolvedOfficialBadge)) {
      return badgeToDataUrl(normalizeBadge(session.user.badge), true);
    }
    if (session.server && session.user?.username) {
      const bust = v > 0 ? `&_v=${v}` : '';
      return proxify(`${session.server.url}api/user/badge-svg?username=${encodeURIComponent(session.user.username)}&border=1${bust}`);
    }
    return '';
  });

  let cpuLimit = $derived(session.user?.cpu || 100);
  let cpuUsedNum = $derived(typeof session.cpu.cpu === 'number' ? session.cpu.cpu : 0);
  let cpuPct = $derived(Math.min(100, cpuLimit > 0 ? (cpuUsedNum / cpuLimit) * 100 : 0));
  let memPct = $derived(Math.min(100, (session.cpu.memory / (2048 * 1024)) * 100));
  let shardShort = $derived(session.shard ? session.shard.replace(/^shard/i, 'S') : '');

  // Soft keyboard height estimate (Android/iOS visualViewport shrinks when IME opens)
  let keyboardInset = $derived(Math.max(0, ui.viewportH - ui.visualViewportHeight));

  // Detect if the primary selected object is an owned Creep or PowerCreep for the thumb D-pad
  let controllableUnit = $derived.by(() => {
    void ui.roomTick;
    if (!ui.world || !ui.selectedId || !session.userId) return null;
    const hit = ui.world.findObjectById(ui.selectedId, ui.selectedRoom);
    if (!hit) return null;
    const obj = hit.obj as any;
    if ((obj.type !== 'creep' && obj.type !== 'powerCreep') || obj.user !== session.userId) return null;
    return {
      id: String(obj._id),
      name: String(obj.name || (obj.type === 'powerCreep' ? 'PowerCreep' : 'Creep')),
      room: hit.room,
      x: Number(obj.x ?? 0),
      y: Number(obj.y ?? 0),
      fatigue: Number(obj.fatigue ?? 0),
      gameTime: hit.state.gameTime || session.gameTime || 0,
    };
  });

  $effect(() => {
    const unit = controllableUnit;
    if (!unit) {
      dpadQueuedDir = null;
      return;
    }
    if (dpadQueuedDir !== null && unit.gameTime > dpadQueuedTick) {
      dpadQueuedDir = null;
    }
  });

  $effect(() => {
    void ui.selectedId;
    dpadCollapsed = true;
  });

  // Lazily mount the active drawer tab
  $effect(() => {
    if (ui.mobileDrawer === 'console' && !mountedTabs[ui.bottomTab]) {
      mountedTabs[ui.bottomTab] = true;
    }
  });

  // Open Memory tab automatically if Inspector requests watching a memory path
  $effect(() => {
    if (ui.memoryWatchRequest !== null) {
      ui.bottomTab = 'memory';
      mountedTabs.memory = true;
      ui.openMobileDrawer('console');
    }
  });

  // Track unread console errors while mobile console drawer is closed
  $effect(() => {
    const lines = session.consoleLines;
    let maxErrId = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].kind === 'error') {
        maxErrId = lines[i].id;
        break;
      }
    }
    const viewingConsole = ui.mobileDrawer === 'console' && ui.bottomTab === 'console';
    if (lines.length === 0) {
      ui.mobileUnreadErrors = 0;
    } else if (viewingConsole) {
      if (maxErrId > lastSeenErrorId) lastSeenErrorId = maxErrId;
      if (ui.mobileUnreadErrors > 0) ui.mobileUnreadErrors = 0;
    } else if (maxErrId > lastSeenErrorId) {
      ui.mobileUnreadErrors = Math.min(99, ui.mobileUnreadErrors + 1);
      lastSeenErrorId = maxErrId;
    }
  });

  // Keep WorldView cursor ghost synced with current mode
  $effect(() => {
    const w = ui.world;
    const mode = ui.mode;
    const cType = ui.constructType;
    const fName = ui.flagName;
    const fColor = ui.flagColor;
    const mf = ui.movingFlag;
    if (!w) return;
    if (mode === 'construct') w.ghost = { kind: 'construct', color: 0x78a178, label: cType };
    else if (mode === 'flag') {
      w.ghost = { kind: 'flag', color: parseInt(FLAG_COLORS[fColor].slice(1), 16), label: fName.trim() || undefined };
    } else if (mode === 'moveFlag' && mf) {
      const hex = FLAG_COLORS[mf.color] || '#FFFFFF';
      w.ghost = { kind: 'flag', color: parseInt(hex.slice(1), 16), label: mf.name };
    } else if (mode === 'spawn') w.ghost = { kind: 'spawn', color: 0x65fd62 };
    else w.ghost = { kind: null };
  });

  // Exit replay automatically when shard changes
  let lastHistoryShard = session.shard;
  $effect(() => {
    const sh = session.shard;
    if (sh !== lastHistoryShard) {
      lastHistoryShard = sh;
      if (historyOpen) stopHistory();
    }
  });

  onMount(() => {
    for (const l of session.consoleLines) {
      if (l.kind === 'error' && l.id > lastSeenErrorId) lastSeenErrorId = l.id;
    }
  });

  onDestroy(() => {
    clearInterval(historyTimer);
    clearTimeout(historyScrubTimer);
    if (historyOpen && historyRoom) {
      ui.world?.details.get(historyRoom)?.exitHistory();
    }
  });

  function fmtCredits(n: number) {
    if (!Number.isFinite(n)) return '0';
    return n >= 1e6
      ? n.toLocaleString('en-US', { maximumFractionDigits: 0 })
      : n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  }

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
    if (ui.mode === m && m !== 'view') {
      ui.mode = 'view';
      flagSheetOpen = false;
      return;
    }
    ui.mode = m;
    flagSheetOpen = m === 'flag';
    if (m === 'flag') {
      ui.closeMobileDrawers();
      void refreshFlagName(true);
    } else if (m === 'construct') {
      ui.openMobileDrawer('inspector');
    } else {
      flagSheetOpen = false;
    }
  }

  function exitToolMode() {
    ui.movingFlag = null;
    ui.mode = 'view';
    flagSheetOpen = false;
  }

  let currentGridSide = $derived(
    session.settings.maxDetailRooms >= 9 ? 3 : session.settings.maxDetailRooms >= 4 ? 2 : 1,
  );

  function cycleRoomGridView() {
    const nextSide = currentGridSide === 1 ? 2 : currentGridSide === 2 ? 3 : 1;
    const count = nextSide * nextSide;
    if (ui.world) {
      ui.world.focusRoomGrid(nextSide, true);
    } else {
      session.settings.maxDetailRooms = count;
      session.saveSettings();
    }
    ui.showToast(nextSide === 1 ? t('world.detail.oneRoom') : `${count} (${nextSide}×${nextSide})`);
  }

  function toggleConsoleDrawer() {
    if (ui.mobileDrawer === 'console') {
      ui.closeMobileDrawers();
    } else {
      ui.openMobileDrawer('console');
    }
  }

  function selectConsoleTab(tab: TabId) {
    ui.bottomTab = tab;
    mountedTabs[tab] = true;
    if (tab === 'console') ui.mobileUnreadErrors = 0;
  }

  async function doSearch(e: Event) {
    e.preventDefault();
    const q = search.trim().toUpperCase();
    if (!q || searchBusy) return;
    if (isRoomName(q)) {
      ui.world?.goToRoom(q, { roomPx: Math.min(ui.world.camera.width, ui.world.camera.height) * 0.92 });
      search = '';
      ui.mobileSearchOpen = false;
      return;
    }
    searchBusy = true;
    try {
      const u = await session.api!.userFind({ username: search.trim() });
      const id = u?.user?._id;
      if (id) {
        const r = await session.api!.userRooms(id);
        const rooms: string[] = session.shard
          ? r?.shards?.[session.shard] || []
          : r?.rooms || (Object.values(r?.shards || {}).flat() as string[]);
        if (rooms.length) {
          ui.world?.goToRoom(rooms[0], { roomPx: Math.min(ui.world.camera.width, ui.world.camera.height) * 0.92 });
          ui.showToast(t('world.search.userRooms', { username: u.user.username, count: rooms.length }));
          search = '';
          ui.mobileSearchOpen = false;
          return;
        }
      }
    } catch {
      /* fallthrough */
    } finally {
      searchBusy = false;
    }
    searchErr = true;
    setTimeout(() => (searchErr = false), 500);
  }

  function fitCurrentRoom() {
    const w = ui.world;
    if (!w) return;
    w.goToRoom(w.centerRoom, { roomPx: Math.min(w.camera.width, w.camera.height) * 0.92 });
    ui.mobileSearchOpen = false;
  }

  function goWorldMap() {
    const w = ui.world;
    if (!w) return;
    w.goToRoom(w.centerRoom, { roomPx: 62 });
    ui.mobileSearchOpen = false;
  }

  function setMapOverlay(v: 'owner' | 'minerals' | 'none') {
    session.settings.mapOverlay = v;
    session.saveSettings();
  }

  function isWallTile(room: string, x: number, y: number, dx: number, dy: number): boolean {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || nx > 49 || ny < 0 || ny > 49) return false;
    const terrain = terrainRepo.get(room);
    if (!terrain || terrain.length < 2500) return false;
    return ((terrain.charCodeAt(ny * 50 + nx) - 48) & 1) === 1;
  }

  async function onDpadMove(dir: number) {
    const unit = controllableUnit;
    if (!unit || dir === 0 || dpadSending) return;
    dpadSending = true;
    dpadQueuedDir = dir;
    dpadQueuedTick = unit.gameTime;
    try {
      await moveCreep(unit.id, dir, unit.name);
    } finally {
      dpadSending = false;
    }
  }

  // ---- 24h Room History Replay ----
  let historyTimeLabel = $derived.by(() => {
    if (historyTimestamp) {
      const d = new Date(historyTimestamp);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    const agoSec = Math.round(Math.max(0, historyMax - historyTick) * historyTickSec);
    if (agoSec < 60) return `-${agoSec}s`;
    const m = Math.floor(agoSec / 60);
    if (m < 60) return `-${m}m`;
    const h = Math.floor(m / 60);
    return `-${h}h${m % 60 ? ` ${m % 60}m` : ''}`;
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
    const latestEnd = historyLoader.chunkBase(nowTick) - 1;
    historyMax = Math.max(1, latestEnd > 0 ? latestEnd : nowTick - 1);
    const span24h = Math.ceil(HISTORY_WINDOW_SEC / tickSec);
    const alignedSpan = Math.max(sz * 10, Math.ceil(span24h / sz) * sz);
    historyMin = Math.max(1, historyLoader.chunkBase(Math.max(1, historyMax - alignedSpan)));
    historyTick = Math.max(historyMin, historyLoader.chunkBase(historyMax));
    historyTimestamp = null;
    historyError = '';
    historyOpen = true;
    ui.mobileReplayOpen = true;
    ui.closeMobileDrawers();
    void seekHistory(historyTick);
  }

  async function seekHistory(tickNum: number, animate = false) {
    if (!historyLoader) return;
    clearTimeout(historyScrubTimer);
    const target = Math.max(historyMin, Math.min(historyMax, Math.floor(tickNum)));
    historyTick = target;
    const seq = ++historySeekSeq;
    historyLoading = true;
    historyError = '';
    const d = ui.world?.details.get(historyRoom);
    const snap = await historyLoader.getSnapshotAt(target, d?.state.users || {});
    if (!historyOpen || seq !== historySeekSeq) return;
    historyLoading = false;
    if (!snap) {
      historyTimestamp = null;
      historyError = t('world.history.noData', { room: historyRoom, tick: target });
      historyPlaying = false;
      clearInterval(historyTimer);
      return;
    }
    historyTimestamp =
      snap.timestamp !== null ? snap.timestamp + Math.max(0, target - snap.base) * historyTickSec * 1000 : null;
    d?.applyHistoryState(snap.state, animate ? Math.max(0.08, 0.5 / historySpeed) : 0);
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
    historyError = '';
    clearTimeout(historyScrubTimer);
    historyScrubTimer = setTimeout(() => void seekHistory(historyTick, false), 140);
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
      if (historyTick >= historyMax) void seekHistory(historyMin, false);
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
    ui.mobileReplayOpen = false;
    historyLoader = null;
    historyTimestamp = null;
    historyError = '';
  }

  async function onRateLimitClick() {
    const url = session.rateLimitUnlockUrl();
    if (url) {
      session.markRateLimitUnlockOpened();
      const ok = await openExternalUrl(url);
      if (ok) ui.showToast(t('world.rateLimit.openedUnlock'));
      else ui.showToast(t('world.rateLimit.openManual', { url }), 'error');
      return;
    }
    ui.showToast(t('world.rateLimit.toastGeneric'), 'error');
  }

  let modeBannerText = $derived.by(() => {
    if (ui.mode === 'construct') return t('mobile.modeBannerConstruct', { type: ui.constructType });
    if (ui.mode === 'flag') return t('mobile.modeBannerFlag', { name: ui.flagName.trim() || 'Flag' });
    if (ui.mode === 'moveFlag' && ui.movingFlag) return t('mobile.modeBannerMoveFlag', { name: ui.movingFlag.name });
    if (ui.mode === 'spawn') return t('mobile.modeBannerSpawn');
    return '';
  });
</script>

<div class="mhud" class:landscape={ui.isLandscape}>
  <!-- Top-Left Floating Pill: Menu + Shard/Room Search -->
  <div class="top-left">
    <button
      type="button"
      class="glass-pill menu-btn"
      class:active={ui.menuOpen}
      onclick={() => {
        ui.closeMobileOverlays();
        ui.menuOpen = !ui.menuOpen;
      }}
      aria-label={t('header.menu')}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
        <path d="M3 6h18v2H3V6zm0 5h18v2H3v-2zm0 5h18v2H3v-2z" />
      </svg>
      {#if session.unreadMessages > 0}
        <span class="dot-badge">{session.unreadMessages > 9 ? '9+' : session.unreadMessages}</span>
      {/if}
    </button>

    <button
      type="button"
      class="glass-pill room-pill"
      onclick={() => {
        ui.mobileAccountOpen = false;
        ui.mobileSearchOpen = !ui.mobileSearchOpen;
      }}
      aria-label={t('mobile.searchTitle')}
    >
      {#if shardShort}
        <span class="shard-chip">{shardShort}</span>
      {/if}
      <span class="room-name">{ui.cameraRoom || '—'}</span>
      <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" class="search-ico" aria-hidden="true">
        <path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
      </svg>
    </button>
  </div>

  <!-- Top-Right Floating Pill: CPU/Mem Micro-Bars + Badge Avatar -->
  <div class="top-right">
    <button
      type="button"
      class="glass-pill account-pill"
      class:active={ui.mobileAccountOpen}
      onclick={() => {
        ui.mobileSearchOpen = false;
        ui.mobileAccountOpen = !ui.mobileAccountOpen;
      }}
      aria-label={t('mobile.accountTitle')}
    >
      <span class="mini-bars" aria-hidden="true">
        <span class="mbar-track">
          <span class="mbar-fill cpu" class:warn={cpuPct > 75} class:err={cpuPct >= 98} style="width:{cpuPct}%"></span>
        </span>
        <span class="mbar-track">
          <span class="mbar-fill mem" class:warn={memPct > 75} class:err={memPct >= 92} style="width:{memPct}%"></span>
        </span>
      </span>
      {#if badgeUrl}
        <img class="avatar-img" src={badgeUrl} alt="" />
      {:else}
        <span class="avatar-fallback">{(session.user?.username || '?')[0].toUpperCase()}</span>
      {/if}
    </button>
  </div>

  <!-- Active Placement / Move Tool Mode Banner -->
  {#if ui.mode !== 'view'}
    <div class="mode-banner fade-in">
      <span class="mb-text">{modeBannerText}</span>
      {#if ui.mode === 'construct'}
        <button type="button" class="mb-btn" onclick={() => ui.openMobileDrawer('inspector')}>
          {t('mobile.chooseStruct')}
        </button>
      {:else if ui.mode === 'flag'}
        <button type="button" class="mb-btn" onclick={() => (flagSheetOpen = !flagSheetOpen)}>
          {t('mobile.flagSettings')}
        </button>
      {/if}
      <button type="button" class="mb-btn primary" onclick={ui.mode === 'moveFlag' ? cancelMoveFlag : exitToolMode}>
        {t('common.done')}
      </button>
    </div>
  {/if}

  <!-- Compact Floating Flag Settings Popover -->
  {#if ui.mode === 'flag' && flagSheetOpen}
    <div class="flag-popover fade-in">
      <div class="fp-row">
        <input
          type="text"
          class="fp-input"
          maxlength="60"
          placeholder={t('world.flag.namePlaceholder')}
          bind:value={ui.flagName}
        />
        <button type="button" class="fp-gen" disabled={flagNameLoading} onclick={() => refreshFlagName(true)}>↻</button>
        <button type="button" class="fp-close" onclick={() => (flagSheetOpen = false)}>✕</button>
      </div>
      <div class="fp-lbl">{t('world.flag.color')}</div>
      <div class="fp-swatches">
        {#each Object.entries(FLAG_COLORS) as [id, c]}
          <button
            type="button"
            class="fp-swatch"
            class:active={ui.flagColor === +id}
            style="background:{c}"
            aria-label={t('world.flag.colorAria', { id })}
            onclick={() => (ui.flagColor = +id)}
          ></button>
        {/each}
      </div>
      <div class="fp-lbl">{t('world.flag.secondaryColor')}</div>
      <div class="fp-swatches">
        {#each Object.entries(FLAG_COLORS) as [id, c]}
          <button
            type="button"
            class="fp-swatch"
            class:active={ui.flagSecondary === +id}
            style="background:{c}"
            aria-label={t('world.flag.secondaryColorAria', { id })}
            onclick={() => (ui.flagSecondary = +id)}
          ></button>
        {/each}
      </div>
    </div>
  {/if}

  <!-- Floating Auto-Layout Preview Capsule (when active and no full-screen drawer covers it) -->
  {#if planner.previewEnabled && !ui.mobileDrawer}
    {@const pRes = planner.lastResult}
    <div class="float-capsule planner-capsule fade-in">
      <select
        class="cap-select"
        value={planner.activeId}
        onchange={(e) => planner.selectStrategy((e.currentTarget as HTMLSelectElement).value)}
        aria-label={t('world.plannerBar.selectAria')}
      >
        {#each planner.strategies as st (st.id)}
          <option value={st.id}>{st.name}</option>
        {/each}
      </select>
      <select
        class="cap-select rcl"
        value={planner.rclFilter}
        onchange={(e) => planner.setRclFilter(Number((e.currentTarget as HTMLSelectElement).value))}
        aria-label={t('world.plannerBar.rclAria')}
      >
        {#each [1, 2, 3, 4, 5, 6, 7, 8] as lv}
          <option value={lv}>R{lv}</option>
        {/each}
      </select>
      <button
        type="button"
        class="cap-btn"
        class:active={planner.hideExisting}
        onclick={() => planner.toggleHideExisting()}
        title={planner.hideExisting ? t('world.plannerBar.hideExistingActiveTitle') : t('world.plannerBar.hideExistingTitle')}
      >
        {planner.hideExisting ? t('world.plannerBar.hideExistingOn') : t('world.plannerBar.hideExistingBtn')}
      </button>
      <button type="button" class="cap-btn ico-only" onclick={() => (planner.editorOpen = true)} aria-label={t('pages.edit')}>
        <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">
          <path d="M12.1 2.3l1.6 1.6-8.4 8.4-2.3.7.7-2.3 8.4-8.4zm1.1-1.1a1 1 0 011.4 0l.2.2a1 1 0 010 1.4l-.8.8-1.6-1.6.8-.8z" />
        </svg>
      </button>
      {#if pRes?.error}
        <button type="button" class="cap-btn err" onclick={() => (planner.editorOpen = true)}>!</button>
      {/if}
      <button type="button" class="cap-close" onclick={() => planner.setPreviewEnabled(false)} aria-label={t('common.close')}>
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  {/if}

  <!-- Floating 24h History Replay Capsule -->
  {#if historyOpen && !ui.mobileDrawer}
    <div class="float-capsule replay-capsule fade-in">
      <button type="button" class="cap-btn ico-only" onclick={() => stepHistory(-Math.max(historyChunkSize, 100))} aria-label={t('world.history.rewind', { steps: Math.max(historyChunkSize, 100) })}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
          <path d="M3 3.5h1.6v9H3v-9zm9.5 0L6.2 8l6.3 4.5v-9z" />
        </svg>
      </button>
      <button type="button" class="cap-btn primary ico-only" onclick={toggleHistoryPlay} aria-label={historyPlaying ? t('world.history.pause') : t('world.history.play')}>
        {#if historyPlaying}
          <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M4 3h2.8v10H4V3zm5.2 0H12v10H9.2V3z" />
          </svg>
        {:else}
          <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M4.5 2.8L13.2 8l-8.7 5.2V2.8z" />
          </svg>
        {/if}
      </button>
      <button type="button" class="cap-btn ico-only" onclick={() => stepHistory(Math.max(historyChunkSize, 100))} aria-label={t('world.history.forward', { steps: Math.max(historyChunkSize, 100) })}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
          <path d="M11.4 3.5H13v9h-1.6v-9zM3.5 3.5L9.8 8l-6.3 4.5v-9z" />
        </svg>
      </button>
      <input
        type="range"
        class="replay-range"
        min={historyMin}
        max={historyMax}
        value={historyTick}
        oninput={(e) => onHistoryScrubInput(Number((e.currentTarget as HTMLInputElement).value))}
        onchange={(e) => void seekHistory(Number((e.currentTarget as HTMLInputElement).value), false)}
        aria-label={t('world.history.timelineAria')}
      />
      <button type="button" class="cap-btn" onclick={cycleHistorySpeed}>{historySpeed}×</button>
      <span class="replay-meta" title={historyError || `${historyRoom} #${historyTick}`}>
        {historyError ? '!' : historyTimeLabel}
      </span>
      <button type="button" class="cap-close" onclick={stopHistory} aria-label={t('world.history.exitTitle')}>
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  {/if}

  <!-- Floating Rate-Limit Warning Pill -->
  {#if session.isRateLimited && !ui.mobileDrawer}
    <button type="button" class="rate-limit-pill" onclick={onRateLimitClick}>
      <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">
        <path d="M8 1.5L1 14h14L8 1.5zm-.8 4.3h1.6v4.2H7.2V5.8zm0 5.4h1.6v1.5H7.2v-1.5z" />
      </svg>
      <span>{t('world.rateLimit.limited')}</span>
    </button>
  {/if}

  <!-- Minimal Non-Interactive Bottom-Left Tick/FPS Micro-Pill (NO quick commands!) -->
  {#if !ui.mobileDrawer && !historyOpen && !planner.previewEnabled}
    <div class="tick-micro">
      {#if session.gameTime}
        <span>#{session.gameTime}</span>
      {/if}
      {#if session.tickRate}
        <span>{session.tickRate.toFixed(1)}s</span>
      {/if}
      {#if ui.fps}
        <span>{ui.fps}fps</span>
      {/if}
    </div>
  {/if}

  <!-- Unified Bottom Floating Navigation Dock (all 7 buttons in uniform style, NO side rail) -->
  {#if !ui.mobileDrawer}
    <nav class="bottom-dock" aria-label={t('world.tool.view')}>
      <!-- 1. Console -->
      <button
        type="button"
        class="dock-btn"
        class:has-err={ui.mobileUnreadErrors > 0}
        title={t('mobile.consoleBtn')}
        aria-label={t('mobile.consoleBtn')}
        onclick={toggleConsoleDrawer}
      >
        <span class="console-prompt">&gt;_</span>
        {#if ui.mobileUnreadErrors > 0}
          <span class="err-dot">{ui.mobileUnreadErrors > 9 ? '9+' : ui.mobileUnreadErrors}</span>
        {/if}
      </button>

      <!-- 2 & 3. Flag & Construct (or Spawn when room status is empty/lost) -->
      {#if session.worldStatus === 'empty' || session.worldStatus === 'lost'}
        <button
          type="button"
          class="dock-btn"
          class:active={ui.mode === 'spawn'}
          title={t('world.tool.spawn')}
          aria-label={t('world.tool.spawn')}
          onclick={() => setMode('spawn')}
        >
          <img src="/icons/cube.svg" alt="" />
        </button>
      {:else}
        <button
          type="button"
          class="dock-btn"
          class:active={ui.mode === 'flag' || ui.mode === 'moveFlag'}
          title={t('world.tool.flag')}
          aria-label={t('world.tool.flag')}
          onclick={() => setMode('flag')}
        >
          <img src="/icons/flag.svg" alt="" />
        </button>
        <button
          type="button"
          class="dock-btn"
          class:active={ui.mode === 'construct'}
          title={t('world.tool.construct')}
          aria-label={t('world.tool.construct')}
          onclick={() => setMode('construct')}
        >
          <img src="/icons/cube.svg" alt="" />
        </button>
      {/if}

      <!-- 4. 24h Room History Replay -->
      <button
        type="button"
        class="dock-btn"
        class:active={historyOpen}
        title={t('world.left.replayHistory')}
        aria-label={t('world.left.replayHistory')}
        onclick={toggleHistory}
      >
        <img src="/icons/ic_videocam_white_36px.svg" alt="" />
      </button>

      <!-- 5. Auto-Layout Preview -->
      <button
        type="button"
        class="dock-btn"
        class:active={planner.previewEnabled || planner.editorOpen}
        title={t('world.left.autoLayout')}
        aria-label={t('world.left.autoLayout')}
        onclick={() => planner.togglePreview()}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <path d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm10 0h2v2h2v2h-2v2h-2v-2h-2v-2h2v-2z" />
        </svg>
      </button>

      <!-- 6. Room Grid View Switcher (1R / 4R / 9R) -->
      <button
        type="button"
        class="dock-btn text-dock"
        class:active={currentGridSide > 1}
        title={t('mobile.detailRoomsTitle')}
        aria-label={t('mobile.detailRoomsTitle')}
        onclick={cycleRoomGridView}
      >
        {t('mobile.roomMode', { n: currentGridSide * currentGridSide })}
      </button>

      <!-- 7. Display Options -->
      <button
        type="button"
        class="dock-btn"
        title={t('world.displayOptions')}
        aria-label={t('world.displayOptions')}
        onclick={() => (ui.displayOptionsOpen = true)}
      >
        <img src="/icons/cog.svg" alt="" />
      </button>
    </nav>
  {/if}

  <!-- Floating Thumb-Friendly 8-Way Creep D-Pad (auto-shows when an owned Creep / PC is selected) -->
  {#if controllableUnit && ui.mobileDrawer === 'inspector' && (ui.isLandscape || inspectorHeightPct < 68)}
    <div
      class="float-dpad"
      class:landscape-dpad={ui.isLandscape}
      class:collapsed={dpadCollapsed}
      style={ui.isLandscape
        ? `right:calc(var(--sar) + ${sideDrawerWidthPx + 14}px);`
        : `bottom:calc(${inspectorHeightPct}dvh + 10px);`}
    >
      <button type="button" class="dpad-hdr" onclick={() => (dpadCollapsed = !dpadCollapsed)}>
        <span class="dpad-name">{t('mobile.dpadTitle', { name: controllableUnit.name })}</span>
        <svg class="dpad-tog-ico" class:open={!dpadCollapsed} viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      {#if !dpadCollapsed}
        <div class="dpad-grid" role="group" aria-label={t('aside.movePad.ariaLabel')}>
          {#each DPAD_GRID as cell (cell.dir)}
            {#if cell.dir === 0}
              <div class="dpad-mid">{controllableUnit.x},{controllableUnit.y}</div>
            {:else}
              {@const wall = isWallTile(controllableUnit.room, controllableUnit.x, controllableUnit.y, cell.dx, cell.dy)}
              <button
                type="button"
                class="dpad-key"
                class:wall
                class:queued={dpadQueuedDir === cell.dir}
                disabled={dpadSending}
                aria-label={cell.labelKey ? t(cell.labelKey) : undefined}
                onclick={() => onDpadMove(cell.dir)}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" style="transform:rotate({cell.angle}deg)">
                  <path d="M12 19V5m0 0l-5.5 5.5M12 5l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </button>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <!-- Floating Search & Shard Switcher Modal -->
  {#if ui.mobileSearchOpen}
    <div class="pop-backdrop" role="presentation" onclick={() => (ui.mobileSearchOpen = false)}></div>
    <div class="mobile-popover search-popover fade-in" role="dialog" aria-label={t('mobile.searchTitle')}>
      <div class="pop-head">
        <span>{t('mobile.searchTitle')}</span>
        <button type="button" class="pop-x" onclick={() => (ui.mobileSearchOpen = false)}>✕</button>
      </div>

      <form class="msearch-form" class:shake={searchErr} onsubmit={doSearch}>
        <input
          type="search"
          placeholder={t('world.search.placeholder')}
          bind:value={search}
        />
        <button type="submit" class="btn primary" disabled={searchBusy}>{t('common.ok')}</button>
      </form>

      {#if session.shards.length > 1}
        <div class="pop-sec-lbl">{t('mobile.shardLabel')}</div>
        <div class="shard-pills">
          {#each session.shards as s}
            <button
              type="button"
              class="chip-btn"
              class:active={s.name === session.shard}
              onclick={() => {
                session.setShard(s.name);
                ui.mobileSearchOpen = false;
              }}
            >
              <b>{s.name}</b>
              {#if s.tick}
                <span class="chip-sub">{(s.tick / 1000).toFixed(1)}s</span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}

      <div class="pop-sec-lbl">{t('mobile.quickCamera')}</div>
      <div class="quick-cam-row">
        <button type="button" class="chip-btn" onclick={fitCurrentRoom}>{t('mobile.fitRoom')}</button>
        <button type="button" class="chip-btn" onclick={goWorldMap}>{t('mobile.worldMap')}</button>
      </div>

      <div class="pop-sec-lbl">{t('world.display.label')}</div>
      <div class="quick-cam-row">
        <button type="button" class="chip-btn" class:active={session.settings.mapOverlay === 'owner'} onclick={() => setMapOverlay('owner')}>
          {t('world.display.owner')}
        </button>
        <button type="button" class="chip-btn" class:active={session.settings.mapOverlay === 'minerals'} onclick={() => setMapOverlay('minerals')}>
          {t('world.display.minerals')}
        </button>
        <button type="button" class="chip-btn" class:active={session.settings.mapOverlay === 'none'} onclick={() => setMapOverlay('none')}>
          {t('world.display.none')}
        </button>
      </div>
    </div>
  {/if}

  <!-- Floating Account & Status Popover -->
  {#if ui.mobileAccountOpen}
    <div class="pop-backdrop" role="presentation" onclick={() => (ui.mobileAccountOpen = false)}></div>
    <div class="mobile-popover account-popover fade-in" role="dialog" aria-label={t('mobile.accountTitle')}>
      <div class="acc-user-row">
        {#if badgeUrl}
          <img class="acc-badge" src={badgeUrl} alt="" />
        {/if}
        <div class="acc-user-meta">
          <div class="acc-name">{session.user?.username}</div>
          <div class="acc-srv">{session.server?.name}</div>
        </div>
        <button
          type="button"
          class="btn small"
          onclick={() => {
            ui.mobileAccountOpen = false;
            ui.badgeEditorOpen = true;
          }}
        >
          {t('header.changeBadge')}
        </button>
      </div>

      <div class="acc-bars">
        <div class="acc-bar-row">
          <div class="acc-bar-lbl">
            <span>CPU</span>
            <b>{cpuUsedNum} / {cpuLimit}</b>
          </div>
          <div class="acc-track">
            <div class="acc-fill cpu" class:warn={cpuPct > 75} class:err={cpuPct >= 98} style="width:{cpuPct}%"></div>
          </div>
        </div>
        <div class="acc-bar-row">
          <div class="acc-bar-lbl">
            <span>{t('header.memLabel')}</span>
            <b>{Math.round(session.cpu.memory / 1024)} / 2048 KB</b>
          </div>
          <div class="acc-track">
            <div class="acc-fill mem" class:warn={memPct > 75} class:err={memPct >= 92} style="width:{memPct}%"></div>
          </div>
        </div>
      </div>

      <!-- Resources Strip (CR | Pixel, CPU Unlock, Access Key in one unified row) -->
      <div class="acc-res-bar">
        {#if session.user?.money !== undefined}
          <button type="button" class="acc-res-item credits" onclick={() => ((ui.mobileAccountOpen = false), (ui.page = 'market'))}>
            <img src="/icons/resource-credits.svg" alt="" />
            <span>{fmtCredits(session.user.money)}</span>
          </button>
        {/if}
        {#if session.isOfficial && session.user?.resources}
          <span class="acc-res-sep" aria-hidden="true"></span>
          <button type="button" class="acc-res-item pink" onclick={() => ((ui.mobileAccountOpen = false), (ui.page = 'inventory'))}>
            <img src="/icons/resource-pixel.svg" alt="" />
            <span>{(session.user.resources.pixel || 0).toLocaleString('en-US')}</span>
          </button>
          <button type="button" class="acc-res-item green" onclick={() => ((ui.mobileAccountOpen = false), (ui.page = 'inventory'))}>
            <img src="/icons/resource-cpu-unlock.svg" alt="" />
            <span>{(session.user.resources.cpuUnlock || 0).toLocaleString('en-US')}</span>
          </button>
          <button type="button" class="acc-res-item gold" onclick={() => ((ui.mobileAccountOpen = false), (ui.page = 'inventory'))}>
            <img src="/icons/resource-access-key.svg" alt="" />
            <span>{(session.user.resources.accessKey || 0).toLocaleString('en-US')}</span>
          </button>
        {/if}
      </div>

      <!-- Language Selector -->
      <div class="acc-lang-row">
        <span class="acc-lang-lbl">{t('common.language')}</span>
        <div class="acc-lang-pills">
          {#each LOCALE_OPTIONS as opt (opt.value)}
            <button
              type="button"
              class="chip-btn sm lang-chip"
              class:active={i18n.locale === opt.value}
              onclick={() => setLocale(opt.value)}
            >
              <span class="lang-txt" class:cjk={opt.value !== 'en'}>{opt.short}</span>
            </button>
          {/each}
        </div>
      </div>

      <!-- Quick Links -->
      <div class="acc-links">
        <button type="button" onclick={() => ((ui.mobileAccountOpen = false), ui.openProfile())}>{t('header.viewProfile')}</button>
        <button type="button" onclick={() => ((ui.mobileAccountOpen = false), (ui.page = 'messages'))}>
          {t('header.messages')}{#if session.unreadMessages > 0} ({session.unreadMessages}){/if}
        </button>
        {#if session.welcomeText}
          <button type="button" onclick={() => ((ui.mobileAccountOpen = false), (ui.welcomeOpen = true))}>
            {t('header.serverAnnouncement')}
          </button>
        {/if}
        <button type="button" onclick={() => ((ui.mobileAccountOpen = false), (ui.page = 'settings'))}>{t('menu.settings')}</button>
        <button type="button" onclick={() => ((ui.mobileAccountOpen = false), session.disconnect())}>{t('menu.changeServer')}</button>
        <button type="button" class="danger" onclick={() => ((ui.mobileAccountOpen = false), session.logout())}>{t('header.signOut')}</button>
      </div>
    </div>
  {/if}

  <!-- Inspector Slide-Out Drawer (Portrait Draggable Bottom Sheet / Landscape Draggable Right Drawer) -->
  {#if ui.mobileDrawer === 'inspector'}
    <section
      class="mobile-drawer inspector-drawer fade-in"
      class:expanded={ui.mobileInspectorExpanded}
      class:side-drawer={ui.isLandscape}
      class:dragging={draggingDrawer === 'inspector' || draggingDrawer === 'side'}
      style={ui.isLandscape ? `width:${sideDrawerWidthPx}px;` : `height:${inspectorHeightPct}dvh;`}
      aria-label={t('mobile.inspectorTitle')}
    >
      {#if !ui.isLandscape}
        <button
          type="button"
          class="sheet-handle-bar"
          onpointerdown={(e) => onSheetHandleDown(e, 'inspector')}
          onpointermove={(e) => onSheetHandleMove(e, 'inspector')}
          onpointerup={(e) => onSheetHandleUp(e, 'inspector')}
          onpointercancel={(e) => onSheetHandleUp(e, 'inspector')}
          aria-label={ui.mobileInspectorExpanded ? t('mobile.restore') : t('mobile.expand')}
        >
          <span class="sheet-pill"></span>
        </button>
      {:else}
        <div
          class="side-resize-bar"
          role="separator"
          aria-orientation="vertical"
          onpointerdown={onSideHandleDown}
          onpointermove={onSideHandleMove}
          onpointerup={onSideHandleUp}
          onpointercancel={onSideHandleUp}
        ></div>
      {/if}

      <div class="drawer-header">
        <div class="dh-title">
          <span class="dh-room">{ui.selectedRoom || ui.cameraRoom || t('mobile.inspectorTitle')}</span>
          {#if ui.selectedX >= 0 && ui.selectedY >= 0}
            <span class="dh-coord">({ui.selectedX}, {ui.selectedY})</span>
          {/if}
        </div>
        <div class="dh-actions">
          {#if ui.mode === 'construct'}
            <button type="button" class="dh-btn accent" onclick={() => ui.closeMobileDrawers()}>
              {t('mobile.placeOnMap')}
            </button>
          {/if}
          {#if !ui.isLandscape}
            <button
              type="button"
              class="dh-btn"
              onclick={() => toggleDrawerExpand('inspector')}
            >
              {ui.mobileInspectorExpanded ? t('mobile.restore') : t('mobile.expand')}
            </button>
          {/if}
          <button
            type="button"
            class="dh-btn close"
            onclick={() => {
              if (ui.mode === 'construct') {
                ui.closeMobileDrawers();
              } else {
                clearSelection();
                ui.closeMobileDrawers();
              }
            }}
            aria-label={t('common.close')}
          >
            ✕
          </button>
        </div>
      </div>

      <div class="drawer-scroll inspector-scroll">
        {#if ui.mode === 'construct'}
          <ConstructBlock />
        {/if}
        <ObjectView />
        {#if ui.selectedIds.length === 0 && !ui.selectedId && ui.mode !== 'construct'}
          <div class="inspector-empty">{t('mobile.tapTileHint')}</div>
        {/if}
      </div>
    </section>
  {/if}

  <!-- Console / Memory / Script Slide-Out Drawer (Draggable Height + Keyboard-Safe) -->
  {#if ui.mobileDrawer === 'console'}
    <section
      class="mobile-drawer console-drawer fade-in"
      class:expanded={ui.mobileConsoleExpanded}
      class:side-drawer={ui.isLandscape}
      class:dragging={draggingDrawer === 'console' || draggingDrawer === 'side'}
      style={keyboardInset > 60
        ? `bottom:${keyboardInset}px;height:${Math.min(ui.visualViewportHeight - 12, ui.isLandscape ? ui.visualViewportHeight - 16 : Math.round(ui.visualViewportHeight * 0.78))}px;`
        : ui.isLandscape
          ? (ui.mobileConsoleExpanded ? '' : `width:${Math.max(360, sideDrawerWidthPx)}px;`)
          : `height:${consoleHeightPct}dvh;`}
      aria-label={t('mobile.consoleBtn')}
    >
      {#if !ui.isLandscape}
        <button
          type="button"
          class="sheet-handle-bar"
          onpointerdown={(e) => onSheetHandleDown(e, 'console')}
          onpointermove={(e) => onSheetHandleMove(e, 'console')}
          onpointerup={(e) => onSheetHandleUp(e, 'console')}
          onpointercancel={(e) => onSheetHandleUp(e, 'console')}
          aria-label={ui.mobileConsoleExpanded ? t('mobile.restore') : t('mobile.expand')}
        >
          <span class="sheet-pill"></span>
        </button>
      {:else}
        <div
          class="side-resize-bar"
          role="separator"
          aria-orientation="vertical"
          onpointerdown={onSideHandleDown}
          onpointermove={onSideHandleMove}
          onpointerup={onSideHandleUp}
          onpointercancel={onSideHandleUp}
        ></div>
      {/if}

      <div class="drawer-header console-hdr">
        <div class="console-tabs" role="tablist">
          {#each CONSOLE_TABS as tab (tab.id)}
            <button
              type="button"
              role="tab"
              class="ctab"
              class:active={ui.bottomTab === tab.id}
              aria-selected={ui.bottomTab === tab.id}
              onclick={() => selectConsoleTab(tab.id)}
            >
              {t(tab.labelKey)}
            </button>
          {/each}
        </div>

        <div class="dh-actions">
          <button
            type="button"
            class="dh-btn"
            onclick={() => toggleDrawerExpand('console')}
          >
            {ui.mobileConsoleExpanded ? t('mobile.restore') : t('mobile.expand')}
          </button>
          <button
            type="button"
            class="dh-btn close"
            onclick={() => ui.closeMobileDrawers()}
            aria-label={t('common.close')}
          >
            ✕
          </button>
        </div>
      </div>

      <div class="console-body">
        {#if mountedTabs.console}
          <div class="tab-pane" class:hidden={ui.bottomTab !== 'console'}>
            <Console active={ui.mobileDrawer === 'console' && ui.bottomTab === 'console'} />
          </div>
        {/if}
        {#if mountedTabs.memory}
          <div class="tab-pane" class:hidden={ui.bottomTab !== 'memory'}>
            <Memory active={ui.mobileDrawer === 'console' && ui.bottomTab === 'memory'} />
          </div>
        {/if}
        {#if mountedTabs.script}
          <div class="tab-pane" class:hidden={ui.bottomTab !== 'script'}>
            <Script active={ui.mobileDrawer === 'console' && ui.bottomTab === 'script'} />
          </div>
        {/if}
      </div>
    </section>
  {/if}
</div>

{#if ui.displayOptionsOpen}
  <DisplayOptionsModal />
{/if}

<style>
  .mhud {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 40;
  }

  .glass-pill {
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 40px;
    border-radius: 20px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(25, 27, 33, 0.84);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    color: #ecefff;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
    cursor: pointer;
    padding: 0 12px;
    font-size: 13px;
    font-weight: 500;
    transition: background 0.15s, border-color 0.15s, transform 0.1s;
  }
  .glass-pill:active {
    transform: scale(0.96);
  }
  .glass-pill.active {
    border-color: rgba(121, 134, 203, 0.75);
    background: rgba(45, 53, 94, 0.9);
  }

  /* Top-left pill cluster */
  .top-left {
    position: absolute;
    top: calc(var(--sat) + 10px);
    left: calc(var(--sal) + 10px);
    display: flex;
    align-items: center;
    gap: 8px;
    z-index: 50;
  }
  .menu-btn {
    width: 40px;
    padding: 0;
    justify-content: center;
    position: relative;
  }
  .dot-badge {
    position: absolute;
    top: -3px;
    right: -3px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: #e53935;
    color: #fff;
    font-size: 9px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .room-pill {
    padding: 0 12px 0 10px;
    max-width: 46vw;
  }
  .shard-chip {
    background: rgba(89, 115, 255, 0.28);
    color: #b7c6ff;
    font-size: 11px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 10px;
    line-height: 1.2;
  }
  .room-name {
    font-family: var(--font-mono);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.3px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .search-ico {
    opacity: 0.65;
    flex-shrink: 0;
  }

  /* Top-right account pill */
  .top-right {
    position: absolute;
    top: calc(var(--sat) + 10px);
    right: calc(var(--sar) + 10px);
    z-index: 50;
  }
  .account-pill {
    padding: 4px 5px 4px 10px;
    gap: 8px;
  }
  .mini-bars {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 34px;
  }
  .mbar-track {
    height: 4px;
    width: 100%;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.14);
    overflow: hidden;
    display: block;
  }
  .mbar-fill {
    display: block;
    height: 100%;
    border-radius: 2px;
    transition: width 0.3s ease;
  }
  .mbar-fill.cpu {
    background: #57d68d;
  }
  .mbar-fill.mem {
    background: #66b2ff;
  }
  .mbar-fill.warn {
    background: #ffd180;
  }
  .mbar-fill.err {
    background: #ff5154;
  }
  .avatar-img,
  .avatar-fallback {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #2b3040;
    color: #fff;
    font-weight: 700;
    font-size: 13px;
    flex-shrink: 0;
  }

  /* Active tool mode banner */
  .mode-banner {
    pointer-events: auto;
    position: absolute;
    top: calc(var(--sat) + 58px);
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100vw - 24px);
    background: rgba(46, 56, 112, 0.94);
    border: 1px solid rgba(140, 160, 255, 0.5);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    border-radius: 18px;
    padding: 5px 6px 5px 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
    z-index: 55;
  }
  .mb-text {
    font-size: 12px;
    color: #fff;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mb-btn {
    border: 1px solid rgba(255, 255, 255, 0.2);
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
    border-radius: 12px;
    padding: 4px 10px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .mb-btn.primary {
    background: #5973ff;
    border-color: #7c92ff;
  }

  /* Flag settings popover */
  .flag-popover {
    pointer-events: auto;
    position: absolute;
    top: calc(var(--sat) + 102px);
    left: 50%;
    transform: translateX(-50%);
    width: min(320px, calc(100vw - 24px));
    background: rgba(30, 32, 40, 0.96);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 12px;
    padding: 10px 12px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);
    z-index: 56;
  }
  .fp-row {
    display: flex;
    gap: 6px;
    margin-bottom: 8px;
  }
  .fp-input {
    flex: 1;
    min-width: 0;
    height: 34px;
    border-radius: 6px;
    background: #20222a;
    border: 1px solid rgba(255, 255, 255, 0.14);
    padding: 0 10px;
    color: #fff;
  }
  .fp-gen,
  .fp-close {
    width: 34px;
    height: 34px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: #2b2e3a;
    color: #ddd;
    cursor: pointer;
  }
  .fp-lbl {
    font-size: 11px;
    color: #9aa0b4;
    margin: 4px 0;
  }
  .fp-swatches {
    display: flex;
    gap: 5px;
    margin-bottom: 6px;
  }
  .fp-swatch {
    flex: 1;
    height: 24px;
    border-radius: 5px;
    border: 2px solid transparent;
    cursor: pointer;
    padding: 0;
  }
  .fp-swatch.active {
    border-color: #fff;
    box-shadow: 0 0 0 1px #000;
  }

  /* Floating capsules (Auto-Layout / History Replay) */
  .float-capsule {
    pointer-events: auto;
    position: absolute;
    left: calc(var(--sal) + 10px);
    right: calc(var(--sar) + 10px);
    bottom: calc(var(--sab) + 68px);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 12px;
    background: rgba(25, 27, 33, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.15);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5);
    z-index: 49;
    overflow-x: auto;
  }
  .cap-select {
    height: 30px;
    border-radius: 7px;
    background-color: #262936;
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #ecefff;
    font-size: 12px;
    padding: 0 22px 0 8px;
    max-width: 120px;
  }
  .cap-select.rcl {
    max-width: 62px;
  }
  .cap-btn {
    height: 30px;
    padding: 0 9px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.08);
    color: #e4e8f8;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .cap-btn.ico-only {
    width: 30px;
    padding: 0;
  }
  .cap-btn.active,
  .cap-btn.primary {
    background: #3f51b5;
    border-color: #6c82ff;
    color: #fff;
  }
  .cap-btn.err {
    background: #8a2c2c;
    border-color: #ff6b6b;
  }
  .cap-close {
    width: 30px;
    height: 30px;
    border-radius: 7px;
    border: none;
    background: rgba(255, 255, 255, 0.08);
    color: #bbb;
    cursor: pointer;
    flex-shrink: 0;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .replay-range {
    flex: 1;
    min-width: 80px;
    accent-color: #5973ff;
  }
  .replay-meta {
    font-family: var(--font-mono);
    font-size: 11px;
    color: #b7c6ff;
    white-space: nowrap;
  }

  /* Rate limit pill (sits cleanly above bottom dock) */
  .rate-limit-pill {
    pointer-events: auto;
    position: absolute;
    right: calc(var(--sar) + 10px);
    bottom: calc(var(--sab) + 68px);
    height: 30px;
    padding: 0 11px;
    border-radius: 15px;
    border: 1px solid rgba(255, 213, 79, 0.7);
    background: rgba(88, 66, 12, 0.92);
    color: #ffe082;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    z-index: 49;
  }

  /* Minimal bottom-left tick/fps readout (sits cleanly above bottom dock) */
  .tick-micro {
    pointer-events: none;
    position: absolute;
    left: calc(var(--sal) + 10px);
    bottom: calc(var(--sab) + 68px);
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 3px 8px;
    border-radius: 9px;
    background: rgba(18, 20, 25, 0.65);
    color: rgba(220, 226, 245, 0.75);
    font-family: var(--font-mono);
    font-size: 10.5px;
    z-index: 45;
  }

  /* Unified Bottom Floating Navigation Dock (all tools + Console in one row) */
  .bottom-dock {
    pointer-events: auto;
    position: absolute;
    left: calc(var(--sal) + 10px);
    right: calc(var(--sar) + 10px);
    bottom: calc(var(--sab) + 10px);
    max-width: 420px;
    margin: 0 auto;
    height: 48px;
    padding: 4px;
    border-radius: 16px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(25, 27, 33, 0.88);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.52);
    display: flex;
    align-items: center;
    gap: 4px;
    z-index: 50;
  }
  .dock-btn {
    flex: 1 1 0;
    min-width: 0;
    height: 40px;
    border-radius: 12px;
    border: 1px solid transparent;
    background: transparent;
    color: #dfe4ff;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
    position: relative;
    transition: background 0.14s, border-color 0.14s, transform 0.1s;
  }
  .dock-btn:active {
    transform: scale(0.93);
    background: rgba(255, 255, 255, 0.1);
  }
  .dock-btn.active {
    background: rgba(63, 81, 181, 0.9);
    border-color: rgba(140, 158, 255, 0.75);
    color: #fff;
  }
  .dock-btn img {
    width: 20px;
    height: 20px;
    display: block;
    opacity: 0.92;
  }
  .dock-btn.text-dock {
    font-size: 12px;
    font-weight: 700;
    font-family: var(--font-mono);
  }
  .console-prompt {
    font-family: var(--font-mono);
    font-size: 14px;
    font-weight: 700;
    letter-spacing: -0.5px;
    color: inherit;
  }
  .err-dot {
    position: absolute;
    top: 3px;
    right: 4px;
    min-width: 15px;
    height: 15px;
    padding: 0 4px;
    border-radius: 8px;
    background: #ff4f4f;
    color: #fff;
    font-size: 9px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  /* Floating Thumb-Friendly Creep D-Pad */
  .float-dpad {
    pointer-events: auto;
    position: absolute;
    right: calc(var(--sar) + 12px);
    bottom: calc(46% + 10px);
    background: rgba(24, 26, 33, 0.9);
    border: 1px solid rgba(121, 134, 203, 0.45);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    border-radius: 12px;
    padding: 6px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
    z-index: 62;
  }
  .float-dpad.landscape-dpad {
    right: calc(var(--sar) + 332px);
    bottom: calc(var(--sab) + 12px);
  }
  .dpad-hdr {
    width: 100%;
    border: none;
    background: transparent;
    color: #cfd6f4;
    font-size: 11px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 4px 6px;
    cursor: pointer;
  }
  .float-dpad.collapsed .dpad-hdr {
    padding-bottom: 2px;
  }
  .dpad-name {
    max-width: 108px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dpad-tog-ico {
    flex-shrink: 0;
    opacity: 0.78;
    transition: transform 0.16s ease;
  }
  .dpad-tog-ico.open {
    transform: rotate(180deg);
  }
  .dpad-grid {
    display: grid;
    grid-template-columns: repeat(3, 40px);
    grid-template-rows: repeat(3, 40px);
    gap: 4px;
  }
  .dpad-key {
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 8px;
    background: rgba(54, 60, 82, 0.85);
    color: #fff;
    font-size: 17px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
  }
  .dpad-key:active {
    background: #5973ff;
    transform: scale(0.93);
  }
  .dpad-key.wall {
    background: rgba(30, 32, 38, 0.75);
    color: #555;
  }
  .dpad-key.queued {
    background: #3f51b5;
    border-color: #9bb0ff;
  }
  .dpad-mid {
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(15, 17, 22, 0.8);
    border-radius: 8px;
    font-family: var(--font-mono);
    font-size: 10px;
    color: #8f98b2;
  }

  /* Floating Popovers (Search & Account) */
  .pop-backdrop {
    pointer-events: auto;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.48);
    z-index: 68;
  }
  .mobile-popover {
    pointer-events: auto;
    position: fixed;
    top: calc(var(--sat) + 56px);
    left: 12px;
    right: 12px;
    max-width: 400px;
    max-height: calc(100dvh - var(--sat) - var(--sab) - 74px);
    overflow-y: auto;
    margin: 0 auto;
    background: #1f222b;
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 14px;
    padding: 14px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.65);
    z-index: 70;
    color: #e4e7f5;
  }
  .pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 14px;
    font-weight: 600;
    margin-bottom: 10px;
  }
  .pop-x {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    border: none;
    background: rgba(255, 255, 255, 0.08);
    color: #ccc;
    cursor: pointer;
  }
  .msearch-form {
    display: flex;
    gap: 8px;
    margin-bottom: 12px;
  }
  .msearch-form input {
    flex: 1;
    min-width: 0;
    height: 40px;
    padding: 0 12px;
    border-radius: 8px;
    background: #14161c;
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #fff;
  }
  .msearch-form.shake {
    animation: mshake 0.3s;
  }
  @keyframes mshake {
    25% { transform: translateX(-5px); }
    75% { transform: translateX(5px); }
  }
  .pop-sec-lbl {
    font-size: 11px;
    font-weight: 600;
    color: #8f96ad;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    margin: 10px 0 6px;
  }
  .shard-pills,
  .quick-cam-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: #292d3a;
    color: #dce1f5;
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }
  .chip-btn.sm {
    height: 28px;
    padding: 0 10px;
    font-size: 11px;
  }
  .chip-btn.active {
    background: #3f51b5;
    border-color: #7986cb;
    color: #fff;
  }
  .chip-sub {
    font-size: 10px;
    opacity: 0.7;
  }

  /* Account popover content */
  .acc-user-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
  }
  .acc-badge {
    width: 38px;
    height: 38px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .acc-user-meta {
    flex: 1;
    min-width: 0;
  }
  .acc-name {
    font-size: 15px;
    font-weight: 600;
    color: #fff;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .acc-srv {
    font-size: 11px;
    color: #8f96ad;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .acc-bars {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 12px;
  }
  .acc-bar-lbl {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: #b4bcd4;
    margin-bottom: 3px;
  }
  .acc-track {
    height: 6px;
    border-radius: 3px;
    background: #14161c;
    overflow: hidden;
  }
  .acc-fill {
    height: 100%;
    border-radius: 3px;
  }
  .acc-fill.cpu {
    background: #57d68d;
  }
  .acc-fill.mem {
    background: #66b2ff;
  }
  .acc-fill.warn {
    background: #ffd180;
  }
  .acc-fill.err {
    background: #ff5154;
  }
  .acc-res-bar {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 2px;
    padding: 4px 6px;
    border-radius: 8px;
    background: #262a35;
    border: 1px solid rgba(255, 255, 255, 0.09);
    margin-bottom: 12px;
  }
  .acc-res-item {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 28px;
    padding: 0 5px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #e4e8f5;
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: pointer;
    flex: 1 1 auto;
    min-width: 0;
  }
  .acc-res-item:active {
    background: rgba(255, 255, 255, 0.08);
  }
  .acc-res-item.credits {
    flex: 0 0 auto;
    color: #eef1ff;
    padding: 0 6px 0 4px;
  }
  .acc-res-item img {
    width: 15px;
    height: 15px;
    object-fit: contain;
    flex-shrink: 0;
    display: block;
  }
  /* resource-cpu-unlock (52x20) & resource-pixel (70x20) have wide horizontal glow padding;
     center-crop them so all 4 resource icons match in crisp visual size and spacing */
  .acc-res-item.green img,
  .acc-res-item.pink img {
    width: 17px;
    height: 17px;
    object-fit: cover;
    object-position: center;
  }
  .acc-res-sep {
    width: 1px;
    height: 16px;
    background: rgba(255, 255, 255, 0.12);
    flex-shrink: 0;
    margin: 0 2px;
  }
  .acc-res-item.green { color: #5bd37d; }
  .acc-res-item.pink { color: #ff7e82; }
  .acc-res-item.gold { color: #e2d144; }
  .acc-lang-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 0;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    margin-bottom: 10px;
  }
  .acc-lang-lbl {
    font-size: 12px;
    color: #a6aec4;
  }
  .acc-lang-pills {
    display: flex;
    gap: 5px;
  }
  .lang-chip {
    min-width: 36px;
    justify-content: center;
    padding: 0 10px;
    line-height: 1;
  }
  .lang-txt {
    display: inline-block;
    line-height: 1;
  }
  .lang-txt.cjk {
    transform: translateY(-1px);
  }
  .acc-links {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .acc-links button {
    height: 36px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: #282c38;
    color: #dbe0f5;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .acc-links button.danger {
    grid-column: 1 / -1;
    background: rgba(140, 42, 42, 0.45);
    border-color: rgba(255, 115, 120, 0.35);
    color: #ffb3b5;
  }

  /* Slide-Out Drawers (Portrait Bottom Sheet & Landscape Side Drawer) */
  .mobile-drawer {
    pointer-events: auto;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    background: #25272e;
    border-top: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 16px 16px 0 0;
    box-shadow: 0 -10px 32px rgba(0, 0, 0, 0.65);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 60;
    padding-bottom: var(--sab);
  }
  .inspector-drawer {
    height: 46%;
    min-height: 220px;
    max-height: calc(100dvh - var(--sat) - 16px);
  }
  .inspector-drawer.expanded {
    height: calc(86dvh - var(--sat));
  }
  .console-drawer {
    height: 58%;
    min-height: 240px;
    max-height: calc(100dvh - var(--sat) - 12px);
  }
  .console-drawer.expanded {
    height: calc(90dvh - var(--sat));
  }

  /* Landscape side-drawer override */
  .mobile-drawer.side-drawer {
    top: calc(var(--sat) + 8px);
    bottom: calc(var(--sab) + 8px);
    left: auto;
    right: calc(var(--sar) + 8px);
    height: auto;
    max-height: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 14px;
    padding-bottom: 0;
  }
  .inspector-drawer.side-drawer {
    width: min(320px, 46vw);
  }
  .console-drawer.side-drawer {
    width: min(420px, 56vw);
  }
  .console-drawer.side-drawer.expanded {
    width: calc(100vw - var(--sal) - var(--sar) - 16px);
  }

  .sheet-handle-bar {
    height: 24px;
    flex: 0 0 24px;
    border: none;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: ns-resize;
    touch-action: none;
    padding: 0;
    user-select: none;
  }
  .sheet-pill {
    width: 44px;
    height: 4px;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.3);
    transition: width 0.12s, background-color 0.12s;
  }
  .mobile-drawer.dragging .sheet-pill,
  .sheet-handle-bar:active .sheet-pill {
    width: 60px;
    background: rgba(121, 134, 203, 0.9);
  }
  .side-resize-bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 10px;
    cursor: ew-resize;
    touch-action: none;
    z-index: 5;
  }

  .drawer-header {
    height: 40px;
    flex: 0 0 40px;
    padding: 0 10px 0 14px;
    background: #2e313b;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .dh-title {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }
  .dh-room {
    font-family: var(--font-mono);
    font-size: 13px;
    font-weight: 700;
    color: #fff;
  }
  .dh-coord {
    font-family: var(--font-mono);
    font-size: 11px;
    color: #9aa4c2;
  }
  .dh-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .dh-btn {
    height: 28px;
    padding: 0 10px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.08);
    color: #dce2f5;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .dh-btn.accent {
    background: #3f51b5;
    border-color: #6c82ff;
    color: #fff;
  }
  .dh-btn.close {
    width: 28px;
    padding: 0;
    font-size: 13px;
  }

  .drawer-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
  }
  .inspector-scroll {
    background: #25272e;
    padding: 6px 8px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .inspector-scroll :global(.aside-block) {
    border-radius: 6px;
    overflow: hidden;
    background: #2b2d35;
    border: 1px solid rgba(255, 255, 255, 0.07);
    flex-shrink: 0;
  }
  .inspector-scroll :global(.aside-block-header) {
    padding: 7px 10px;
    font-size: 11px;
    border-top: none;
  }
  .inspector-scroll :global(.aside-block-content) {
    padding: 8px 10px 10px;
  }
  .inspector-empty {
    padding: 24px 16px;
    text-align: center;
    color: #888;
    font-size: 12px;
  }

  /* Console drawer tabs */
  .console-hdr {
    padding-left: 8px;
  }
  .console-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .ctab {
    height: 28px;
    padding: 0 12px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: #9ea6bf;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .ctab.active {
    background: #3f51b5;
    color: #fff;
  }
  .console-body {
    flex: 1;
    min-height: 0;
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .tab-pane {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .tab-pane.hidden {
    display: none;
  }
</style>
