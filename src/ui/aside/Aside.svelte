<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import RoomBlock from './RoomBlock.svelte';
  import CursorBlock from './CursorBlock.svelte';
  import ObjectView from './ObjectView.svelte';
  import ConstructBlock from './ConstructBlock.svelte';
  import DisplayOptionsModal from './DisplayOptionsModal.svelte';
</script>

<div class="aside-shell" class:closed={!ui.asideOpen}>
  <div class="aside-clip">
    <aside aria-label={t('aside.roomPanel')}>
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
</style>
