<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ui } from '../../lib/state/ui.svelte';

  let {
    title,
    subtitle = '',
    actions,
  }: {
    title: string;
    subtitle?: string;
    actions?: Snippet;
  } = $props();
</script>

<div class="page-bar">
  <div class="left">
    <h1 class="title">{title}</h1>
    {#if subtitle}
      <span class="subtitle">{subtitle}</span>
    {/if}
  </div>
  <div class="right">
    {#if actions}
      <div class="actions">
        {@render actions()}
      </div>
    {/if}
    <button class="back-btn" onclick={() => (ui.page = 'world')}>
      <span class="arrow">←</span>
      <span>Back to World</span>
    </button>
  </div>
</div>

<style>
  .page-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 24px;
    background: rgba(19, 20, 22, 0.88);
    border-bottom: 1px solid rgba(236, 239, 255, 0.08);
    backdrop-filter: blur(8px);
    z-index: 5;
  }
  .left {
    display: flex;
    align-items: baseline;
    gap: 12px;
    min-width: 0;
  }
  .title {
    margin: 0;
    font-size: 20px;
    font-weight: 500;
    letter-spacing: 0.2px;
    color: var(--ui-text);
    white-space: nowrap;
  }
  .subtitle {
    font-size: 12px;
    color: var(--ui-text-40);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .right {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-shrink: 0;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .back-btn {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 34px;
    padding: 0 14px;
    border-radius: 3px;
    border: 1px solid rgba(89, 115, 255, 0.45);
    background: rgba(63, 68, 202, 0.22);
    color: var(--ui-text);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.2s, border-color 0.2s, box-shadow 0.2s;
    white-space: nowrap;
  }
  .back-btn:hover {
    background: var(--ui-primary);
    border-color: var(--ui-accent);
    box-shadow: 0 0 20px rgba(89, 115, 255, 0.35);
  }
  .arrow {
    font-size: 15px;
    line-height: 1;
    color: var(--ui-accent);
    transition: color 0.2s, transform 0.2s;
  }
  .back-btn:hover .arrow {
    color: #fff;
    transform: translateX(-2px);
  }
</style>
