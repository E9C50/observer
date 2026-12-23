<script lang="ts">
  import { onDestroy } from 'svelte';
  import { session } from '../lib/state/session.svelte';
  import { ui } from '../lib/state/ui.svelte';
  import Header from './Header.svelte';
  import SideMenu from './SideMenu.svelte';
  import WorldCanvas from './WorldCanvas.svelte';
  import WorldOverlay from './WorldOverlay.svelte';
  import Aside from './aside/Aside.svelte';
  import BottomPanel from './panel/BottomPanel.svelte';
  import PageHost from './pages/PageHost.svelte';
  import Toast from './Toast.svelte';
  import WelcomeDialog from './WelcomeDialog.svelte';
  import BadgeModal from './BadgeModal.svelte';
  import PlannerModal from './planner/PlannerModal.svelte';
  import { planner } from '../lib/planner/strategies.svelte';
  import { clearPlannerObjectsCache, evaluateCenterRoomLayout } from '../lib/planner/controller';
  import { t } from '../lib/i18n/index.svelte';
  import { clearSelection } from './actions';

  let bodyEl = $state<HTMLDivElement | null>(null);
  let dock = $derived(session.settings.panelDock);
  let lastWelcomeSeq = 0;
  let lastReconnectSeq = 0;
  let bannerNow = $state(Date.now());

  let showConnBanner = $derived(
    session.status === 'online' &&
      (session.authExpired ||
        session.socketState === 'closed' ||
        session.socketState === 'connecting' ||
        session.socketState === 'reauthing' ||
        session.socketState === 'open'),
  );

  let retryInSec = $derived(
    session.nextReconnectAt > bannerNow ? Math.ceil((session.nextReconnectAt - bannerNow) / 1000) : 0,
  );

  $effect(() => {
    if (!showConnBanner || session.nextReconnectAt <= Date.now()) return;
    bannerNow = Date.now();
    const id = setInterval(() => {
      bannerNow = Date.now();
    }, 1000);
    return () => clearInterval(id);
  });

  $effect(() => {
    const seq = session.reconnectSeq;
    if (seq > 0 && seq !== lastReconnectSeq) {
      lastReconnectSeq = seq;
      ui.showToast(t('game.reconnected'));
    }
  });

  $effect(() => {
    const v = session.badgeVersion;
    if (v > 0) {
      ui.world?.refreshUserBadges();
    }
  });

  $effect(() => {
    const v = session.decorationsVersion;
    if (v > 0) {
      ui.world?.refreshDecorations();
    }
  });

  // Live Room Auto-Layout Planner preview: re-run active JS strategy whenever center room,
  // strategy code/selection, shard, or preview toggle changes.
  $effect(() => {
    const enabled = planner.previewEnabled;
    const room = ui.cameraRoom;
    const world = ui.world;
    void planner.activeId;
    void planner.revision;
    void session.shard;
    if (!world) return;
    if (!enabled) {
      world.setLayoutPreview(null, []);
      return;
    }
    if (room) {
      void evaluateCenterRoomLayout(room);
    }
  });

  // Re-filter RCL level on cached blueprint without re-running strategy JS
  $effect(() => {
    const rcl = planner.rclFilter;
    const res = planner.lastResult;
    if (planner.previewEnabled && ui.world && res && !res.error && res.roomName === ui.cameraRoom) {
      ui.world.setLayoutPreview(res.roomName, res.buildings, rcl, planner.opacity);
    }
  });

  // Adjust blueprint transparency on GPU without re-rasterizing
  $effect(() => {
    const op = planner.opacity;
    if (planner.previewEnabled && ui.world) {
      ui.world.setLayoutPreviewOpacity(op);
    }
  });

  // Hide or restore existing structures & units in the currently previewed center room
  $effect(() => {
    const world = ui.world;
    const hideRoom = planner.previewEnabled && planner.hideExisting && ui.cameraRoom ? ui.cameraRoom : null;
    world?.setLayoutHideRoom(hideRoom);
  });

  // Clear cached room objects when switching server/shard
  $effect(() => {
    void session.connectionSeq;
    void session.shard;
    clearPlannerObjectsCache();
  });

  // Automatically display the server's `welcomeText` announcement once per connection
  // (matching official Screeps `dlg-world-welcome`).
  $effect(() => {
    const seq = session.connectionSeq;
    const text = session.welcomeText;
    if (seq > 0 && seq !== lastWelcomeSeq && text) {
      lastWelcomeSeq = seq;
      ui.welcomeOpen = true;
    } else if (seq === 0) {
      ui.welcomeOpen = false;
    }
  });

  onDestroy(() => {
    ui.welcomeOpen = false;
    ui.badgeEditorOpen = false;
    planner.editorOpen = false;
  });

  // pause the WebGL loop while a full page covers the world (saves CPU/GPU)
  $effect(() => {
    const w = ui.world;
    if (!w) return;
    const ticker = w.renderer.app?.ticker;
    if (!ticker) return;
    if (ui.page === 'world') ticker.start();
    else ticker.stop();
  });

  function onKey(e: KeyboardEvent) {
    if (planner.editorOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        planner.editorOpen = false;
      }
      return;
    }
    if (ui.badgeEditorOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        ui.badgeEditorOpen = false;
      }
      return;
    }
    if (ui.welcomeOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        ui.welcomeOpen = false;
      }
      return;
    }
    const target = e.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable || target.closest('.cm-editor'))) return;
    const w = ui.world;
    if (!w || ui.page !== 'world') return;
    const step = 120;
    switch (e.key) {
      case 'Escape':
        if (ui.mode !== 'view') ui.mode = 'view';
        else clearSelection();
        break;
      case '+':
      case '=':
        w.zoomBy(1.4);
        break;
      case '-':
      case '_':
        w.zoomBy(1 / 1.4);
        break;
      case 'ArrowLeft':
      case 'a':
        w.camera.flyTo(w.camera.tx - step / w.camera.zoom, w.camera.ty);
        break;
      case 'ArrowRight':
      case 'd':
        w.camera.flyTo(w.camera.tx + step / w.camera.zoom, w.camera.ty);
        break;
      case 'ArrowUp':
      case 'w':
        w.camera.flyTo(w.camera.tx, w.camera.ty - step / w.camera.zoom);
        break;
      case 'ArrowDown':
      case 's':
        w.camera.flyTo(w.camera.tx, w.camera.ty + step / w.camera.zoom);
        break;
      case '`':
        ui.bottomOpen = !ui.bottomOpen;
        break;
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="game" class:menu-open={ui.menuOpen}>
  <Header />
  <div class="body" class:world-grid={ui.page === 'world'} class:dock-bottom={dock === 'bottom'} class:dock-left={dock === 'left'} class:dock-right={dock === 'right'} bind:this={bodyEl}>
    <div class="viewport">
      <WorldCanvas />
      {#if ui.page === 'world'}
        <WorldOverlay />
      {:else}
        <PageHost />
      {/if}
    </div>
    {#if ui.page === 'world'}
      <div class="panel-slot">
        <BottomPanel centerEl={bodyEl} />
      </div>
      <div class="aside-slot">
        <Aside />
      </div>
    {/if}
  </div>
  <SideMenu />
  <WelcomeDialog />
  <BadgeModal />
  <PlannerModal />
  <Toast />
  {#if showConnBanner}
    <div class="conn-banner" class:auth-err={session.authExpired}>
      <span class="conn-dot"></span>
      <span class="conn-text">
        {#if session.authExpired}
          {t('game.authExpired')}
        {:else if session.socketState === 'reauthing'}
          {t('game.reauthing')}
        {:else if session.socketState === 'connecting' || session.socketState === 'open'}
          {session.reconnectAttempt > 1
            ? t('game.reconnectingAttempt', { count: session.reconnectAttempt })
            : t('game.reconnecting')}
        {:else}
          {retryInSec > 0
            ? t('game.waitingReconnectSec', { sec: retryInSec })
            : t('game.waitingReconnect')}
        {/if}
      </span>
      <button type="button" class="conn-btn" onclick={() => session.reconnectNow()}>{t('game.reconnectNow')}</button>
      {#if session.authExpired}
        <button type="button" class="conn-btn danger" onclick={() => session.disconnect()}>{t('game.relogin')}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .game {
    height: 100%;
    display: flex;
    flex-direction: column;
    background: #111;
  }
  .body {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
    position: relative;
    transition: transform 0.3s, filter 0.3s;
  }
  .game.menu-open .body {
    filter: grayscale(0.75) blur(3px);
    transform: translateX(44px);
  }
  /* Bottom dock: [ Map / Console ] | Aside */
  .body.world-grid.dock-bottom {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: minmax(0, 1fr) auto;
  }
  .body.world-grid.dock-bottom .viewport {
    grid-column: 1;
    grid-row: 1;
  }
  .body.world-grid.dock-bottom .panel-slot {
    grid-column: 1;
    grid-row: 2;
  }
  .body.world-grid.dock-bottom .aside-slot {
    grid-column: 2;
    grid-row: 1 / 3;
  }
  /* Left dock: Console | Map | Aside */
  .body.world-grid.dock-left {
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-rows: minmax(0, 1fr);
  }
  .body.world-grid.dock-left .panel-slot {
    grid-column: 1;
    grid-row: 1;
  }
  .body.world-grid.dock-left .viewport {
    grid-column: 2;
    grid-row: 1;
  }
  .body.world-grid.dock-left .aside-slot {
    grid-column: 3;
    grid-row: 1;
  }
  /* Right dock: Map | Aside | Console (Aside stays directly to the left of right-docked Console) */
  .body.world-grid.dock-right {
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-rows: minmax(0, 1fr);
  }
  .body.world-grid.dock-right .viewport {
    grid-column: 1;
    grid-row: 1;
  }
  .body.world-grid.dock-right .aside-slot {
    grid-column: 2;
    grid-row: 1;
  }
  .body.world-grid.dock-right .panel-slot {
    grid-column: 3;
    grid-row: 1;
  }
  .panel-slot,
  .aside-slot {
    min-width: 0;
    min-height: 0;
    display: flex;
  }
  .body.world-grid.dock-bottom .panel-slot {
    display: block;
  }
  .viewport {
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    container-type: inline-size;
  }
  .conn-banner {
    position: fixed;
    top: calc(var(--header-h) + 8px);
    left: 50%;
    transform: translateX(-50%);
    background: rgba(107, 47, 47, 0.96);
    border: 1px solid rgba(255, 168, 168, 0.35);
    color: #ffd0d0;
    padding: 6px 12px;
    border-radius: 4px;
    z-index: 2000;
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
    white-space: nowrap;
  }
  .conn-banner.auth-err {
    background: rgba(122, 62, 24, 0.96);
    border-color: rgba(255, 200, 120, 0.45);
    color: #ffe3b8;
  }
  .conn-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #ff7b7b;
    flex-shrink: 0;
    animation: conn-blink 1.2s ease-in-out infinite;
  }
  .conn-banner.auth-err .conn-dot {
    background: #ffbe4f;
  }
  @keyframes conn-blink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
  }
  .conn-btn {
    padding: 2px 8px;
    border-radius: 3px;
    border: 1px solid rgba(255, 255, 255, 0.28);
    background: rgba(255, 255, 255, 0.14);
    color: #fff;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    line-height: 1.4;
  }
  .conn-btn:hover {
    background: rgba(255, 255, 255, 0.24);
  }
  .conn-btn.danger {
    background: rgba(220, 60, 60, 0.4);
    border-color: rgba(255, 140, 140, 0.45);
  }
  .conn-btn.danger:hover {
    background: rgba(220, 60, 60, 0.6);
  }
</style>
