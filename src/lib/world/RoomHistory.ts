/**
 * Room History chunk loader & state rebuilder for tick replay (up to 24h+ history).
 * Official:  GET <baseUrl>room-history/<shard>/<room>/<base>.json
 * Private:   GET <baseUrl>room-history?room=<room>&time=<base>
 */
import { httpRequest } from '../api/http';
import { session } from '../state/session.svelte';
import { RoomState } from '../game/RoomState';

export interface HistoryChunk {
  room: string;
  base: number;
  timestamp: number;
  ticks: Record<string, Record<string, any>>;
}

export interface HistorySnapshot {
  state: RoomState;
  timestamp: number | null;
  base: number;
}

const MAX_CACHED_CHUNKS = 80;

export class RoomHistory {
  private chunks = new Map<number, HistoryChunk | null>();
  private inFlight = new Map<number, Promise<HistoryChunk | null>>();

  constructor(public room: string, public shard?: string) {}

  get chunkSize(): number {
    return session.serverVersion?.serverData?.historyChunkSize || (session.isOfficial ? 100 : 20);
  }

  chunkBase(tick: number): number {
    const sz = this.chunkSize;
    return Math.floor(tick / sz) * sz;
  }

  private url(base: number): string {
    const b = session.server!.url;
    if (session.isOfficial && this.shard) {
      return `${b}room-history/${this.shard}/${this.room}/${base}.json`;
    }
    return `${b}room-history?room=${encodeURIComponent(this.room)}&time=${base}`;
  }

  private rememberChunk(base: number, chunk: HistoryChunk | null) {
    this.chunks.delete(base);
    this.chunks.set(base, chunk);
    if (this.chunks.size > MAX_CACHED_CHUNKS) {
      const oldest = this.chunks.keys().next().value;
      if (oldest !== undefined) this.chunks.delete(oldest);
    }
  }

  async loadChunk(base: number): Promise<HistoryChunk | null> {
    if (this.chunks.has(base)) {
      const hit = this.chunks.get(base)!;
      // refresh LRU order
      this.chunks.delete(base);
      this.chunks.set(base, hit);
      return hit;
    }
    const existing = this.inFlight.get(base);
    if (existing) return existing;

    const promise = (async (): Promise<HistoryChunk | null> => {
      try {
        const headers: Record<string, string> = {};
        if (session.api?.token) {
          headers['X-Token'] = session.api.token;
          headers['X-Username'] = session.api.token;
        }
        const res = await httpRequest('GET', this.url(base), { headers });
        if (res.status === 404 || res.status === 403) {
          this.rememberChunk(base, null);
          return null;
        }
        if (res.status !== 200 || !res.data || typeof res.data !== 'object' || !res.data.ticks) {
          return null;
        }
        const chunk = res.data as HistoryChunk;
        this.rememberChunk(base, chunk);
        return chunk;
      } catch {
        return null;
      } finally {
        this.inFlight.delete(base);
      }
    })();

    this.inFlight.set(base, promise);
    return promise;
  }

  /** Preloads the chunk containing `tick` in the background to eliminate stutter across chunk boundaries. */
  prefetchForTick(tick: number) {
    const base = this.chunkBase(tick);
    if (base < 0 || this.chunks.has(base) || this.inFlight.has(base)) return;
    void this.loadChunk(base);
  }

  /** Rebuilds the RoomState and timestamp at `tick` from its chunk. Returns null if history is unavailable. */
  async getSnapshotAt(tick: number, users: Record<string, any> = {}): Promise<HistorySnapshot | null> {
    const base = this.chunkBase(tick);
    const chunk = await this.loadChunk(base);
    if (!chunk || !chunk.ticks) return null;
    const state = new RoomState(this.room);
    state.users = { '2': { _id: '2', username: 'Invader' }, '3': { _id: '3', username: 'Source Keeper' }, ...users };
    const keys = Object.keys(chunk.ticks)
      .map(Number)
      .filter((t) => !isNaN(t) && t <= tick)
      .sort((a, b) => a - b);
    if (!keys.length) return null;
    for (const t of keys) {
      state.apply({ objects: chunk.ticks[String(t)], gameTime: t });
    }
    const ts = typeof chunk.timestamp === 'number' && Number.isFinite(chunk.timestamp) ? chunk.timestamp : null;
    return { state, timestamp: ts, base };
  }

  /** Rebuilds the RoomState at `tick` from its chunk. Returns null if history is unavailable. */
  async getStateAt(tick: number, users: Record<string, any> = {}): Promise<RoomState | null> {
    const snap = await this.getSnapshotAt(tick, users);
    return snap ? snap.state : null;
  }
}
