<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { fmtNum, fmtRound } from '../../lib/game/format';
  import type { StoreInfo } from './helpers';
  import ResourceBadge from './ResourceBadge.svelte';

  interface Props {
    store: StoreInfo;
    title?: string;
    showEmpty?: boolean;
    columns?: 1 | 2;
  }

  let { store, title, showEmpty = false, columns = 1 }: Props = $props();

  let displayTitle = $derived(title === undefined ? t('aside.store') : title);
  let hasPerResourceCap = $derived(store.entries.some((e) => e.capacity !== undefined && e.capacity > 0));
  let showTotalSummary = $derived(store.totalCapacity !== null && store.totalCapacity > 0 && !hasPerResourceCap);

  function resourceLabel(res: string): string {
    if (res === 'energy') return t('aside.energy');
    if (res === 'power') return t('aside.power');
    if (res === 'G') return t('aside.ghodium');
    return res;
  }
</script>

{#if store.hasData || showEmpty}
  {#if hasPerResourceCap && store.entries.length <= 2}
    {#each store.entries as entry (entry.resource)}
      <div class="prop-line">
        <span class="label">{resourceLabel(entry.resource)}:</span>
        <span class="value" title="{fmtNum(entry.amount)}{entry.capacity ? ` / ${fmtNum(entry.capacity)}` : ''}">
          {fmtRound(entry.amount)}{#if entry.capacity !== undefined && entry.capacity > 0} / {fmtRound(entry.capacity)}{/if}
        </span>
      </div>
    {/each}
  {:else}
    <div class="body">
      <div class="body-header">
        <span class="label">{displayTitle}</span>
        {#if showTotalSummary && store.totalCapacity !== null}
          <span class="pull-right" title="{fmtNum(store.used)} / {fmtNum(store.totalCapacity)}">
            {fmtRound(store.used)} / {fmtRound(store.totalCapacity)}
          </span>
        {:else if store.entries.length > 0 && !hasPerResourceCap}
          <span class="pull-right" title={fmtNum(store.used)}>{fmtRound(store.used)}</span>
        {/if}
      </div>
      {#if store.entries.length === 0}
        <div class="empty">{t('aside.empty')}</div>
      {:else if columns === 2}
        <div class="carry-grid-2">
          {#each store.entries as entry (entry.resource)}
            <div class="cg-item" title="{fmtNum(entry.amount)}{entry.capacity ? ` / ${fmtNum(entry.capacity)}` : ''}">
              <span class="cg-amt">
                {#if entry.capacity !== undefined && entry.capacity > 0}
                  {fmtNum(entry.amount)}/{fmtNum(entry.capacity)}
                {:else}
                  {fmtNum(entry.amount)}
                {/if}
                &nbsp;&times;
              </span>
              <ResourceBadge resource={entry.resource} />
            </div>
          {/each}
        </div>
      {:else}
        <table class="carry-resource">
          <tbody>
            {#each store.entries as entry (entry.resource)}
              <tr>
                <td class="amt" title="{fmtNum(entry.amount)}{entry.capacity ? ` / ${fmtNum(entry.capacity)}` : ''}">
                  {#if entry.capacity !== undefined && entry.capacity > 0}
                    {fmtNum(entry.amount)} / {fmtNum(entry.capacity)}
                  {:else}
                    {fmtNum(entry.amount)}
                  {/if}
                  &nbsp;&times;&nbsp;
                </td>
                <td class="res">
                  <ResourceBadge resource={entry.resource} />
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
    padding: 2px 0;
    vertical-align: middle;
  }
  .carry-resource td.amt {
    text-align: right;
    color: #aaa;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .carry-resource td.res {
    padding-left: 1px;
    white-space: nowrap;
  }
  .carry-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 3px 10px;
    font-size: 11.5px;
  }
  .cg-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 2px 4px;
    border-radius: 3px;
    min-width: 0;
  }
  .cg-amt {
    color: #bbb;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
