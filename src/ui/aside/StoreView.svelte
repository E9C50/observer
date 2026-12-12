<script lang="ts">
  import { fmtNum, resourceColor, resourceTier } from '../../lib/game/format';
  import type { StoreInfo } from './helpers';

  interface Props {
    store: StoreInfo;
    title?: string;
    showEmpty?: boolean;
  }

  let { store, title = 'Store', showEmpty = false }: Props = $props();

  let hasPerResourceCap = $derived(store.entries.some((e) => e.capacity !== undefined && e.capacity > 0));
  let showTotalSummary = $derived(store.totalCapacity !== null && store.totalCapacity > 0 && !hasPerResourceCap);
</script>

{#if store.hasData || showEmpty}
  {#if hasPerResourceCap && store.entries.length <= 2}
    {#each store.entries as entry (entry.resource)}
      <div class="prop-line">
        <span class="label">{entry.resource === 'energy' ? 'Energy' : entry.resource === 'power' ? 'Power' : entry.resource === 'G' ? 'Ghodium' : entry.resource}:</span>
        <span class="value">
          {fmtNum(entry.amount)}{#if entry.capacity !== undefined && entry.capacity > 0} / {fmtNum(entry.capacity)}{/if}
        </span>
      </div>
    {/each}
  {:else}
    <div class="body">
      <div class="body-header">
        <span class="label">{title}</span>
        {#if showTotalSummary && store.totalCapacity !== null}
          <span class="pull-right">{fmtNum(store.used)} / {fmtNum(store.totalCapacity)}</span>
        {:else if store.entries.length > 0 && !hasPerResourceCap}
          <span class="pull-right">{fmtNum(store.used)}</span>
        {/if}
      </div>
      {#if store.entries.length === 0}
        <div class="empty">Empty</div>
      {:else}
        <table class="carry-resource">
          <tbody>
            {#each store.entries as entry (entry.resource)}
              {@const color = resourceColor(entry.resource)}
              {@const tier = resourceTier(entry.resource)}
              <tr>
                <td class="amt">
                  {#if entry.capacity !== undefined && entry.capacity > 0}
                    {fmtNum(entry.amount)} / {fmtNum(entry.capacity)}
                  {:else}
                    {fmtNum(entry.amount)}
                  {/if}
                  &nbsp;&times;&nbsp;
                </td>
                <td class="res">
                  <span class="res-dot" style="background:{color}"></span>
                  <span class="res-name">{entry.resource}</span>
                  {#if tier}
                    <span class="res-tier tier-{tier.toLowerCase()}">{tier}</span>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .prop-line {
    line-height: 1.55;
  }
  .body {
    margin: 6px -10px 8px -10px;
    background-color: #222;
    padding: 5px 10px 6px 10px;
  }
  .body-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 4px;
  }
  .body-header .label {
    margin-right: 0;
  }
  .pull-right {
    font-weight: normal;
    color: #aaa;
    font-variant-numeric: tabular-nums;
  }
  .empty {
    color: #aaa;
    font-size: 12px;
  }
  .carry-resource {
    border-collapse: collapse;
    font-size: 12px;
  }
  .carry-resource td {
    padding: 1px 0;
    vertical-align: middle;
  }
  .carry-resource td.amt {
    text-align: right;
    color: #aaa;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .carry-resource td.res {
    display: flex;
    align-items: center;
    gap: 5px;
    color: #ccc;
    white-space: nowrap;
  }
  .res-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
    box-shadow: 0 0 2px rgba(0, 0, 0, 0.7);
  }
  .res-name {
    font-size: 11px;
    color: #bbb;
  }
  .res-tier {
    font-size: 9px;
    font-weight: 700;
    line-height: 1;
    padding: 1px 3px;
    border-radius: 2px;
    letter-spacing: 0.2px;
  }
  .res-tier.tier-t3 {
    background: rgba(255, 123, 123, 0.2);
    color: #ff9e9e;
  }
  .res-tier.tier-t2 {
    background: rgba(121, 134, 203, 0.22);
    color: #9fa8da;
  }
  .res-tier.tier-t1 {
    background: rgba(255, 255, 255, 0.08);
    color: #999;
  }
</style>
