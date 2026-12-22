<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { WorldView } from '../lib/world/WorldView';
  import { session } from '../lib/state/session.svelte';
  import { ui } from '../lib/state/ui.svelte';
  import { handleCellClick } from './actions';

  let el: HTMLDivElement;
  let view: WorldView | null = null;
  let metricsTimer: any;
  let rememberTimer: any = null;
  let tickRaf = 0;
  let error = $state('');

  async function create(preserveCamera = false) {
    const prevRoom = preserveCamera ? (ui.cameraRoom || session.server?.lastRoom || null) : null;
    view?.destroy();
    view = new WorldView();
    ui.world = view;
    view.onHover = (h) => (ui.hover = h);
    view.onCellClick = (c) => handleCellClick(c);
    view.onCamera = (c) => {
      ui.roomPx = c.roomPx;
      if (c.room !== ui.cameraRoom) {
        ui.cameraRoom = c.room;
        // Debounce localStorage write so rapid panning across rooms never blocks a frame
        clearTimeout(rememberTimer);
        const r = c.room;
        rememberTimer = setTimeout(() => session.rememberRoom(r), 400);
      }
    };
    view.onDetailsChanged = () => {
      ui.detailRooms = view!.detailList().map((d) => ({ name: d.name, status: d.status }));
    };
    view.onRoomUpdate = (room) => {
      // Coalesce Svelte reactive updates from up to 9 simultaneous rooms to once per frame
      if (!tickRaf) {
        tickRaf = requestAnimationFrame(() => {
          tickRaf = 0;
          ui.roomTick++;
        });
      }
      if (room.name === ui.selectedRoom && ui.selectedX >= 0) {
        ui.tileObjects = room.state.objectsAt(ui.selectedX, ui.selectedY);
      }
      const d = ui.detailRooms.find((r) => r.name === room.name);
      if (d && d.status !== room.status) d.status = room.status;
    };
    try {
      await view.init(el);
    } catch (e: any) {
      error = 'WebGL renderer failed to start: ' + (e?.message || e);
      console.error(e);
      return;
    }
    const start = prevRoom || (await firstOwnedRoom()) || (await startRoom()) || session.server?.lastRoom;
    view.goToRoom(start || 'W1N1', { roomPx: Math.min(el.clientWidth, el.clientHeight) * 0.9, animate: false });
  }

  /** Locate the player's own first controlled room (preferring current shard, falling back to first active shard). */
  async function firstOwnedRoom(): Promise<string | null> {
    const api = session.api;
    const uid = session.userId;
    if (!api || !uid) return null;
    try {
      const r = await api.userRooms(uid);
      if (r?.shards && typeof r.shards === 'object') {
        const curSh = session.shard;
        if (curSh && Array.isArray(r.shards[curSh]) && r.shards[curSh].length > 0) {
          return String(r.shards[curSh][0]);
        }
        for (const [sh, list] of Object.entries(r.shards)) {
          if (Array.isArray(list) && list.length > 0) {
            if (sh && sh !== session.shard && session.shards.some((s) => s.name === sh)) {
              lastShard = sh;
              session.setShard(sh);
              view?.resetForShard();
            }
            return String(list[0]);
          }
        }
      } else if (Array.isArray(r?.rooms) && r.rooms.length > 0) {
        return String(r.rooms[0]);
      }
      return null;
    } catch {
      return null;
    }
  }

  async function startRoom(): Promise<string | null> {
    try {
      const r = await session.api!.worldStartRoom(session.shard ?? undefined);
      const room = r.room?.[0];
      if (!room) return null;
      if (room.includes('/')) {
        const [sh, rm] = room.split('/');
        if (sh && sh !== session.shard && session.shards.some((s) => s.name === sh)) {
          lastShard = sh;
          session.setShard(sh);
          view?.resetForShard();
        }
        return rm;
      }
      return room;
    } catch {
      return null;
    }
  }

  onMount(() => {
    create();
    metricsTimer = setInterval(() => {
      if (!view) return;
      const m = view.metrics();
      ui.fps = m.fps;
      ui.maxMs = m.maxMs || 0;
      ui.metrics = { rooms: m.rooms, objects: m.objects, actions: m.actions };
    }, 1000);
  });

  // rebuild renderer when settings requiring a new GL pipeline change
  let lastKey = '';
  $effect(() => {
    const s = session.settings;
    const key = `${s.lighting}|${s.terrainResolution}|${s.resolutionScale}|${s.maxFPS}`;
    if (lastKey && key !== lastKey) create(true);
    lastKey = key;
  });

  $effect(() => {
    // cheap settings
    const s = session.settings;
    void [s.showMyNames, s.showEnemyNames, s.showFlagsNames, s.showCreepSpeech, s.swampTexture, s.showRoomVisuals, s.showMapVisuals, s.maxDetailRooms, s.detailMinRoomPx, s.showRoomNames, s.mapOverlay];
    view?.applySettings();
  });

  $effect(() => {
    view?.setPanelResizing(ui.panelResizing);
  });

  let lastShard = session.shard;
  $effect(() => {
    const sh = session.shard;
    if (sh !== lastShard) {
      lastShard = sh;
      view?.resetForShard();
    }
  });

  onDestroy(() => {
    clearInterval(metricsTimer);
    clearTimeout(rememberTimer);
    if (tickRaf) cancelAnimationFrame(tickRaf);
    view?.destroy();
    view = null;
    ui.world = null;
  });
</script>

<div class="world-canvas" bind:this={el}>
  {#if error}<div class="gl-error">{error}</div>{/if}
</div>

<style>
  .world-canvas {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: #0b0b0c;
  }
  .gl-error {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--error-soft);
    font-size: 16px;
  }
</style>
