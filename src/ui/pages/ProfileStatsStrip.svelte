<script lang="ts">
  import { fmtNum, fmtRound } from '../../lib/game/format';
  import { t, type PagesKey } from '../../lib/i18n/index.svelte';

  interface Props {
    stats: Record<string, number> | null | undefined;
    normalize?: boolean;
    approxTicks?: number;
    dim?: boolean;
  }

  let { stats, normalize = false, approxTicks = 28800, dim = false }: Props = $props();

  // Exact official components/common/profile-stats/profile-stats.html order & app.css colors
  const ITEMS: { key: string; labelKey: PagesKey; color: string }[] = [
    { key: 'energyControl', labelKey: 'pages.stats.energyControl', color: '#A7FFEB' },
    { key: 'energyHarvested', labelKey: 'pages.stats.energyHarvested', color: '#ffe56d' },
    { key: 'energyConstruction', labelKey: 'pages.stats.energyConstruction', color: '#eee' },
    { key: 'energyCreeps', labelKey: 'pages.stats.energyCreeps', color: '#eee' },
    { key: 'creepsProduced', labelKey: 'pages.stats.creepsProduced', color: '#65fd62' },
    { key: 'creepsLost', labelKey: 'pages.stats.creepsLost', color: '#f96e76' },
    { key: 'powerProcessed', labelKey: 'pages.stats.powerProcessed', color: '#E04040' },
  ];
</script>

<div class="profile-stats" class:dim>
  {#each ITEMS as item (item.key)}
    {@const val = Number(stats?.[item.key]) || 0}
    {@const perTick = approxTicks > 0 ? val / approxTicks : 0}
    <div class="stat-col">
      <div class="stat-box" style="color:{item.color}">
        <div class="profile-stat-title">{t(item.labelKey)}</div>
        <div class="profile-stat-value" title={fmtNum(val)}>
          {#if normalize}
            {perTick >= 10 ? fmtRound(perTick) : perTick.toFixed(2)}
          {:else}
            {fmtRound(val)}
          {/if}
        </div>
        {#if normalize}
          <div class="profile-stat-per-tick">{t('pages.stats.perTick')}</div>
        {/if}
      </div>
    </div>
  {/each}
</div>

<style>
  /* Exact official app.css .profile-stats */
  .profile-stats {
    clear: both;
    display: flex;
    margin: 0 -10px;
    transition: opacity 0.15s;
  }
  .profile-stats.dim {
    opacity: 0.55;
  }
  .stat-col {
    width: 14.285714%;
    padding: 0;
    flex-shrink: 0;
  }
  @media (max-width: 780px) {
    .profile-stats {
      flex-wrap: wrap;
    }
    .stat-col {
      width: 25%;
    }
  }
  .stat-box {
    padding: 15px 6px 10px 6px;
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.2);
    margin: 20px 6px;
    text-align: center;
  }
  .profile-stat-title {
    font-size: 11px;
    text-align: center;
    text-transform: uppercase;
    color: #999;
    line-height: 1.3;
    white-space: pre-line;
    min-height: 2.6em;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .profile-stat-value {
    margin-top: 6px;
    text-align: center;
    font-size: 28px;
    font-weight: 300;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .profile-stat-per-tick {
    border-top: 1px solid currentColor;
    text-align: center;
    margin: 4px 17px 0;
    padding-top: 2px;
    opacity: 0.5;
    font-size: 12px;
  }

  :global(html.is-mobile) .profile-stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
    margin: 0 0 8px 0;
  }
  :global(html.is-mobile) .stat-col {
    width: auto;
  }
  :global(html.is-mobile) .stat-box {
    margin: 0;
    padding: 6px 4px 5px;
    border-radius: 6px;
    background: #23252d;
    border: 1px solid rgba(255, 255, 255, 0.05);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
  }
  :global(html.is-mobile) .profile-stat-title {
    font-size: 9.5px;
    line-height: 1.15;
    min-height: 2.3em;
  }
  :global(html.is-mobile) .profile-stat-value {
    margin-top: 2px;
    font-size: 15px;
    font-weight: 500;
    line-height: 1.2;
  }
  :global(html.is-mobile) .profile-stat-per-tick {
    margin: 2px 6px 0;
    padding-top: 1px;
    font-size: 9px;
  }
</style>
