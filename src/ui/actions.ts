/** Game actions triggered from the world view and the UI. */
import { session } from '../lib/state/session.svelte';
import { ui } from '../lib/state/ui.svelte';
import type { CellClick } from '../lib/world/WorldView';
import type { RoomObject } from '../lib/game/RoomState';

const PRIORITY: Record<string, number> = {
  creep: 10,
  powerCreep: 10,
  flag: 2,
  constructionSite: 4,
  road: 1,
  rampart: 3,
  energy: 6,
  tombstone: 5,
  ruin: 5,
};

function pickObject(objs: RoomObject[]): RoomObject | null {
  if (!objs.length) return null;
  return [...objs].sort((a, b) => (PRIORITY[b.type] ?? 7) - (PRIORITY[a.type] ?? 7))[0];
}

export function selectTile(room: string, x: number, y: number, id?: string | null) {
  ui.selectedRoom = room;
  ui.selectedX = x;
  ui.selectedY = y;
  const st = ui.world?.getRoomState(room);
  const objs = st ? st.objectsAt(x, y) : [];
  ui.tileObjects = objs;
  const obj = id ? objs.find((o) => o._id === id) || null : pickObject(objs);
  ui.selectedId = obj?._id ?? null;
  ui.world?.select(room, ui.selectedId);
  ui.asideOpen = true;
}

export function selectObject(id: string | null) {
  ui.selectedId = id;
  ui.world?.select(ui.selectedRoom, id);
}

export function clearSelection() {
  ui.selectedRoom = null;
  ui.selectedX = ui.selectedY = -1;
  ui.selectedId = null;
  ui.tileObjects = [];
  ui.world?.select(null, null);
}

async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    const r = await fn();
    return r;
  } catch (e: any) {
    ui.showToast(`${label}: ${e?.message || e}`, 'error');
    return undefined;
  }
}

export async function handleCellClick(c: CellClick) {
  const world = ui.world;
  if (!world) return;
  const detailed = world.details.get(c.room)?.world;
  if (c.button === 2) {
    // right click: cancel tool / clear selection
    if (ui.mode !== 'view') ui.mode = 'view';
    else clearSelection();
    return;
  }
  if (!detailed) {
    // simplified room: zoom into it
    world.goToRoom(c.room, { roomPx: Math.min(world.camera.width, world.camera.height) * 0.9 });
    ui.selectedRoom = c.room;
    ui.selectedX = ui.selectedY = -1;
    ui.selectedId = null;
    ui.tileObjects = [];
    return;
  }
  const api = session.api!;
  const shard = session.shard ?? undefined;
  switch (ui.mode) {
    case 'view':
      selectTile(c.room, c.x, c.y);
      break;
    case 'construct': {
      const type = ui.constructType;
      let name: string | undefined;
      if (type === 'spawn') {
        const gen = await run('Name', () => api.genUniqueObjectName('spawn', shard));
        name = window.prompt('Spawn name', gen?.name || 'Spawn1') || undefined;
        if (!name) return;
      }
      const r = await run('Construct', () => api.createConstruction(c.room, c.x, c.y, type, name, shard));
      if (r) ui.showToast(`Construction site (${type}) placed at ${c.room} ${c.x},${c.y}`);
      if (!c.shift) ui.mode = 'view';
      break;
    }
    case 'flag': {
      const gen = await run('Flag name', () => api.genUniqueFlagName(shard));
      const name = window.prompt('Flag name', gen?.name || 'Flag1');
      if (!name) return;
      const r = await run('Create flag', () => api.createFlag(c.room, c.x, c.y, name, ui.flagColor, ui.flagSecondary, shard));
      if (r) ui.showToast(`Flag "${name}" created`);
      if (!c.shift) ui.mode = 'view';
      break;
    }
    case 'spawn': {
      const name = window.prompt('Spawn name', 'Spawn1');
      if (!name) return;
      const r = await run('Place spawn', () => api.placeSpawn(c.room, c.x, c.y, name, shard));
      if (r) {
        ui.showToast(`Spawn "${name}" placed in ${c.room}`);
        session.worldStatus = 'normal';
        ui.mode = 'view';
      }
      break;
    }
  }
}

// ------------------------------------------------------------------ object actions
export async function removeFlag(room: string, name: string) {
  const r = await run('Remove flag', () => session.api!.removeFlag(room, name, session.shard ?? undefined));
  if (r) ui.showToast(`Flag "${name}" removed`);
}

export async function changeFlagColor(room: string, name: string, color: number, secondary: number) {
  await run('Flag color', () => session.api!.changeFlagColor(room, name, color, secondary, session.shard ?? undefined));
}

export async function removeConstructionSite(room: string, id: string) {
  const r = await run('Remove site', () =>
    session.api!.addObjectIntent(room, 'room', 'removeConstructionSite', [{ id, roomName: room }], session.shard ?? undefined),
  );
  if (r) ui.showToast('Construction site removed');
}

export async function destroyStructure(room: string, id: string, user: string) {
  if (!window.confirm('Destroy this structure? This cannot be undone.')) return;
  const r = await run('Destroy', () =>
    session.api!.addObjectIntent(room, 'room', 'destroyStructure', [{ id, roomName: room, user }], session.shard ?? undefined),
  );
  if (r) ui.showToast('Structure will be destroyed next tick');
}

export async function suicideCreep(room: string, id: string) {
  if (!window.confirm('Kill this creep?')) return;
  const r = await run('Suicide', () => session.api!.addObjectIntent(room, id, 'suicide', { id }, session.shard ?? undefined));
  if (r) ui.showToast('Creep will suicide next tick');
}

export async function unclaimController(room: string, id: string) {
  if (!window.confirm('Unclaim this controller? You will lose the room.')) return;
  await run('Unclaim', () => session.api!.addObjectIntent(room, id, 'unclaim', { id }, session.shard ?? undefined));
}

export async function activateSafeMode(room: string, id: string) {
  if (!window.confirm('Activate safe mode?')) return;
  await run('Safe mode', () => session.api!.addObjectIntent(room, id, 'activateSafeMode', { id }, session.shard ?? undefined));
}

export async function setRampartPublic(room: string, id: string, isPublic: boolean) {
  await run('Rampart', () => session.api!.addObjectIntent(room, id, 'setPublic', { isPublic }, session.shard ?? undefined));
}

export async function setNotifyWhenAttacked(id: string, enabled: boolean) {
  await run('Notify', () => session.api!.setNotifyWhenAttacked(id, enabled, session.shard ?? undefined));
}
