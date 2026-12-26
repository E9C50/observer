<script module lang="ts">
  // Shared cross-shard terrain & live roomMap2 caches across thumbnail instances
  const crossShardCache = new Map<string, string | null>();
  const liveMapDataCache = new Map<string, Record<string, number[][]>>();

  export function clearRoomThumbnailCache() {
    crossShardCache.clear();
    liveMapDataCache.clear();
  }
</script>

<script lang="ts">
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { terrainRepo } from '../../lib/game/terrain';
  import { MAP_COLORS, hostileColor } from '../../lib/world/MapLayer';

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
  const RESERVED_KEYS = new Set(['w', 'r', 'pb', 'p', 's', 'c', 'm', 'k', 'd']);

  function hasMapPixels(data: any): boolean {
    if (!data || typeof data !== 'object') return false;
    for (const k in data) {
      if (Array.isArray(data[k]) && data[k].length > 0) return true;
    }
    return false;
  }

  function extractFromLiveDetail(roomName: string, targetShard: string | null): Record<string, number[][]> | null {
    if (targetShard && session.shard && targetShard !== session.shard) return null;
    const d = ui.world?.details.get(roomName);
    if (!d?.state?.initialized) return null;
    const mapView: Record<string, number[][]> = {
      w: [],
      r: [],
      pb: [],
      p: [],
      s: [],
      c: [],
      m: [],
      k: [],
      d: [],
    };
    d.state.objects.forEach((o: any) => {
      if (!o || o.x === undefined || o.y === undefined) return;
      const pt = [o.x, o.y];
      if (o.user) {
        if (
          o.type !== 'constructionSite' &&
          !o.newbieWall &&
          o.type !== 'ruin' &&
          o.type !== 'tombstone' &&
          (o.type !== 'rampart' || !o.isPublic)
        ) {
          (mapView[o.user] ||= []).push(pt);
        }
      } else if (o.type === 'constructedWall') mapView.w.push(pt);
      else if (o.type === 'road') mapView.r.push(pt);
      else if (o.type === 'powerBank' || (o.type === 'energy' && o.resourceType === 'power')) mapView.pb.push(pt);
      else if (o.type === 'portal') mapView.p.push(pt);
      else if (o.type === 'source') mapView.s.push(pt);
      else if (o.type === 'mineral') mapView.m.push(pt);
      else if (o.type === 'deposit') mapView.d.push(pt);
      else if (o.type === 'controller') mapView.c.push(pt);
      else if (o.type === 'keeperLair') mapView.k.push(pt);
    });
    return mapView;
  }

  function paint(canvas: HTMLCanvasElement, terrain: string | null, mapData: Record<string, number[][]> | null) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(50, 50);
    const data = img.data;

    // 1. Base 50×50 terrain pixels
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

    // 2. Live roomMap2 overlay pixels (roads, walls, sources, minerals, own green dots, hostile red dots, NPC orange)
    if (mapData) {
      const me = session.userId;
      const stamp = (pts: number[][] | undefined, hex: number) => {
        if (!Array.isArray(pts) || pts.length === 0) return;
        const r = (hex >> 16) & 0xff;
        const g = (hex >> 8) & 0xff;
        const b = hex & 0xff;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          const x = p[0] | 0;
          const y = p[1] | 0;
          if (x < 0 || x >= 50 || y < 0 || y >= 50) continue;
          const off = (y * 50 + x) * 4;
          data[off] = r;
          data[off + 1] = g;
          data[off + 2] = b;
          data[off + 3] = 255;
        }
      };

      stamp(mapData.r, MAP_COLORS.road);
      stamp(mapData.w, MAP_COLORS.wall);
      stamp(mapData.k, MAP_COLORS.keeperLair);
      stamp(mapData.c, MAP_COLORS.controller);
      stamp(mapData.m, MAP_COLORS.mineral);
      stamp(mapData.d, MAP_COLORS.deposit);
      stamp(mapData.s, MAP_COLORS.source);
      stamp(mapData.p, MAP_COLORS.portal);
      stamp(mapData.pb, MAP_COLORS.powerBank);
      for (const key in mapData) {
        if (RESERVED_KEYS.has(key)) continue;
        const color = key === me ? MAP_COLORS.my : key === '2' || key === '3' ? MAP_COLORS.npc : hostileColor(key);
        stamp(mapData[key], color);
      }
    }

    ctx.putImageData(img, 0, 0);
    loaded = true;
  }

  $effect(() => {
    const r = room;
    const sh = shard ?? session.shard;
    const cv = canvasEl;
    const sock = session.socket;
    const srvUrl = session.server?.url || '';
    if (!r || !cv) return;

    let cancelled = false;
    loaded = false;

    const cacheKey = `${srvUrl}:${sh || ''}:${r}`;
    let curTerrain: string | null = null;
    let curMapData: Record<string, number[][]> | null =
      liveMapDataCache.get(cacheKey) ?? extractFromLiveDetail(r, sh) ?? null;

    if (curMapData) {
      liveMapDataCache.set(cacheKey, curMapData);
    }

    const redraw = () => {
      if (!cancelled && canvasEl) {
        paint(canvasEl, curTerrain, curMapData);
      }
    };

    // Subscribe to live roomMap2 updates for real-time green/red/yellow dots
    let unsubMap: (() => void) | null = null;
    if (sock) {
      const ch = sh ? `roomMap2:${sh}/${r}` : `roomMap2:${r}`;
      unsubMap = sock.subscribe(ch, (data: any) => {
        if (cancelled || !data) return;
        if (hasMapPixels(data) || !curMapData) {
          curMapData = data;
          if (hasMapPixels(data)) liveMapDataCache.set(cacheKey, data);
          redraw();
        }
      });
    }

    // Load terrain (same-shard via terrainRepo, cross-shard via API with cache)
    const isOtherShard = Boolean(sh && session.shard && sh !== session.shard);
    if (!isOtherShard) {
      const cached = terrainRepo.get(r);
      if (cached !== undefined) {
        curTerrain = cached;
        redraw();
      } else {
        if (curMapData) redraw();
        terrainRepo
          .load(r)
          .then((t) => {
            curTerrain = t;
            redraw();
          })
          .catch(() => {
            curTerrain = null;
            redraw();
          });
      }
    } else {
      if (crossShardCache.has(cacheKey)) {
        curTerrain = crossShardCache.get(cacheKey) ?? null;
        redraw();
      } else {
        if (curMapData) redraw();
        session.api
          ?.roomTerrain(r, sh!)
          .then((res) => {
            const t = res?.terrain?.[0]?.terrain ?? null;
            crossShardCache.set(cacheKey, t);
            curTerrain = t;
            redraw();
          })
          .catch(() => {
            crossShardCache.set(cacheKey, null);
            curTerrain = null;
            redraw();
          });
      }
    }

    return () => {
      cancelled = true;
      unsubMap?.();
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
