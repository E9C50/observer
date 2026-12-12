<script lang="ts">
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { roomToXY, xyToRoom } from '../../lib/game/rooms';
  import AsideBlock from './AsideBlock.svelte';

  let centerRoom = $derived(ui.selectedRoom || ui.cameraRoom || '');

  let neighbors = $derived.by(() => {
    if (!centerRoom) return [];
    const [cx, cy] = roomToXY(centerRoom);
    const out: { name: string; isCenter: boolean; status: string }[] = [];
    const statusMap = new Map(ui.detailRooms.map((r) => [r.name, r.status]));
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const name = xyToRoom(cx + dx, cy + dy);
        out.push({ name, isCenter: dx === 0 && dy === 0, status: statusMap.get(name) || '' });
      }
    }
    return out;
  });

  function jump(name: string) {
    ui.world?.goToRoom(name, { roomPx: Math.min(ui.world.camera.width, ui.world.camera.height) * 0.9 });
  }
</script>

<AsideBlock
  id="worldMap"
  title="World Map"
  badge="{ui.detailRooms.length}/{session.settings.maxDetailRooms}"
  defaultOpen={false}
>
  <div class="minimap-grid">
    {#each neighbors as n (n.name)}
      <button
        type="button"
        class="mm-cell {n.status}"
        class:center={n.isCenter}
        title="{n.name}{n.status ? ` (${n.status})` : ''}"
        onclick={() => jump(n.name)}
      >
        <span>{n.name}</span>
      </button>
    {/each}
  </div>
</AsideBlock>

<style>
  .minimap-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    width: 156px;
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
    transition: background 0.12s, color 0.12s;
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
</style>
