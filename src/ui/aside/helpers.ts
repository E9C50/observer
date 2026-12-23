/** Shared helpers for the room aside panel and object inspector. */
import { proxify } from '../../lib/api/http';
import { badgeToDataUrl, normalizeBadge } from '../../lib/game/badgeSvg';
import { session } from '../../lib/state/session.svelte';
import { ui } from '../../lib/state/ui.svelte';
import { STRUCTURE_NAMES, compareResources } from '../../lib/game/format';
import type { RoomObject, RoomState } from '../../lib/game/RoomState';

export interface BodyPart {
  type: string;
  hits?: number;
  boost?: string | null;
}

export interface StoreEntry {
  resource: string;
  amount: number;
  capacity?: number;
}

export interface StoreInfo {
  entries: StoreEntry[];
  used: number;
  totalCapacity: number | null;
  hasData: boolean;
}

export const DENSITY_NAMES: Record<number, string> = {
  1: 'Low',
  2: 'Moderate',
  3: 'High',
  4: 'Ultra',
};

export const DENSITY_COLORS: Record<number, string> = {
  1: '#ff5964',
  2: '#f1e283',
  3: '#84f184',
  4: '#88f1ef',
};

const OBJECT_TYPE_LABELS: Record<string, string> = {
  ...STRUCTURE_NAMES,
  creep: 'Creep',
  powerCreep: 'Power Creep',
  controller: 'Room Controller',
  source: 'Source',
  mineral: 'Mineral',
  deposit: 'Deposit',
  constructionSite: 'Construction Site',
  flag: 'Flag',
  tombstone: 'Tombstone',
  ruin: 'Ruin',
  portal: 'Portal',
  powerBank: 'Power Bank',
  keeperLair: 'Keeper Lair',
  invaderCore: 'Invader Core',
  nuke: 'Nuke',
  energy: 'Resource',
};

export function objectTypeLabel(obj: RoomObject): string {
  if (obj.type === 'energy' && obj.resourceType && obj.resourceType !== 'energy') {
    return `Resource (${obj.resourceType})`;
  }
  return OBJECT_TYPE_LABELS[obj.type] || obj.type;
}

/**
 * Canonical display & selection order for overlapping objects on the same tile:
 *  1. Creeps & Power Creeps
 *  2. Ramparts
 *  3. Structures (major structures -> road -> constructionSite)
 *  4. Flags
 *  5. Dropped resources
 *  6. Tombstones & Ruins
 */
const OBJECT_SORT_PRIORITY: Record<string, number> = {
  creep: 100,
  powerCreep: 99,
  rampart: 80,
  road: 55,
  constructionSite: 50,
  flag: 40,
  energy: 30,
  tombstone: 20,
  ruin: 15,
};

export function objectSortPriority(type: string): number {
  return OBJECT_SORT_PRIORITY[type] ?? 60;
}

export function badgeUrl(username: string | null | undefined): string {
  const v = session.badgeVersion;
  if (!username || !session.server?.url) return '';
  const isSelf =
    Boolean(session.user?.username) &&
    username.trim().toLowerCase() === String(session.user.username).trim().toLowerCase();
  if (isSelf && session.user?.badge && (!session.isOfficial || session.resolvedOfficialBadge)) {
    return badgeToDataUrl(normalizeBadge(session.user.badge), true);
  }
  const bust = isSelf && v > 0 ? `&_v=${v}` : '';
  return proxify(`${session.server.url}api/user/badge-svg?username=${encodeURIComponent(username)}${bust}`);
}

export function resolveUsername(state: RoomState | null | undefined, userId: string | null | undefined): string {
  if (!userId) return '';
  const u = state?.users?.[userId] || ui.world?.getMapUser(userId);
  if (u?.username) return u.username;
  if (userId === '2') return 'Invader';
  if (userId === '3') return 'Source Keeper';
  if (userId === session.userId && session.user?.username) return session.user.username;
  return userId;
}

export function ticksLeft(targetTime: number | undefined | null, gameTime: number): number | null {
  if (typeof targetTime !== 'number' || isNaN(targetTime)) return null;
  if (!gameTime) return null;
  return Math.max(0, targetTime - gameTime);
}

/**
 * Normalizes creep `body` which can be:
 *  - Array of `{ type, hits?, boost? }` objects (live creeps)
 *  - Array of bodypart strings like `['work', 'carry', 'move']` (tombstone `creepBody`)
 *  - Index-keyed Object (`{ 0: ..., 1: ... }`) after diff merges in RoomState.
 */
export function normalizeBody(body: unknown): BodyPart[] {
  if (!body) return [];
  const rawList: unknown[] = Array.isArray(body)
    ? body
    : typeof body === 'object'
      ? Object.keys(body as Record<string, unknown>)
          .sort((a, b) => Number(a) - Number(b))
          .map((k) => (body as Record<string, unknown>)[k])
      : [];
  const out: BodyPart[] = [];
  for (const item of rawList) {
    if (typeof item === 'string' && item) {
      out.push({ type: item, hits: 100 });
    } else if (item && typeof item === 'object' && typeof (item as any).type === 'string') {
      out.push(item as BodyPart);
    }
  }
  return out;
}

function sortResources(a: StoreEntry, b: StoreEntry): number {
  return compareResources(a.resource, b.resource);
}

const LEGACY_NON_RESOURCE_KEYS = new Set([
  '_id',
  'type',
  'x',
  'y',
  'room',
  'user',
  'name',
  'hits',
  'hitsMax',
  'fatigue',
  'ageTime',
  'ticksToLive',
  'spawning',
  'body',
  'actionLog',
  'saying',
  'notifyWhenAttacked',
  'store',
  'storeCapacity',
  'storeCapacityResource',
  'energyCapacity',
  'powerCapacity',
  'ghodiumCapacity',
  'mineralCapacity',
  'mineralAmount',
  'mineralType',
  'cooldown',
  'cooldownTime',
  'nextDecayTime',
  'decayTime',
  'deathTime',
  'destroyTime',
  'creepId',
  'creepName',
  'creepBody',
  'creepTicksToLive',
  'creepSaying',
  'creepOwner',
  'powerCreepId',
  'powerCreepName',
  'powerCreepTicksToLive',
  'powerCreepClassName',
  'powerCreepLevel',
  'powerCreepPowers',
  'powerCreepSaying',
  'structure',
  'level',
  'off',
  'isPublic',
  'send',
  'effects',
  'observeRoom',
  'className',
  'powers',
  'spawnCooldownTime',
]);

/**
 * Extracts store/carry contents supporting both modern (`store` + `storeCapacity` / `storeCapacityResource`)
 * and legacy (`energy`/`energyCapacity`, `mineralAmount`/`mineralCapacity`, `ghodium`/`ghodiumCapacity`, `power`/`powerCapacity`,
 * or top-level resource properties on storage/terminal/container/creep/tombstone/ruin).
 */
export function extractStore(obj: RoomObject): StoreInfo {
  const map = new Map<string, StoreEntry>();
  let totalCapacity: number | null =
    typeof obj.storeCapacity === 'number' && !isNaN(obj.storeCapacity) ? obj.storeCapacity : null;
  let hasData = false;

  if (obj.store && typeof obj.store === 'object') {
    hasData = true;
    const capRes: Record<string, number> =
      obj.storeCapacityResource && typeof obj.storeCapacityResource === 'object' ? obj.storeCapacityResource : {};
    for (const [res, cap] of Object.entries(capRes)) {
      if (typeof cap === 'number' && cap > 0) {
        map.set(res, { resource: res, amount: Number(obj.store[res] || 0), capacity: cap });
      }
    }
    for (const [res, val] of Object.entries(obj.store)) {
      const amount = Number(val || 0);
      if (map.has(res)) {
        map.get(res)!.amount = amount;
      } else if (amount > 0) {
        map.set(res, { resource: res, amount });
      }
    }
    if (obj.type === 'lab' && obj.mineralType && !map.has(obj.mineralType)) {
      const mAmt = Number(obj.store[obj.mineralType] || 0);
      if (mAmt > 0) map.set(obj.mineralType, { resource: obj.mineralType, amount: mAmt, capacity: 3000 });
    }
  } else {
    // Legacy server format
    if (
      obj.type !== 'source' &&
      obj.type !== 'energy' &&
      (typeof obj.energy === 'number' || typeof obj.energyCapacity === 'number')
    ) {
      hasData = true;
      map.set('energy', {
        resource: 'energy',
        amount: Number(obj.energy || 0),
        capacity: typeof obj.energyCapacity === 'number' ? obj.energyCapacity : undefined,
      });
    }
    if (obj.type === 'powerSpawn' && (typeof obj.power === 'number' || typeof obj.powerCapacity === 'number')) {
      hasData = true;
      map.set('power', {
        resource: 'power',
        amount: Number(obj.power || 0),
        capacity: typeof obj.powerCapacity === 'number' ? obj.powerCapacity : undefined,
      });
    }
    if (obj.type === 'nuker' && (typeof obj.ghodium === 'number' || typeof obj.ghodiumCapacity === 'number')) {
      hasData = true;
      map.set('G', {
        resource: 'G',
        amount: Number(obj.ghodium || 0),
        capacity: typeof obj.ghodiumCapacity === 'number' ? obj.ghodiumCapacity : undefined,
      });
    }
    if (obj.type === 'lab' && (typeof obj.mineralAmount === 'number' || typeof obj.mineralCapacity === 'number')) {
      hasData = true;
      const mType = obj.mineralType || 'mineral';
      if (obj.mineralType || Number(obj.mineralAmount || 0) > 0) {
        map.set(mType, {
          resource: mType,
          amount: Number(obj.mineralAmount || 0),
          capacity: typeof obj.mineralCapacity === 'number' ? obj.mineralCapacity : 3000,
        });
      }
    }
    if (
      obj.type === 'storage' ||
      obj.type === 'terminal' ||
      obj.type === 'container' ||
      obj.type === 'creep' ||
      obj.type === 'powerCreep' ||
      obj.type === 'tombstone' ||
      obj.type === 'ruin' ||
      obj.type === 'factory'
    ) {
      if (totalCapacity !== null) hasData = true;
      for (const [k, v] of Object.entries(obj)) {
        if (LEGACY_NON_RESOURCE_KEYS.has(k) || map.has(k)) continue;
        if (typeof v === 'number' && v > 0) {
          hasData = true;
          map.set(k, { resource: k, amount: v });
        }
      }
    }
  }

  const entries = [...map.values()].sort(sortResources);
  const used = entries.reduce((sum, e) => sum + e.amount, 0);
  hasData = entries.length > 0 || (totalCapacity !== null && totalCapacity > 0);

  return { entries, used, totalCapacity, hasData };
}

export function hitsColor(ratio: number): string {
  if (ratio > 0.6) return '#65fd62';
  if (ratio > 0.3) return '#ffd180';
  return '#ff5154';
}
