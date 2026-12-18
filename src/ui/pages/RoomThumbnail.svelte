<script module lang="ts">
  // Shared cross-shard terrain cache across thumbnail instances
  const crossShardCache = new Map<string, string | null>();
  export function clearRoomThumbnailCache() {
    crossShardCache.clear();
  }
</script>

<script lang="ts">
  import { session } from '../../lib/state/session.svelte';
  import { terrainRepo } from '../../lib/game/terrain';

  interface Props {
    room: string;
    shard?: string | null;
    size?: number;
  }

  let { room, shard = null, size = 150 }: Props = $props();

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let loaded = $state(false);

  // Official @screeps/map terrain palette
  const T_PLAIN = [0x2b, 0x2b, 0x2b];
  const T_BORDER = [0x34, 0x34, 0x34];
  const T_SWAMP = [0x23, 0x25, 0x13];
  const T_WALL = [0x09, 0x09, 0x09];

  function paint(canvas: HTMLCanvasElement, terrain: string | null) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(50, 50);
    const data = img.data;
    if (!terrain || terrain.length < 2500) {
      for (let i = 0; i < 2500; i++) {
        const o = i * 4;
        data[o] = 0x1a;
        data[o + 1] = 0x1a;
        data[o + 2] = 0x1a;
        data[o + 3] = 255;
      }
    } else {
      for (let y = 0; y < 50; y++) {
        const edgeY = y === 0 || y === 49;
        for (let x = 0; x < 50; x++) {
          const idx = y * 50 + x;
          const code = terrain.charCodeAt(idx) - 48;
          let c = T_PLAIN;
          if (code & 1) c = T_WALL;
          else if (code & 2) c = T_SWAMP;
          else if (edgeY || x === 0 || x === 49) c = T_BORDER;
          const o = idx * 4;
          data[o] = c[0];
          data[o + 1] = c[1];
          data[o + 2] = c[2];
          data[o + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    loaded = true;
  }

  $effect(() => {
    const r = room;
    const sh = shard;
    const cv = canvasEl;
    if (!r || !cv) return;
    let cancelled = false;
    loaded = false;

    const isOtherShard = Boolean(sh && session.shard && sh !== session.shard);
    if (!isOtherShard) {
      const cached = terrainRepo.get(r);
      if (cached !== undefined) {
        paint(cv, cached);
        return;
      }
      terrainRepo
        .load(r)
        .then((t) => {
          if (!cancelled && canvasEl) paint(canvasEl, t);
        })
        .catch(() => {
          if (!cancelled && canvasEl) paint(canvasEl, null);
        });
    } else {
      const key = `${session.server?.url || ''}:${sh}:${r}`;
      if (crossShardCache.has(key)) {
        paint(cv, crossShardCache.get(key) ?? null);
        return;
      }
      session.api
        ?.roomTerrain(r, sh!)
        .then((res) => {
          const t = res?.terrain?.[0]?.terrain ?? null;
          crossShardCache.set(key, t);
          if (!cancelled && canvasEl) paint(canvasEl, t);
        })
        .catch(() => {
          crossShardCache.set(key, null);
          if (!cancelled && canvasEl) paint(canvasEl, null);
        });
    }
    return () => {
      cancelled = true;
    };
  });
</script>

<canvas
  bind:this={canvasEl}
  width="50"
  height="50"
  class="room-thumb"
  class:loaded
  style="width:{size}px;height:{size}px"
  aria-hidden="true"
></canvas>

<style>
  .room-thumb {
    display: block;
    background: #1a1a1a;
    image-rendering: pixelated;
    opacity: 0.7;
    transition: opacity 0.2s;
  }
  .room-thumb.loaded {
    opacity: 1;
  }
</style>
