/**
 * Live state of one room built from `room:` websocket events.
 * Objects are updated immutably (a changed object gets a new identity) because
 * the renderer compares previous and current object states to decide what to animate.
 */

import { CONTROLLER_STRUCTURES } from './format';

export interface RoomObject {
  _id: string;
  type: string;
  x: number;
  y: number;
  room: string;
  [key: string]: any;
}

export interface FlagData {
  name: string;
  color: number;
  secondaryColor: number;
  x: number;
  y: number;
}

export function parseFlags(data: string | null | undefined, room: string): RoomObject[] {
  if (!data) return [];
  return data
    .split('|')
    .filter(Boolean)
    .map((item) => {
      const [name, color, secondaryColor, x, y] = item.split('~');
      const realName = name.replace(/\$VLINE\$/g, '|').replace(/\$TILDE\$/g, '~');
      return {
        _id: `flag:${realName}`,
        type: 'flag',
        name: realName,
        color: Number(color),
        secondaryColor: Number(secondaryColor),
        x: Number(x),
        y: Number(y),
        room,
      };
    });
}

function isPlainObject(v: any): v is Record<string, any> {
  return v !== null && typeof v === 'object';
}

/** Applies a diff produced by @screeps/common getDiff to an object (returns a new object). */
export function applyObjectDiff(prev: RoomObject, diff: Record<string, any>): RoomObject {
  const next: any = { ...prev };
  for (const key in diff) {
    const val = diff[key];
    if (val === null) {
      delete next[key];
    } else if (isPlainObject(val) && isPlainObject(prev[key]) && !Array.isArray(val)) {
      const nested: any = Array.isArray(prev[key]) ? [...prev[key]] : { ...prev[key] };
      for (const sub in val) {
        if (val[sub] === null) {
          if (Array.isArray(nested)) nested[sub as any] = null;
          else delete nested[sub];
        } else {
          nested[sub] = val[sub];
        }
      }
      next[key] = nested;
    } else {
      next[key] = val;
    }
  }
  return next;
}

export class RoomState {
  objects = new Map<string, RoomObject>();
  users: Record<string, any> = {};
  flags: RoomObject[] = [];
  flagsRaw = '';
  visual = '';
  gameTime = 0;
  info: any = null;
  initialized = false;
  version = 0;

  constructor(public room: string) {}

  /** Clears stale objects before applying a fresh full room snapshot after WebSocket reconnect. */
  resetObjectsForSnapshot() {
    this.objects.clear();
    this.initialized = false;
  }

  /** Applies an incoming `room:` event. Returns true if anything changed. */
  apply(event: any): boolean {
    if (!event) return false;
    const { objects, users, flags, visual, gameTime, info } = event;
    if (objects) {
      for (const id in objects) {
        const diff = objects[id];
        if (diff === null) {
          this.objects.delete(id);
          continue;
        }
        const prev = this.objects.get(id);
        if (!prev || !this.initialized) {
          if (prev) this.objects.set(id, applyObjectDiff(prev, diff));
          else this.objects.set(id, { ...diff, _id: diff._id || id });
        } else {
          this.objects.set(id, applyObjectDiff(prev, diff));
        }
      }
      this.initialized = true;
    }
    if (users) Object.assign(this.users, users);
    if (flags !== undefined) {
      const raw = flags || '';
      if (raw !== this.flagsRaw) {
        this.flagsRaw = raw;
        this.flags = parseFlags(raw, this.room);
      }
    }
    if (visual !== undefined) this.visual = visual || '';
    if (gameTime) this.gameTime = gameTime;
    if (info) this.info = info;
    this.version++;
    return true;
  }

  /** Object list for the renderer (game objects + flags), with `_isDisabled` computed per RCL. */
  rendererObjects(): RoomObject[] {
    const out: RoomObject[] = [];
    const ctrl = this.controller();
    const level = ctrl?.level ?? 0;
    const counts: Record<string, number> = {};
    const limited: RoomObject[] = [];
    this.objects.forEach((o) => {
      if (o.type in CONTROLLER_STRUCTURES && o.type !== 'road' && o.type !== 'constructedWall' && o.type !== 'rampart' && o.type !== 'container') {
        limited.push(o);
      } else {
        out.push(o);
      }
    });
    if (limited.length && ctrl) {
      // Closest structures to the controller stay active when downgraded (Screeps rule)
      limited.sort((a, b) => Math.max(Math.abs(a.x - ctrl.x), Math.abs(a.y - ctrl.y)) - Math.max(Math.abs(b.x - ctrl.x), Math.abs(b.y - ctrl.y)));
      for (const o of limited) {
        const max = CONTROLLER_STRUCTURES[o.type]?.[level] ?? 0;
        const n = (counts[o.type] = (counts[o.type] || 0) + 1);
        const disabled = n > max;
        out.push(Boolean(o._isDisabled) === disabled ? o : { ...o, _isDisabled: disabled });
      }
    } else {
      for (const o of limited) out.push(o);
    }
    for (const f of this.flags) out.push(f);
    return out;
  }

  objectsAt(x: number, y: number): RoomObject[] {
    const out: RoomObject[] = [];
    this.objects.forEach((o) => {
      if (o.x === x && o.y === y) out.push(o);
    });
    for (const f of this.flags) if (f.x === x && f.y === y) out.push(f);
    return out;
  }

  controller(): RoomObject | undefined {
    for (const o of this.objects.values()) if (o.type === 'controller') return o;
    return undefined;
  }
}
