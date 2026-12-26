<script lang="ts">
  import { t, type AsideKey } from '../../lib/i18n/index.svelte';
  import { terrainRepo } from '../../lib/game/terrain';
  import { moveCreep } from '../actions';

  interface Props {
    id: string;
    name?: string;
    room: string;
    x: number;
    y: number;
    gameTime: number;
    fatigue?: number;
  }

  let { id, name = '', room, x, y, gameTime, fatigue = 0 }: Props = $props();

  interface DirCell {
    dir: number; // 0 = center cell
    dx: number;
    dy: number;
    angle: number;
    labelKey?: AsideKey;
  }

  const GRID: DirCell[] = [
    { dir: 8, dx: -1, dy: -1, angle: -45, labelKey: 'aside.movePad.dir.8' },
    { dir: 1, dx: 0, dy: -1, angle: 0, labelKey: 'aside.movePad.dir.1' },
    { dir: 2, dx: 1, dy: -1, angle: 45, labelKey: 'aside.movePad.dir.2' },
    { dir: 7, dx: -1, dy: 0, angle: -90, labelKey: 'aside.movePad.dir.7' },
    { dir: 0, dx: 0, dy: 0, angle: 0 },
    { dir: 3, dx: 1, dy: 0, angle: 90, labelKey: 'aside.movePad.dir.3' },
    { dir: 6, dx: -1, dy: 1, angle: -135, labelKey: 'aside.movePad.dir.6' },
    { dir: 5, dx: 0, dy: 1, angle: 180, labelKey: 'aside.movePad.dir.5' },
    { dir: 4, dx: 1, dy: 1, angle: 135, labelKey: 'aside.movePad.dir.4' },
  ];

  let queuedDir = $state<number | null>(null);
  let queuedTick = $state<number>(0);
  let sending = $state(false);

  // Clear queued visual badge as soon as the next tick arrives or target creep changes
  $effect(() => {
    void id;
    if (queuedDir !== null && gameTime > queuedTick) {
      queuedDir = null;
    }
  });

  function isWallTile(dx: number, dy: number): boolean {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || nx > 49 || ny < 0 || ny > 49) return false;
    const terrain = terrainRepo.get(room);
    if (!terrain || terrain.length < 2500) return false;
    const code = terrain.charCodeAt(ny * 50 + nx) - 48;
    return (code & 1) === 1;
  }

  async function onMove(cell: DirCell) {
    if (cell.dir === 0 || sending) return;
    sending = true;
    queuedDir = cell.dir;
    queuedTick = gameTime;
    try {
      await moveCreep(id, cell.dir, name);
    } finally {
      sending = false;
    }
  }
</script>

<div class="move-pad-block">
  <div class="mp-head">
    <span class="label">{t('aside.movePad.title')}</span>
    {#if queuedDir !== null}
      {@const qCell = GRID.find((c) => c.dir === queuedDir)}
      <span class="mp-queued">
        {t('aside.movePad.queued', { arrow: '' }).trim()}
        {#if qCell}
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" style="transform:rotate({qCell.angle}deg);vertical-align:-1.5px;margin-left:2px">
            <path d="M12 19V5m0 0l-5.5 5.5M12 5l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        {/if}
      </span>
    {:else if fatigue > 0}
      <span class="mp-warn">{t('aside.movePad.fatigue', { fatigue })}</span>
    {:else}
      <span class="mp-hint">{t('aside.movePad.nextTick')}</span>
    {/if}
  </div>

  <div class="dpad" role="group" aria-label={t('aside.movePad.ariaLabel')}>
    {#each GRID as cell (cell.dir)}
      {#if cell.dir === 0}
        <div class="dpad-center" title={t('aside.movePad.currentPos', { x, y })}>
          {x},{y}
        </div>
      {:else}
        {@const wall = isWallTile(cell.dx, cell.dy)}
        {@const nx = x + cell.dx}
        {@const ny = y + cell.dy}
        {@const dirName = cell.labelKey ? t(cell.labelKey) : String(cell.dir)}
        <button
          type="button"
          class="dpad-btn"
          class:queued={queuedDir === cell.dir}
          class:wall
          disabled={sending}
          title={wall
            ? t('aside.movePad.moveWallTip', { dirName, dir: cell.dir, x: nx, y: ny })
            : t('aside.movePad.moveTip', { dirName, dir: cell.dir, x: nx, y: ny })}
          onclick={() => onMove(cell)}
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" style="transform:rotate({cell.angle}deg)">
            <path d="M12 19V5m0 0l-5.5 5.5M12 5l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
      {/if}
    {/each}
  </div>
</div>

<style>
  .move-pad-block {
    margin: 6px -10px 8px -10px;
    background-color: #222;
    padding: 6px 10px 8px 10px;
  }
  .mp-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 6px;
  }
  .mp-head .label {
    margin-right: 0;
  }
  .mp-hint {
    font-size: 10px;
    color: #666;
  }
  .mp-queued {
    font-size: 10px;
    font-weight: 600;
    color: #a7ffeb;
  }
  .mp-warn {
    font-size: 10px;
    color: #ffd180;
  }
  .dpad {
    display: grid;
    grid-template-columns: repeat(3, 36px);
    grid-template-rows: repeat(3, 30px);
    gap: 4px;
    justify-content: center;
  }
  .dpad-btn {
    border: 1px solid #3c3c3c;
    border-radius: 3px;
    background: #2f3238;
    color: #ddd;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    transition: background 0.12s, border-color 0.12s, color 0.12s, transform 0.08s;
  }
  .dpad-btn:hover:not(:disabled) {
    background: #3f51b5;
    border-color: #6576d6;
    color: #fff;
  }
  .dpad-btn:active:not(:disabled) {
    transform: scale(0.93);
  }
  .dpad-btn.wall {
    background: #222;
    border-color: #2c2c2c;
    color: #555;
  }
  .dpad-btn.wall:hover:not(:disabled) {
    background: #333;
    border-color: #555;
    color: #aaa;
  }
  .dpad-btn.queued {
    background: #3f51b5;
    border-color: #7986cb;
    color: #fff;
    box-shadow: 0 0 6px rgba(121, 134, 203, 0.55);
  }
  .dpad-btn:disabled {
    opacity: 0.55;
    cursor: wait;
  }
  .dpad-center {
    display: flex;
    align-items: center;
    justify-content: center;
    background: #1a1a1a;
    border: 1px solid #2c2c2c;
    border-radius: 3px;
    font-family: var(--font-mono);
    font-size: 9.5px;
    color: #777;
    user-select: none;
  }
</style>
