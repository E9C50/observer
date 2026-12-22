/**
 * Live Room Auto-Layout Preview controller.
 *
 * Watches the viewport's center room (`ui.cameraRoom`), active strategy, and
 * preview toggle; gathers full terrain + natural room objects (sources, mineral,
 * controller, objects); executes the strategy off-thread in a Web Worker; and
 * updates `WorldView.setLayoutPreview(...)`.
 */
import { terrainRepo } from '../game/terrain';
import { isRoomName } from '../game/rooms';
import { session } from '../state/session.svelte';
import { ui } from '../state/ui.svelte';
import { planner } from './strategies.svelte';
import { runPlannerStrategy } from './runner';
import type { PlannerRoomSnapshot, PlannerTerminalNode } from './types';

interface CachedRoomObjects {
  objects: any[];
  fetchedAt: number;
}

const OBJECTS_CACHE_MAX = 80;
const OBJECTS_CACHE_TTL_MS = 10 * 60 * 1000;

const roomObjectsCache = new Map<string, CachedRoomObjects>();
let activeRunSeq = 0;

function extractSnapshot(roomName: string, terrain: string, rawObjects: any[]): PlannerRoomSnapshot {
  let controller: { x: number; y: number } | null = null;
  const sources: { x: number; y: number; id?: string }[] = [];
  let mineral: { x: number; y: number; mineralType?: string; density?: number } | null = null;
  const terminalNodes: PlannerTerminalNode[] = [];
  const objects: { type: string; x: number; y: number; id?: string; user?: string }[] = [];

  for (const o of rawObjects) {
    if (!o || typeof o !== 'object' || typeof o.x !== 'number' || typeof o.y !== 'number') continue;
    const typeStr = String(o.type || '');
    objects.push({
      type: typeStr,
      x: o.x,
      y: o.y,
      id: o._id ? String(o._id) : undefined,
      user: o.user ? String(o.user) : undefined,
    });
    if (typeStr === 'controller') {
      controller = { x: o.x, y: o.y };
    } else if (typeStr === 'source') {
      sources.push({ x: o.x, y: o.y, id: o._id ? String(o._id) : undefined });
    } else if (typeStr === 'mineral') {
      mineral = {
        x: o.x,
        y: o.y,
        mineralType: o.mineralType ? String(o.mineralType) : undefined,
        density: typeof o.density === 'number' ? o.density : undefined,
      };
    } else if (typeStr === 'terminalNode' || typeStr.toLowerCase() === 'terminalnode' || typeStr.toLowerCase() === 'terminal_node') {
      terminalNodes.push({
        x: o.x,
        y: o.y,
        id: o._id ? String(o._id) : undefined,
        active: typeof o.active === 'boolean' ? o.active : undefined,
        hits: typeof o.hits === 'number' ? o.hits : undefined,
        hitsMax: typeof o.hitsMax === 'number' ? o.hitsMax : undefined,
      });
    }
  }

  return {
    roomName,
    terrain,
    controller,
    sources,
    mineral,
    terminalNode: terminalNodes[0] ?? null,
    terminalNodes,
    objects,
  };
}

async function fetchRoomObjectsForPlanner(roomName: string): Promise<any[]> {
  const world = ui.world;
  const live = world?.getRoomState(roomName);
  if (live && live.initialized) {
    return [...live.objects.values()];
  }

  const key = `${session.server?.url || ''}:${session.shard || ''}:${roomName}`;
  const hit = roomObjectsCache.get(key);
  if (hit && Date.now() - hit.fetchedAt < OBJECTS_CACHE_TTL_MS) {
    roomObjectsCache.delete(key);
    roomObjectsCache.set(key, hit);
    return hit.objects;
  }

  if (!session.api) return [];
  try {
    const res = await session.api.roomObjects(roomName, session.shard ?? undefined);
    const list = Array.isArray(res?.objects) ? res.objects : [];
    roomObjectsCache.delete(key);
    roomObjectsCache.set(key, { objects: list, fetchedAt: Date.now() });
    if (roomObjectsCache.size > OBJECTS_CACHE_MAX) {
      const oldest = roomObjectsCache.keys().next().value;
      if (oldest !== undefined) roomObjectsCache.delete(oldest);
    }
    return list;
  } catch {
    return [];
  }
}

export function clearPlannerObjectsCache() {
  roomObjectsCache.clear();
}

export async function evaluateCenterRoomLayout(roomName: string) {
  const world = ui.world;
  const strategy = planner.activeStrategy;
  if (!planner.previewEnabled || !world || !strategy || !roomName || !isRoomName(roomName)) {
    world?.setLayoutPreview(null, []);
    planner.running = false;
    return;
  }

  const seq = ++activeRunSeq;
  planner.running = true;

  try {
    const [terrain, rawObjects] = await Promise.all([
      terrainRepo.loadPriority(roomName),
      fetchRoomObjectsForPlanner(roomName),
    ]);
    if (seq !== activeRunSeq || !planner.previewEnabled) return;

    if (!terrain) {
      planner.lastResult = {
        roomName,
        strategyId: strategy.id,
        strategyName: strategy.name,
        buildings: [],
        counts: {},
        wallConflicts: 0,
        durationMs: 0,
        logs: [],
        error: `房间 ${roomName} 不存在或暂无地形数据`,
      };
      world.setLayoutPreview(null, []);
      return;
    }

    const snapshot = extractSnapshot(roomName, terrain, rawObjects);
    const result = await runPlannerStrategy(strategy.id, strategy.name, strategy.code, snapshot);
    if (seq !== activeRunSeq || !planner.previewEnabled) return;

    planner.lastResult = result;
    if (result.error) {
      world.setLayoutPreview(null, []);
    } else {
      world.setLayoutPreview(roomName, result.buildings, planner.rclFilter, planner.opacity);
    }
  } finally {
    if (seq === activeRunSeq) {
      planner.running = false;
    }
  }
}
