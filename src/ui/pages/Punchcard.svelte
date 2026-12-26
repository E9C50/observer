<script lang="ts">
  import { fmtNum } from '../../lib/game/format';

  export interface PunchPoint {
    value: number;
    endTime?: number;
  }

  interface Props {
    series: PunchPoint[];
    maxScale: number;
    color?: string;
    slots?: number;
    unitLabel?: string;
  }

  let { series, maxScale, color = '#ffe56d', slots = 8, unitLabel = '' }: Props = $props();

  // Official Screeps section.punchcard renders fixed 70px columns (8 for 1h/24h, 7 for 7d)
  let items = $derived.by(() => {
    const count = Math.max(1, slots);
    const padded: (PunchPoint | null)[] = new Array(count).fill(null);
    // Align series to the right (most recent slot = rightmost)
    const offset = Math.max(0, count - series.length);
    const startIdx = Math.max(0, series.length - count);
    for (let i = startIdx; i < series.length; i++) {
      const slot = offset + (i - startIdx);
      if (slot >= 0 && slot < count) padded[slot] = series[i];
    }
    const top = Math.max(1, maxScale);
    return padded.map((pt) => {
      const val = Math.max(0, Number(pt?.value) || 0);
      const ratio = Math.min(1, val / top);
      // Area-proportional diameter up to 44px inside 70x70 official cell
      const r = val <= 0 ? 0 : Math.max(3, Math.sqrt(ratio) * 22);
      return { value: val, endTime: pt?.endTime, r };
    });
  });
</script>

<section class="punchcard">
  {#each items as item, idx (idx)}
    <div
      class="punch-item"
      title={item.value > 0
        ? `${fmtNum(item.value)}${unitLabel ? ' ' + unitLabel : ''}${item.endTime ? ` (tick ${fmtNum(item.endTime)})` : ''}`
        : `0${unitLabel ? ' ' + unitLabel : ''}`}
    >
      <div class="punch-line"></div>
      {#if item.r > 0}
        <svg class="punch-circle" width="54" height="54" viewBox="0 0 54 54" aria-hidden="true">
          <circle cx="27" cy="27" r={item.r} fill={color} />
        </svg>
      {:else}
        <span class="punch-zero"></span>
      {/if}
    </div>
  {/each}
</section>

<style>
  /* Exact official section.punchcard */
  .punchcard {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    white-space: nowrap;
  }
  .punch-item {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 70px;
    height: 70px;
    position: relative;
    overflow: hidden;
  }
  .punch-line {
    position: absolute;
    top: 0;
    left: 35px;
    width: 1px;
    height: 10px;
    background-color: #333;
  }
  .punch-circle {
    display: block;
    overflow: visible;
  }
  .punch-zero {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: #333;
  }
  :global(html.is-mobile) .punch-item {
    width: 40px;
    height: 44px;
  }
  :global(html.is-mobile) .punch-line {
    left: 20px;
    height: 7px;
  }
  :global(html.is-mobile) .punch-circle {
    width: 32px;
    height: 32px;
  }
</style>
