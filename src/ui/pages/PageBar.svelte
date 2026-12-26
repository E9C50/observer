<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  let {
    title,
    subtitle = '',
    maxWidth = '900px',
    actions,
    leading,
  }: {
    title: string;
    subtitle?: string;
    maxWidth?: string;
    actions?: Snippet;
    leading?: Snippet;
  } = $props();
</script>

<div class="jumbotron-shell" style="--jumbo-w:{maxWidth}">
  <div class="header-jumbotron">
    <button
      type="button"
      class="fab-back"
      title={t('pages.backToWorld')}
      aria-label={t('pages.backToWorld')}
      onclick={() => (ui.page = 'world')}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
      </svg>
    </button>

    <div class="jumbo-left">
      {#if leading}
        <div class="jumbo-leading">
          {@render leading()}
        </div>
      {/if}
      <div class="jumbo-titles">
        <h1>{title}</h1>
        {#if subtitle}
          <div class="subtitle">{subtitle}</div>
        {/if}
      </div>
    </div>

    {#if actions}
      <div class="jumbo-actions">
        {@render actions()}
      </div>
    {/if}
  </div>
</div>

<style>
  .jumbotron-shell {
    width: 100%;
    max-width: var(--jumbo-w);
    margin: 26px auto 0 auto;
    padding: 0 24px;
    flex-shrink: 0;
  }
  /* Official Screeps .header-jumbotron */
  .header-jumbotron {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    padding: 20px 28px 20px 32px;
    background: linear-gradient(to bottom, #333 0%, #2a2a2a 100%);
    box-shadow: 0 5px 8px rgba(0, 0, 0, 0.25);
    text-align: left;
  }
  /* Official .md-button.fab-back indigo floating circular button */
  .fab-back {
    position: absolute;
    left: -20px;
    top: 50%;
    transform: translateY(-50%);
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: none;
    background: #3f51b5;
    color: #fff;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
    transition: background 0.15s, transform 0.15s;
    padding: 0;
  }
  .fab-back:hover {
    background: #4e61cc;
    transform: translateY(-50%) scale(1.05);
  }
  .fab-back svg {
    width: 22px;
    height: 22px;
    fill: currentColor;
  }
  .jumbo-left {
    display: flex;
    align-items: center;
    gap: 16px;
    min-width: 0;
  }
  .jumbo-leading {
    flex-shrink: 0;
  }
  .jumbo-titles {
    min-width: 0;
  }
  h1 {
    margin: 0;
    color: #ffd180;
    font-family: Roboto, sans-serif;
    font-size: 28px;
    font-weight: 400;
    line-height: 1.2;
    letter-spacing: 0.2px;
  }
  .subtitle {
    margin-top: 4px;
    color: #999;
    font-size: 14px;
    font-weight: 300;
    line-height: 1.35;
  }
  .jumbo-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  :global(html.is-mobile) .jumbotron-shell {
    margin: 8px auto 0 auto;
    padding: 0 8px;
  }
  :global(html.is-mobile) .header-jumbotron {
    padding: 10px 12px;
    gap: 8px;
    border-radius: 8px;
  }
  :global(html.is-mobile) .fab-back {
    display: none;
  }
  :global(html.is-mobile) h1 {
    font-size: 18px;
  }
  :global(html.is-mobile) .subtitle {
    margin-top: 2px;
    font-size: 11.5px;
  }
  :global(html.is-mobile) .jumbo-actions {
    gap: 6px;
  }
</style>
