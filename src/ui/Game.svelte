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
  import { clearSelection } from './actions';

  let bodyEl = $state<HTMLDivElement | null>(null);
  let dock = $derived(session.settings.panelDock);
  let lastWelcomeSeq = 0;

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
    if (ui.welcomeOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        ui.welcomeOpen = false;
      }
      return;
    }
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.closest('.cm-editor'))) return;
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
  <Toast />
  {#if session.socketState === 'closed' || session.socketState === 'connecting'}
    <div class="conn-banner">Connection lost — reconnecting…</div>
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
    background: #6b2f2f;
    color: #ffa8a8;
    padding: 6px 14px;
    border-radius: 2px;
    z-index: 2000;
    font-size: 12px;
  }
</style>
