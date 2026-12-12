<script lang="ts">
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
  import { clearSelection } from './actions';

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
  <div class="body">
    <div class="center">
      <div class="viewport">
        <WorldCanvas />
        {#if ui.page === 'world'}
          <WorldOverlay />
        {:else}
          <PageHost />
        {/if}
      </div>
      {#if ui.page === 'world'}
        <BottomPanel />
      {/if}
    </div>
    {#if ui.page === 'world'}
      <Aside />
    {/if}
  </div>
  <SideMenu />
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
    display: flex;
    min-height: 0;
    position: relative;
    transition: transform 0.3s, filter 0.3s;
  }
  .game.menu-open .body {
    filter: grayscale(0.75) blur(3px);
    transform: translateX(44px);
  }
  .center {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .viewport {
    flex: 1;
    position: relative;
    min-height: 0;
    overflow: hidden;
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
