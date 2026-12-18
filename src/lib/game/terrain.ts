/**
 * Room terrain repository: batches `POST game/rooms?encoded=true` requests,
 * caches results in memory + IndexedDB (terrain is effectively immutable).
 */
import { session } from '../state/session.svelte';
import { idbGetMany, idbSetMany } from './idb';

type Listener = (room: string, terrain: string | null) => void;

class TerrainRepo {
  private cache = new Map<string, string | null>();
  private pending = new Set<string>();
  private inflight = new Set<string>();
  private timer: any = null;
  private listeners = new Set<Listener>();
  private scope = '';
  /** Bumped on clear/scope change so in-flight requests never repopulate stale terrain. */
  private gen = 0;

  private keyPrefix() {
    return `terrain:${session.server?.url || ''}:${session.shard || ''}:`;
  }

  /** Clears all in-memory terrain and invalidates any in-flight fetches. */
  clear() {
    this.gen++;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.cache.clear();
    this.pending.clear();
    this.inflight.clear();
  }

  /** must be called when server or shard changes */
  resetScope() {
    const scope = this.keyPrefix();
    if (scope !== this.scope) {
      this.scope = scope;
      this.clear();
    }
  }

  onLoaded(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get(room: string): string | null | undefined {
    return this.cache.get(room);
  }

  has(room: string) {
    return this.cache.has(room);
  }

  /** request terrain for rooms (async, results via onLoaded) */
  request(rooms: string[]) {
    this.resetScope();
    let added = false;
    for (const r of rooms) {
      if (this.cache.has(r) || this.pending.has(r) || this.inflight.has(r)) continue;
      this.pending.add(r);
      added = true;
    }
    if (added && !this.timer) this.timer = setTimeout(() => this.flush(), 30);
  }

  /** promise-based single room fetch */
  async load(room: string): Promise<string | null> {
    this.resetScope();
    if (this.cache.has(room)) return this.cache.get(room)!;
    return new Promise((resolve) => {
      const off = this.onLoaded((r, t) => {
        if (r === room) {
          off();
          resolve(t);
        }
      });
      this.request([room]);
    });
  }

  /**
   * High-priority single-room terrain load for the viewport center room.
   * Bypasses the 30ms map batch timer and large MapLayer chunks so the center room
   * subscribes and renders as fast as possible.
   */
  async loadPriority(room: string): Promise<string | null> {
    this.resetScope();
    if (this.cache.has(room)) return this.cache.get(room)!;
    if (this.inflight.has(room)) return this.load(room);

    const api = session.api;
    if (!api) return this.load(room);

    this.pending.delete(room);
    this.inflight.add(room);
    const prefix = this.keyPrefix();
    const gen = this.gen;

    try {
      const cached = await idbGetMany([prefix + room]);
      if (gen !== this.gen || prefix !== this.keyPrefix()) return null;
      const v = cached.get(prefix + room);
      if (v !== undefined) {
        this.cache.set(room, v);
        this.inflight.delete(room);
        this.emit(room, v);
        return v;
      }

      const res = await api.req<{ rooms: { room: string; terrain: string }[] }>(
        'POST',
        `game/rooms?encoded=true${session.shard ? `&shard=${session.shard}` : ''}`,
        { rooms: [room] },
      );
      if (gen !== this.gen || prefix !== this.keyPrefix()) return null;
      const item = (res.rooms || []).find((x) => x && x.room === room && typeof x.terrain === 'string');
      const t = item ? item.terrain : null;
      this.cache.set(room, t);
      this.inflight.delete(room);
      this.emit(room, t);
      idbSetMany([[prefix + room, t]]);
      return t;
    } catch (e) {
      console.warn('[terrain] priority fetch failed', room, e);
      if (gen === this.gen) this.inflight.delete(room);
      return gen === this.gen ? this.load(room) : null;
    }
  }

  private emit(room: string, t: string | null) {
    this.listeners.forEach((fn) => fn(room, t));
  }

  private async flush() {
    this.timer = null;
    const api = session.api;
    if (!api) return;
    const prefix = this.keyPrefix();
    const gen = this.gen;
    const rooms = [...this.pending];
    this.pending.clear();
    rooms.forEach((r) => this.inflight.add(r));

    // 1. persistent cache
    const cached = await idbGetMany(rooms.map((r) => prefix + r));
    if (gen !== this.gen || prefix !== this.keyPrefix()) return;
    const missing: string[] = [];
    for (const r of rooms) {
      const v = cached.get(prefix + r);
      if (v !== undefined) {
        this.cache.set(r, v);
        this.inflight.delete(r);
        this.emit(r, v);
      } else missing.push(r);
    }
    // 2. network, in chunks
    for (let i = 0; i < missing.length; i += 100) {
      if (gen !== this.gen || prefix !== this.keyPrefix()) return;
      const chunk = missing.slice(i, i + 100);
      try {
        const res = await api.req<{ rooms: { room: string; terrain: string }[] }>(
          'POST',
          `game/rooms?encoded=true${session.shard ? `&shard=${session.shard}` : ''}`,
          { rooms: chunk },
        );
        if (gen !== this.gen || prefix !== this.keyPrefix()) return; // cleared or scope changed meanwhile
        const got = new Map<string, string>();
        for (const item of res.rooms || []) {
          if (item && item.room && typeof item.terrain === 'string') got.set(item.room, item.terrain);
        }
        const toStore: [string, any][] = [];
        for (const r of chunk) {
          const t = got.get(r) ?? null;
          this.cache.set(r, t);
          this.inflight.delete(r);
          toStore.push([prefix + r, t]);
          this.emit(r, t);
        }
        idbSetMany(toStore);
      } catch (e) {
        console.warn('[terrain] fetch failed', e);
        if (gen === this.gen) {
          for (const r of chunk) this.inflight.delete(r);
        }
      }
    }
  }
}

export const terrainRepo = new TerrainRepo();

/** decoded terrain objects for the renderer's setTerrain */
export function terrainToObjects(encoded: string, room: string) {
  const out: { room: string; x: number; y: number; type: string }[] = [];
  for (let y = 0; y < 50; y++) {
    for (let x = 0; x < 50; x++) {
      const c = encoded.charCodeAt(y * 50 + x) - 48;
      if (c & 1) out.push({ room, x, y, type: 'wall' });
      else if (c & 2) out.push({ room, x, y, type: 'swamp' });
    }
  }
  return out;
}
