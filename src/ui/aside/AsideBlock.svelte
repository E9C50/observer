<script lang="ts">
  import type { Snippet } from 'svelte';
  import { slide } from 'svelte/transition';
  import { asideBlocks } from './blocks.svelte';

  interface Props {
    id: string;
    title: string;
    defaultOpen?: boolean;
    persist?: boolean;
    badge?: string | number;
    highlight?: boolean;
    children: Snippet;
  }

  let { id, title, defaultOpen = true, persist = true, badge, highlight = false, children }: Props = $props();

  let localOpen = $state<boolean | null>(null);
  let open = $derived(persist ? asideBlocks.isOpen(id, defaultOpen) : (localOpen ?? defaultOpen));

  function handleToggle() {
    if (persist) {
      asideBlocks.toggle(id, defaultOpen);
    } else {
      localOpen = !open;
    }
  }
</script>

<section class="aside-block" class:active={open} class:highlighted={highlight}>
  <button
    type="button"
    class="aside-block-header"
    class:highlight
    aria-expanded={open}
    onclick={handleToggle}
  >
    <span class="title">{title}</span>
    <span class="right">
      {#if badge !== undefined && badge !== ''}
        <span class="badge">{badge}</span>
      {/if}
      <span class="caret" aria-hidden="true">{open ? '▴' : '▾'}</span>
    </span>
  </button>
  {#if open}
    <div class="aside-block-content" transition:slide={{ duration: 150 }}>
      {@render children()}
    </div>
  {/if}
</section>

<style>
  .aside-block {
    display: flex;
    flex-direction: column;
  }
  .aside-block-header {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 8px 10px;
    border: none;
    border-radius: 0;
    border-top: 1px solid #4a4a4a;
    border-bottom: 1px solid #222;
    background-color: #3d3d3d;
    color: #aaa;
    font-size: 10px;
    font-weight: bold;
    text-transform: uppercase;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s, box-shadow 0.2s;
  }
  .aside-block-header:hover {
    background-color: #4f4f4f;
  }
  .aside-block.active > .aside-block-header {
    box-shadow: 0 3px 5px rgba(0, 0, 0, 0.2);
    position: relative;
    z-index: 1;
  }
  .aside-block-header.highlight {
    background-color: #3f51b5;
    border-top-color: #5364c4;
    border-bottom-color: #2c387e;
    color: #fff;
  }
  .aside-block-header.highlight:hover {
    background-color: #4d5ec1;
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .right {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .badge {
    font-size: 9px;
    font-weight: 600;
    color: #bbb;
    background: rgba(0, 0, 0, 0.25);
    padding: 1px 4px;
    border-radius: 2px;
    text-transform: none;
  }
  .aside-block-header.highlight .badge {
    color: #fff;
  }
  .caret {
    font-size: 13px;
    line-height: 1;
    opacity: 0.85;
  }
  .aside-block-content {
    padding: 10px;
    font-size: 12px;
    line-height: 1.5;
    color: #aaa;
  }
</style>
