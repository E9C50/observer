<script lang="ts">
  import { BODYPART_COLORS } from '../../lib/game/format';
  import { normalizeBody, type BodyPart } from './helpers';

  interface Props {
    body: unknown;
    showCount?: boolean;
    showSummary?: boolean;
    title?: string;
  }

  let { body, showCount = true, showSummary = false, title = 'Body' }: Props = $props();

  const PART_COST: Record<string, number> = {
    move: 50,
    work: 100,
    carry: 50,
    attack: 80,
    ranged_attack: 150,
    heal: 250,
    tough: 10,
    claim: 600,
  };
  const PART_SHORT: Record<string, string> = {
    tough: 'T',
    work: 'W',
    carry: 'C',
    attack: 'A',
    ranged_attack: 'R',
    heal: 'H',
    claim: 'CL',
    move: 'M',
  };
  const PART_ORDER = ['tough', 'work', 'carry', 'attack', 'ranged_attack', 'heal', 'claim', 'move'];

  let parts = $derived<BodyPart[]>(normalizeBody(body));

  let summary = $derived.by(() => {
    const counts = new Map<string, number>();
    let cost = 0;
    for (const p of parts) {
      counts.set(p.type, (counts.get(p.type) || 0) + 1);
      cost += PART_COST[p.type] || 0;
    }
    const items = PART_ORDER.filter((t) => counts.has(t)).map((t) => ({
      type: t,
      short: PART_SHORT[t] || t.toUpperCase(),
      count: counts.get(t)!,
      color: BODYPART_COLORS[t] || '#888',
    }));
    for (const [t, c] of counts) {
      if (!PART_ORDER.includes(t)) {
        items.push({ type: t, short: t.toUpperCase(), count: c, color: BODYPART_COLORS[t] || '#888' });
      }
    }
    return { items, cost };
  });

  function partTooltip(p: BodyPart): string {
    const boost = p.boost ? `\nboost: ${p.boost}` : '';
    const hits = typeof p.hits === 'number' ? p.hits : 100;
    return `type: ${p.type}\nhits: ${hits}/100${boost}`;
  }
</script>

{#if parts.length > 0}
  <div class="body">
    <div class="body-header">
      <span class="label">{title}</span>
      {#if showCount}
        <span class="pull-right">
          {parts.length} {parts.length === 1 ? 'part' : 'parts'}{#if showSummary && summary.cost > 0} · {summary.cost}e{/if}
        </span>
      {/if}
    </div>
    <div class="body-dots">
      {#each parts as part, idx (idx)}
        {@const hits = typeof part.hits === 'number' ? part.hits : 100}
        {@const bg = BODYPART_COLORS[part.type] || '#888'}
        <div
          class="bodypart"
          class:boost={!!part.boost}
          style="background-color:{bg}"
          title={partTooltip(part)}
        >
          {#if hits < 100}
            <div class="dead-overlay">
              <i style="bottom:{Math.max(0, Math.min(100, hits))}%"></i>
            </div>
          {/if}
        </div>
      {/each}
    </div>
    {#if showSummary && summary.items.length > 0}
      <div class="body-summary">
        {#each summary.items as it (it.type)}
          <span class="bs-chip" title="{it.type}: {it.count}">
            <i class="bs-dot" style="background:{it.color}"></i>{it.short}×{it.count}
          </span>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .body {
    margin: 6px -10px 8px -10px;
    background-color: #222;
    padding: 5px 10px 7px 10px;
  }
  .body-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 5px;
  }
  .body-header .label {
    margin-right: 0;
  }
  .pull-right {
    font-weight: normal;
    color: #aaa;
  }
  .body-dots {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .bodypart {
    position: relative;
    display: inline-block;
    width: 13px;
    height: 13px;
    border-radius: 100%;
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.6);
    overflow: hidden;
    flex-shrink: 0;
  }
  .bodypart.boost {
    width: 16px;
    height: 16px;
    border: 1.5px solid #fff;
    margin: -1.5px;
  }
  .dead-overlay {
    position: absolute;
    left: 1px;
    right: 1px;
    top: 1px;
    bottom: 1px;
    z-index: 2;
    overflow: hidden;
    border-radius: 100%;
  }
  .dead-overlay i {
    position: absolute;
    z-index: 1;
    top: 0;
    left: 0;
    right: 0;
    background-color: #000;
  }
  .body-summary {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 6px;
    margin-top: 6px;
    padding-top: 5px;
    border-top: 1px solid #2f2f2f;
    font-size: 10px;
    color: #bbb;
    font-variant-numeric: tabular-nums;
  }
  .bs-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .bs-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
  }
</style>
