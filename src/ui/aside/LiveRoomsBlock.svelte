<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { roomToXY, xyToRoom } from '../../lib/game/rooms';
  import AsideBlock from './AsideBlock.svelte';

  let centerRoom = $derived(ui.selectedRoom || ui.cameraRoom || '');
  let gridHalf = $derived(session.settings.maxDetailRooms > 9 ? 2 : 1);
  let gridCols = $derived(gridHalf * 2 + 1);

  let liveCount = $derived(ui.detailRooms.filter((r) => r.status === 'live').length);
  let throttledCount = $derived(ui.detailRooms.filter((r) => r.status === 'throttled').length);

  let neighbors = $derived.by(() => {
    if (!centerRoom) return [];
    const [cx, cy] = roomToXY(centerRoom);
    const out: { name: string; isCenter: boolean; status: string }[] = [];
    const statusMap = new Map(ui.detailRooms.map((r) => [r.name, r.status]));
    for (let dy = -gridHalf; dy <= gridHalf; dy++) {
      for (let dx = -gridHalf; dx <= gridHalf; dx++) {
        const name = xyToRoom(cx + dx, cy + dy);
        out.push({ name, isCenter: dx === 0 && dy === 0, status: statusMap.get(name) || '' });
      }
    }
    return out;
  });

  function jump(name: string) {
    ui.world?.goToRoom(name, { roomPx: Math.min(ui.world.camera.width, ui.world.camera.height) * 0.9 });
  }

  function statusLabel(status: string): string {
    if (status === 'live') return t('aside.liveRooms.status.live');
    if (status === 'loading') return t('aside.liveRooms.status.loading');
    if (status === 'throttled') return t('aside.liveRooms.status.throttled');
    if (status === 'empty') return t('aside.liveRooms.status.empty');
    if (status === 'error') return t('aside.liveRooms.status.error');
    return status;
  }
</script>

<AsideBlock
  id="worldMap"
  title={t('aside.liveRooms.title')}
  badge="{liveCount}/{session.settings.maxDetailRooms}"
  defaultOpen={false}
>
  <div class="minimap-grid" class:grid-5={gridCols === 5} style="grid-template-columns: repeat({gridCols}, 1fr)">
    {#each neighbors as n (n.name)}
      <button
        type="button"
        class="mm-cell {n.status}"
        class:center={n.isCenter}
        title="{n.name}{n.status ? ` (${statusLabel(n.status)})` : ''}"
        onclick={() => jump(n.name)}
      >
        <span>{n.name}</span>
      </button>
    {/each}
  </div>
  {#if throttledCount > 0}
    <div class="throttle-note" title={t('aside.liveRooms.throttledTip')}>
      {t('aside.liveRooms.throttledCount', { count: throttledCount })}
    </div>
  {/if}
</AsideBlock>

<style>
  .minimap-grid {
    display: grid;
    gap: 2px;
    width: 178px;
    margin: 0 auto;
    background: #1a1a1a;
    padding: 2px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  }
  .mm-cell {
    height: 46px;
    border: 1px solid #333;
    background: #252525;
    color: #888;
    font-size: 10px;
    font-weight: 500;
    cursor: pointer;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    transition: background 0.12s, color 0.12s;
  }
  .grid-5 .mm-cell {
    height: 28px;
    font-size: 8px;
    letter-spacing: -0.3px;
  }
  .mm-cell:hover {
    background: #363636;
    color: #eee;
  }
  .mm-cell.live {
    background: #1e3b30;
    border-color: #2e5f44;
    color: #a4ffa4;
  }
  .mm-cell.throttled {
    background: #3c311b;
    border-color: #6b5424;
    color: #ffd180;
  }
  .mm-cell.center {
    border-color: #5973ff;
    color: #fff;
    font-weight: 700;
  }
  .throttle-note {
    margin-top: 6px;
    font-size: 10px;
    color: #ffd180;
    text-align: center;
  }
</style>
