/** Game actions triggered from the world view and the UI. */
import { session } from '../lib/state/session.svelte';
import { ui } from '../lib/state/ui.svelte';
import type { CellClick } from '../lib/world/WorldView';
import type { RoomObject } from '../lib/game/RoomState';
import { t } from '../lib/i18n/index.svelte';
import { objectSortPriority } from './aside/helpers';

function pickObject(objs: RoomObject[]): RoomObject | null {
  if (!objs.length) return null;
  return [...objs].sort((a, b) => objectSortPriority(b.type) - objectSortPriority(a.type))[0];
}

export function selectTile(room: string, x: number, y: number, id?: string | null) {
  ui.selectedRoom = room;
  ui.selectedX = x;
  ui.selectedY = y;
  const st = ui.world?.getRoomState(room);
  const objs = st ? st.objectsAt(x, y) : [];
  ui.tileObjects = objs;
  ui.selectedIds = objs.map((o) => o._id);
  ui.selectionSeq++;
  const obj = id ? objs.find((o) => o._id === id) || null : pickObject(objs);
  ui.selectedId = obj?._id ?? null;
  ui.world?.select(room, ui.selectedId);
  ui.asideOpen = true;
  if (ui.isMobile) {
    ui.openMobileDrawer('inspector');
    ui.world?.focusTileForMobileSheet(room, x, y, ui.isLandscape);
  }
}

export function selectObject(id: string | null) {
  ui.selectedId = id;
  if (id && !ui.selectedIds.includes(id)) {
    ui.selectedIds = [id];
    ui.selectionSeq++;
  }
  ui.world?.select(ui.selectedRoom, id);
}

export function clearSelection() {
  ui.selectedRoom = null;
  ui.selectedX = ui.selectedY = -1;
  ui.selectedId = null;
  ui.selectedIds = [];
  ui.tileObjects = [];
  ui.world?.select(null, null);
  if (ui.isMobile && ui.mobileDrawer === 'inspector') {
    ui.mobileDrawer = null;
    ui.mobileInspectorExpanded = false;
  }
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
    if (ui.mode !== 'view') {
      ui.movingFlag = null;
      ui.mode = 'view';
    } else {
      clearSelection();
    }
    return;
  }
  if (!detailed) {
    // simplified room: zoom into it (keep moveFlag active so user can relocate flags across rooms!)
    world.goToRoom(c.room, { roomPx: Math.min(world.camera.width, world.camera.height) * 0.9 });
    if (ui.mode !== 'moveFlag') {
      ui.selectedRoom = c.room;
      ui.selectedX = ui.selectedY = -1;
      ui.selectedId = null;
      ui.selectedIds = [];
      ui.tileObjects = [];
    }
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
        const gen = await run(t('actions.label.name'), () => api.genUniqueObjectName('spawn', shard));
        name = window.prompt(t('actions.prompt.spawnName'), gen?.name || 'Spawn1') || undefined;
        if (!name) return;
      }
      const r = await run(t('actions.label.construct'), () => api.createConstruction(c.room, c.x, c.y, type, name, shard));
      if (r) ui.showToast(t('actions.toast.sitePlaced', { type, room: c.room, x: c.x, y: c.y }));
      // Stay in construct mode so players can place multiple sites continuously (right-click / Esc / toolbar to exit)
      break;
    }
    case 'flag': {
      let name = ui.flagName.trim();
      if (!name) {
        const gen = await run(t('actions.label.flagName'), () => api.genUniqueFlagName(shard));
        name = gen?.name || `Flag${Math.floor(Math.random() * 900 + 100)}`;
      }
      const r = await run(t('actions.label.createFlag'), () =>
        api.createFlag(c.room, c.x, c.y, name, ui.flagColor, ui.flagSecondary, shard),
      );
      if (r) {
        ui.showToast(t('actions.toast.flagCreated', { name }));
        // Refresh next suggested unique flag name asynchronously for quick repeat placement
        api
          .genUniqueFlagName(shard)
          .then((g) => {
            if (g?.name) ui.flagName = g.name;
          })
          .catch(() => {});
      }
      if (!c.shift) ui.mode = 'view';
      break;
    }
    case 'moveFlag': {
      const mf = ui.movingFlag;
      if (!mf) {
        ui.mode = 'view';
        break;
      }
      await moveFlag(c.room, c.x, c.y, mf.name, mf.color, mf.secondaryColor);
      ui.movingFlag = null;
      ui.mode = 'view';
      break;
    }
    case 'spawn': {
      const name = window.prompt(t('actions.prompt.spawnName'), 'Spawn1');
      if (!name) return;
      const r = await run(t('actions.label.placeSpawn'), () => api.placeSpawn(c.room, c.x, c.y, name, shard));
      if (r) {
        ui.showToast(t('actions.toast.spawnPlaced', { name, room: c.room }));
        session.worldStatus = 'normal';
        ui.mode = 'view';
      }
      break;
    }
  }
}

// ------------------------------------------------------------------ object actions
export function startMoveFlag(room: string, obj: { name: string; color?: number; secondaryColor?: number }) {
  if (ui.mode === 'moveFlag' && ui.movingFlag?.name === obj.name) {
    ui.movingFlag = null;
    ui.mode = 'view';
    return;
  }
  const color = obj.color ?? 10;
  const secondaryColor = obj.secondaryColor ?? color;
  ui.movingFlag = { room, name: obj.name, color, secondaryColor };
  ui.mode = 'moveFlag';
  if (ui.isMobile) {
    ui.closeMobileDrawers();
  }
}

export function cancelMoveFlag() {
  ui.movingFlag = null;
  if (ui.mode === 'moveFlag') ui.mode = 'view';
}

export async function moveFlag(
  room: string,
  x: number,
  y: number,
  name: string,
  color: number,
  secondaryColor: number,
) {
  const rx = Math.max(0, Math.min(49, Math.floor(x)));
  const ry = Math.max(0, Math.min(49, Math.floor(y)));
  const targetRoom = room.trim().toUpperCase();
  const r = await run(t('actions.label.moveFlag'), () =>
    session.api!.createFlag(targetRoom, rx, ry, name, color, secondaryColor, session.shard ?? undefined),
  );
  if (r) {
    ui.selectedRoom = targetRoom;
    ui.selectedX = rx;
    ui.selectedY = ry;
    ui.selectedId = `flag:${name}`;
    ui.selectedIds = [`flag:${name}`];
    ui.selectionSeq++;
    ui.world?.select(targetRoom, `flag:${name}`);
    ui.showToast(t('actions.toast.flagMoved', { name, room: targetRoom, x: rx, y: ry }));
  }
  return r;
}

export async function removeFlag(room: string, name: string) {
  const r = await run(t('actions.label.removeFlag'), () => session.api!.removeFlag(room, name, session.shard ?? undefined));
  if (r) ui.showToast(t('actions.toast.flagRemoved', { name }));
}

export async function changeFlagColor(room: string, name: string, color: number, secondary: number) {
  await run(t('actions.label.flagColor'), () => session.api!.changeFlagColor(room, name, color, secondary, session.shard ?? undefined));
}

export async function removeConstructionSite(room: string, id: string) {
  const r = await run(t('actions.label.removeSite'), () =>
    session.api!.addObjectIntent(room, 'room', 'removeConstructionSite', [{ id, roomName: room }], session.shard ?? undefined),
  );
  if (r) ui.showToast(t('actions.toast.siteRemoved'));
}

export async function destroyStructure(room: string, id: string, user: string, skipConfirm = false) {
  if (!skipConfirm && !window.confirm(t('actions.confirm.destroyStructure'))) return;
  const r = await run(t('actions.label.destroy'), () =>
    session.api!.addObjectIntent(room, 'room', 'destroyStructure', [{ id, roomName: room, user }], session.shard ?? undefined),
  );
  if (r) ui.showToast(t('actions.toast.structureDestroyed'));
}

export async function suicideCreep(room: string, id: string) {
  if (!window.confirm(t('actions.confirm.suicideCreep'))) return;
  const r = await run(t('actions.label.suicide'), () => session.api!.addObjectIntent(room, id, 'suicide', { id }, session.shard ?? undefined));
  if (r) ui.showToast(t('actions.toast.creepSuicide'));
}

export async function unclaimController(room: string, id: string) {
  if (!window.confirm(t('actions.confirm.unclaimController'))) return;
  await run(t('actions.label.unclaim'), () => session.api!.addObjectIntent(room, id, 'unclaim', { id }, session.shard ?? undefined));
}

export async function activateSafeMode(room: string, id: string) {
  if (!window.confirm(t('actions.confirm.activateSafeMode'))) return;
  await run(t('actions.label.safeMode'), () => session.api!.addObjectIntent(room, id, 'activateSafeMode', { id }, session.shard ?? undefined));
}

export async function setRampartPublic(room: string, id: string, isPublic: boolean) {
  await run(t('actions.label.rampart'), () => session.api!.addObjectIntent(room, id, 'setPublic', { isPublic }, session.shard ?? undefined));
}

export async function setNotifyWhenAttacked(id: string, enabled: boolean) {
  await run(t('actions.label.notify'), () => session.api!.setNotifyWhenAttacked(id, enabled, session.shard ?? undefined));
}

const DIR_LABELS: Record<number, string> = {
  1: 'TOP',
  2: 'TOP_RIGHT',
  3: 'RIGHT',
  4: 'BOTTOM_RIGHT',
  5: 'BOTTOM',
  6: 'BOTTOM_LEFT',
  7: 'LEFT',
  8: 'TOP_LEFT',
};

/** Queue a manual one-tick creep / powerCreep move via console command (runs after loop(), overriding AI move). */
export async function moveCreep(id: string, direction: number, name?: string) {
  if (!session.api || direction < 1 || direction > 8) return;
  const expr = `(function(c){return c?c.move(${direction}):ERR_NOT_FOUND})(Game.getObjectById(${JSON.stringify(id)}))`;
  const r = await run(t('actions.label.move'), () => session.api!.console(expr, session.shard ?? undefined));
  if (r !== undefined) {
    ui.showToast(t('actions.toast.creepMove', { name: name || 'Creep', dir: DIR_LABELS[direction] ?? direction }));
  }
}
