/**
 * Room History chunk loader & state rebuilder for tick replay.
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

export class RoomHistory {
  private chunks = new Map<number, HistoryChunk | null>();
  private loading = new Set<number>();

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

  async loadChunk(base: number): Promise<HistoryChunk | null> {
    if (this.chunks.has(base)) return this.chunks.get(base)!;
    if (this.loading.has(base)) return null;
    this.loading.add(base);
    try {
      const headers: Record<string, string> = {};
      if (session.api?.token) {
        headers['X-Token'] = session.api.token;
        headers['X-Username'] = session.api.token;
      }
      const res = await httpRequest('GET', this.url(base), { headers });
      if (res.status !== 200 || !res.data || typeof res.data !== 'object' || !res.data.ticks) {
        this.chunks.set(base, null);
        return null;
      }
      const chunk = res.data as HistoryChunk;
      this.chunks.set(base, chunk);
      return chunk;
    } catch {
      this.chunks.set(base, null);
      return null;
    } finally {
      this.loading.delete(base);
    }
  }

  /** Rebuilds the RoomState at `tick` from its chunk. Returns null if history is unavailable. */
  async getStateAt(tick: number, users: Record<string, any> = {}): Promise<RoomState | null> {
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
    return state;
  }
}
