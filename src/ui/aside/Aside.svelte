<script lang="ts">
  import { ui } from '../../lib/state/ui.svelte';
  import RoomBlock from './RoomBlock.svelte';
  import CursorBlock from './CursorBlock.svelte';
  import ObjectView from './ObjectView.svelte';
  import ConstructBlock from './ConstructBlock.svelte';
  import DisplayOptionsModal from './DisplayOptionsModal.svelte';
</script>

<div class="aside-shell" class:closed={!ui.asideOpen}>
  <!-- Official .right-bottom-controls (floats on map bottom-right corner in all dock modes) -->
  <div class="right-bottom-controls">
    <button
      type="button"
      class="collapse-btn"
      class:collapsed={!ui.asideOpen}
      title={ui.asideOpen ? 'Hide side panel' : 'Show side panel'}
      aria-label={ui.asideOpen ? 'Hide side panel' : 'Show side panel'}
      aria-expanded={ui.asideOpen}
      onclick={() => (ui.asideOpen = !ui.asideOpen)}
    >
      <img src="/icons/log-in.svg" alt="" class:flipped={!ui.asideOpen} />
    </button>
  </div>

  <div class="aside-clip">
    <aside aria-label="Room panel">
      <RoomBlock />
      <CursorBlock />
      <ObjectView />
      {#if ui.mode === 'construct'}
        <ConstructBlock />
      {/if}
    </aside>
  </div>
</div>

{#if ui.displayOptionsOpen}
  <DisplayOptionsModal />
{/if}

<style>
  .aside-shell {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    height: 100%;
    z-index: 30;
  }
  .aside-clip {
    width: var(--aside-w);
    height: 100%;
    overflow: hidden;
    background: #2d2d2d;
    box-shadow: -1px 0 3px rgba(0, 0, 0, 0.3);
    transition: width 0.25s ease, box-shadow 0.25s ease;
  }
  .aside-shell.closed .aside-clip {
    width: 0;
    box-shadow: none;
  }
  aside {
    width: var(--aside-w);
    height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
    background: #2d2d2d;
    color: #888;
    padding: 1px;
  }

  /* Official .right-bottom-controls */
  .right-bottom-controls {
    position: absolute;
    left: -36px;
    bottom: 8px;
    z-index: 21;
  }
  .collapse-btn {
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
  .collapse-btn img {
    width: 18px;
    height: 18px;
    opacity: 0.25;
    display: block;
    transition: opacity 0.15s, transform 0.25s;
  }
  .collapse-btn:hover img {
    opacity: 0.75;
  }
  .collapse-btn.collapsed {
    background: #3f51b5;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.35);
  }
  .collapse-btn.collapsed img {
    opacity: 1;
  }
  .collapse-btn img.flipped {
    transform: rotate(180deg);
  }
</style>
