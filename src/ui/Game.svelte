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
  import MobileHud from './mobile/MobileHud.svelte';
  import PageHost from './pages/PageHost.svelte';
  import Toast from './Toast.svelte';
  import WelcomeDialog from './WelcomeDialog.svelte';
  import BadgeModal from './BadgeModal.svelte';
  import PlannerModal from './planner/PlannerModal.svelte';
  import { planner } from '../lib/planner/strategies.svelte';
  import { clearPlannerObjectsCache, evaluateCenterRoomLayout } from '../lib/planner/controller';
  import { t, type CommonKey } from '../lib/i18n/index.svelte';
  import { clearSelection } from './actions';
  import { proxify } from '../lib/api/http';
  import { badgeToDataUrl, normalizeBadge } from '../lib/game/badgeSvg';

  const PAGE_TITLE_KEYS: Record<string, CommonKey> = {
    overview: 'menu.overview',
    inventory: 'menu.inventory',
    power: 'menu.powerCreeps',
    market: 'menu.market',
    leaderboard: 'menu.leaderboard',
    messages: 'menu.messages',
    settings: 'menu.settings',
    profile: 'menu.profile',
  };

  let mobileBadgeUrl = $derived.by(() => {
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

<div class="game" class:menu-open={ui.menuOpen} class:mobile={ui.isMobile}>
  {#if !ui.isMobile}
    <Header />
  {:else if ui.page !== 'world'}
    <header class="mobile-page-bar">
      <button
        type="button"
        class="mpb-btn"
        onclick={() => (ui.menuOpen = !ui.menuOpen)}
        aria-label={t('header.menu')}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <path d="M3 6h18v2H3V6zm0 5h18v2H3v-2zm0 5h18v2H3v-2z" />
        </svg>
      </button>
      <button
        type="button"
        class="mpb-btn mpb-map-ico"
        onclick={() => (ui.page = 'world')}
        title={t('mobile.backToMap')}
        aria-label={t('mobile.backToMap')}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zm6.93 6h-2.95c-.32-1.25-.78-2.45-1.38-3.56 1.84.63 3.37 1.91 4.33 3.56zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2 0 .68.06 1.34.14 2H4.26zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56-1.84-.63-3.37-1.9-4.33-3.56zm2.95-8H5.08c.96-1.66 2.49-2.93 4.33-3.56C8.81 5.55 8.35 6.75 8.03 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2 0-.68.07-1.35.16-2h4.68c.09.65.16 1.32.16 2 0 .68-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95c-.96 1.65-2.49 2.93-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2 0-.68-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z" />
        </svg>
      </button>
      <div class="mpb-title">{t(PAGE_TITLE_KEYS[ui.page] ?? 'menu.world')}</div>
      <button
        type="button"
        class="mpb-avatar"
        onclick={() => ui.openProfile()}
        aria-label={t('header.viewProfile')}
      >
        {#if mobileBadgeUrl}
          <img src={mobileBadgeUrl} alt="" />
        {:else}
          <span>{(session.user?.username || '?')[0].toUpperCase()}</span>
        {/if}
      </button>
    </header>
  {/if}
  <div
    class="body"
    class:world-grid={!ui.isMobile && ui.page === 'world'}
    class:dock-bottom={!ui.isMobile && dock === 'bottom'}
    class:dock-left={!ui.isMobile && dock === 'left'}
    class:dock-right={!ui.isMobile && dock === 'right'}
    bind:this={bodyEl}
  >
    <div class="viewport">
      <WorldCanvas />
      {#if ui.page === 'world'}
        {#if ui.isMobile}
          <MobileHud />
        {:else}
          <WorldOverlay />
        {/if}
      {:else}
        <PageHost />
      {/if}
    </div>
    {#if !ui.isMobile && ui.page === 'world'}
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
    <div class="conn-banner" class:mobile-conn={ui.isMobile} class:auth-err={session.authExpired}>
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
  .game.mobile.menu-open .body {
    transform: none;
    filter: brightness(0.65);
  }
  .mobile-page-bar {
    flex: 0 0 auto;
    padding: calc(var(--sat) + 6px) calc(var(--sar) + 10px) 6px calc(var(--sal) + 10px);
    background: #191a1e;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    gap: 8px;
    z-index: 100;
  }
  .mpb-btn {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    border: none;
    background: rgba(255, 255, 255, 0.06);
    color: #dce2f5;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
  }
  .mpb-map-ico {
    border: 1px solid rgba(121, 134, 203, 0.42);
    background: rgba(63, 81, 181, 0.24);
    color: #c5d0ff;
  }
  .mpb-map-ico:active {
    background: rgba(63, 81, 181, 0.45);
  }
  .mpb-title {
    flex: 1;
    min-width: 0;
    text-align: center;
    font-size: 14px;
    font-weight: 600;
    color: #ecefff;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mpb-avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: #282c38;
    padding: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    color: #fff;
    font-weight: 700;
  }
  .mpb-avatar img {
    width: 100%;
    height: 100%;
    display: block;
  }
  .conn-banner.mobile-conn {
    top: calc(var(--sat) + 56px);
    max-width: calc(100vw - 20px);
    white-space: normal;
    flex-wrap: wrap;
    justify-content: center;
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
