/**
 * World-map layer: terrain tiles (8x8 room sectors), simplified room contents
 * (`roomMap2` socket channel rendered as official-parity 50x50 pixel sprites),
 * ownership/mineral overlay (map-stats) and room labels.
 * Rooms that are rendered in full detail are hidden here and seamlessly seeded
 * into simplified mode when leaving detail view.
 */
import { Container, Sprite, Texture, Graphics, BitmapText, BitmapFont, BaseTexture, MIPMAP_MODES, SCALE_MODES } from 'pixi.js';
import { terrainRepo } from '../game/terrain';
import type { RoomState } from '../game/RoomState';
import { loadBadgeTexture } from './badges';
import { renderMapRoomDecorations, type MapDecorationItem } from './mapDecorations';
import { ROOM_SIZE, roomToXY, xyToRoom, isHighway } from '../game/rooms';
import { MINERAL_COLORS } from '../game/format';
import { proxify } from '../api/http';
import { ApiError } from '../api/api';
import { session } from '../state/session.svelte';

function isHighwayOrCenter(name: string) {
  return isHighway(name) || /^[WE]\d*5[NS]\d*5$/.test(name);
}

export interface VisibleRange {
  rx0: number;
  ry0: number;
  rx1: number;
  ry1: number;
  roomPx: number;
  centerWX: number;
  centerWY: number;
}

interface MapRoomEntry {
  name: string;
  pixels: Uint8Array;
  base: BaseTexture;
  sprite: Sprite;
  unsub: (() => void) | null;
  lastWanted: number;
  data: any;
  drawn: boolean;
}

interface StatsEntry {
  fetchedAt: number;
  data: any;
}

// Colors of simplified room contents (roomMap2), matching official @screeps/map.
export const MAP_COLORS = {
  wall: 0x000000,
  road: 0x3c3c3c,
  powerBank: 0xffffff,
  portal: 0x00c8ff,
  source: 0xfff246,
  mineral: 0xaaaaaa,
  controller: 0x505050,
  keeperLair: 0x640000,
  deposit: 0x5fb5ff,
  my: 0x00ff00,
  npc: 0xff9600,
};

const RESERVED_MAP_KEYS = new Set(['w', 'r', 'pb', 'p', 's', 'c', 'm', 'k', 'd']);

/** distinct reddish color per hostile user id (official: random HSL around red) */
const userColors = new Map<string, number>();
export function hostileColor(id: string): number {
  let c = userColors.get(id);
  if (c === undefined) {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    const hue = ((((h % 7) - 3) * 5) + 360) % 360;
    const sat = [0.8, 0.9, 1.0][(h >> 3) % 3];
    const lig = [0.4, 0.5, 0.6][(h >> 5) % 3];
    c = hslToHex(hue, sat, lig);
    userColors.set(id, c);
  }
  return c;
}

function hslToHex(h: number, s: number, l: number): number {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return (Math.round(f(0) * 255) << 16) | (Math.round(f(8) * 255) << 8) | Math.round(f(4) * 255);
}

const FONT_NAME = 'screeps-map-label';

function ensureFont() {
  if (BitmapFont.available[FONT_NAME]) return;
  BitmapFont.from(
    FONT_NAME,
    { fontFamily: 'Roboto, Arial, sans-serif', fontSize: 40, fill: '#ffffff', fontWeight: '500' },
    { chars: [['A', 'Z'], ['0', '9'], ' .,:-/()#'], resolution: 2, padding: 2 },
  );
}

function isNonEmptyMapData(data: any): boolean {
  if (!data || typeof data !== 'object') return false;
  for (const k in data) {
    if (Array.isArray(data[k]) && data[k].length > 0) return true;
  }
  return false;
}

const SECTOR_ROOMS = 8;
const MAX_SECTORS = 120;
const MAX_MAP_SUBS = 256;
const MAX_MAP_CACHE = 600;
const STATS_TTL_MS = 30000;
const STATS_RETRY_MS = 5000;

export class MapLayer {
  root = new Container();
  private sectorRoot = new Container();
  private decorationRoot = new Container();
  private contentRoot = new Container();
  private statsRoot = new Container();
  labelRoot = new Container();
  private sectors = new Map<string, Sector>();
  private dirtyMapRooms = new Set<MapRoomEntry>();
  private paintQueue: { room: string; terrain: string | null }[] = [];
  private offTerrain: (() => void) | null = null;
  private nearest = true;
  private mapRooms = new Map<string, MapRoomEntry>();
  /** LRU cache of last known roomMap2 snapshots so rooms re-entering map view render immediately. */
  private roomMapCache = new Map<string, any>();
  private lastSocket: any = null;
  private stats = new Map<string, StatsEntry>();
  private statsUsers: Record<string, any> = {};
  private statsDecorations: Record<string, any> = {};
  private decoSprites = new Map<string, { sig: string; sprite: Sprite }>();
  private pendingDecoRooms = new Map<string, { sig: string; items: MapDecorationItem[] }>();
  private decoDesiredSig = new Map<string, string>();
  private statsSprites = new Map<string, Container>();
  private labels = new Map<string, { root: Container; corners: [BitmapText, BitmapText, BitmapText, BitmapText] }>();
  private pendingStats = new Set<string>();
  private statsTimer: any = null;
  private resetGen = 0;
  private frame = 0;
  /** rooms rendered in detail (hidden here) */
  detailRooms = new Set<string>();
  private worldBounds: { x0: number; y0: number; x1: number; y1: number } | null = null;
  onStatsUpdated: (() => void) | null = null;

  constructor() {
    this.root.addChild(this.sectorRoot, this.decorationRoot, this.contentRoot, this.statsRoot);
    this.offTerrain = terrainRepo.onLoaded((room, t) => {
      this.paintQueue.push({ room, terrain: t });
    });
    ensureFont();
  }

  hasPendingWork(): boolean {
    return this.paintQueue.length > 0 || this.dirtyMapRooms.size > 0;
  }

  /** Cooperative per-frame work for terrain sector painting & roomMap2 sprite uploads. */
  stepWork(budgetMs: number) {
    if (this.paintQueue.length === 0 && this.dirtyMapRooms.size === 0) return;
    const t0 = performance.now();
    while (this.paintQueue.length > 0) {
      const item = this.paintQueue.shift()!;
      this.paintRoom(item.room, item.terrain);
      if (performance.now() - t0 >= budgetMs) return;
    }
    for (const entry of this.dirtyMapRooms) {
      this.dirtyMapRooms.delete(entry);
      if (!entry.sprite.destroyed) this.drawMapRoom(entry);
      if (performance.now() - t0 >= budgetMs) return;
    }
  }

  setWorldBounds(b: { x0: number; y0: number; x1: number; y1: number } | null) {
    this.worldBounds = b;
  }

  /** Immediately updates visibility of map contents & stats overlays when detailRooms changes. */
  syncDetailVisibility() {
    this.mapRooms.forEach((e, name) => {
      if (this.detailRooms.has(name)) {
        e.sprite.visible = false;
      } else if (e.drawn) {
        e.sprite.visible = true;
      }
    });
    this.statsSprites.forEach((c, name) => {
      c.visible = !this.detailRooms.has(name);
    });
    this.decoSprites.forEach((entry, name) => {
      entry.sprite.visible = !this.detailRooms.has(name);
    });
  }

  /**
   * Synthesizes a simplified `roomMap2` snapshot directly from a live `DetailRoom`'s RoomState
   * (matching official @screeps/engine `processor.js`) so transitioning a room out of detail mode
   * shows complete simplified info on the very first frame with zero blank gap.
   */
  seedFromRoomState(roomName: string, state: RoomState) {
    if (!state.initialized) return;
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
    state.objects.forEach((o) => {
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
      } else if (o.type === 'constructedWall') {
        mapView.w.push(pt);
      } else if (o.type === 'road') {
        mapView.r.push(pt);
      } else if (o.type === 'powerBank' || (o.type === 'energy' && o.resourceType === 'power')) {
        mapView.pb.push(pt);
      } else if (o.type === 'portal') {
        mapView.p.push(pt);
      } else if (o.type === 'source') {
        mapView.s.push(pt);
      } else if (o.type === 'mineral') {
        mapView.m.push(pt);
      } else if (o.type === 'deposit') {
        mapView.d.push(pt);
      } else if (o.type === 'controller') {
        mapView.c.push(pt);
      } else if (o.type === 'keeperLair') {
        mapView.k.push(pt);
      }
    });
    this.cacheMapData(roomName, mapView);
    const now = performance.now();
    let entry = this.mapRooms.get(roomName);
    if (!entry) {
      entry = this.createMapRoomEntry(roomName, now);
      this.mapRooms.set(roomName, entry);
    } else if (!entry.sprite.destroyed) {
      entry.data = mapView;
      entry.lastWanted = now;
      this.drawMapRoom(entry);
    }
    this.syncStatsFromRoomState(roomName, state);
  }

  /**
   * Synchronizes cached map-stats ownership, safe mode, and sign directly from a live `RoomState`
   * so rooms that lose control (unclaim / decay / expired reservation) or change owner update
   * immediately on the world map without waiting for the next `map-stats` poll.
   */
  syncStatsFromRoomState(roomName: string, state: RoomState) {
    if (!state.initialized) return;
    if (state.users) {
      for (const uid in state.users) {
        const u = state.users[uid];
        if (u) this.statsUsers[uid] = this.statsUsers[uid] ? { ...this.statsUsers[uid], ...u } : u;
      }
    }
    const gt = state.gameTime || session.gameTime || 0;
    let ctrl: any = null;
    let core: any = null;
    state.objects.forEach((o) => {
      if (o.type === 'controller') ctrl = o;
      else if (o.type === 'invaderCore' && o.level > 0) core = o;
    });

    let nextOwn: { user: string; level: number } | undefined;
    if (ctrl?.user) {
      nextOwn = { user: String(ctrl.user), level: Number(ctrl.level) || 0 };
    } else if (
      ctrl?.reservation?.user &&
      (!ctrl.reservation.endTime || !gt || ctrl.reservation.endTime > gt)
    ) {
      nextOwn = { user: String(ctrl.reservation.user), level: 0 };
    } else if (core?.user) {
      nextOwn = { user: String(core.user), level: Number(core.level) || 0 };
    }

    const nextSafeMode = Boolean(ctrl && typeof ctrl.safeMode === 'number' && ctrl.safeMode > gt);
    const nextSign = ctrl?.sign || undefined;

    const existing = this.stats.get(roomName);
    const prev = existing?.data;
    if (!prev) return;

    const prevOwn = prev.own;
    const ownChanged =
      (prevOwn?.user || '') !== (nextOwn?.user || '') ||
      (Number(prevOwn?.level) || 0) !== (Number(nextOwn?.level) || 0);
    const safeChanged = Boolean(prev.safeMode) !== nextSafeMode;
    const signChanged =
      (prev.sign?.text || '') !== (nextSign?.text || '') ||
      (prev.sign?.user || '') !== (nextSign?.user || '');

    if (!ownChanged && !safeChanged && !signChanged) return;

    const nextData: any = { ...prev };
    if (nextOwn) nextData.own = nextOwn;
    else delete nextData.own;
    if (nextSafeMode) nextData.safeMode = true;
    else delete nextData.safeMode;
    if (nextSign) nextData.sign = nextSign;
    else delete nextData.sign;

    this.stats.set(roomName, { fetchedAt: existing.fetchedAt, data: nextData });
    this.drawStats(roomName, nextData);
    this.onStatsUpdated?.();
  }

  private cacheMapData(name: string, data: any) {
    this.roomMapCache.delete(name);
    this.roomMapCache.set(name, data);
    if (this.roomMapCache.size > MAX_MAP_CACHE) {
      const oldest = this.roomMapCache.keys().next().value;
      if (oldest !== undefined) this.roomMapCache.delete(oldest);
    }
  }

  // ------------------------------------------------------------- terrain sectors
  private sectorFor(sx: number, sy: number): Sector {
    const key = `${sx},${sy}`;
    let sec = this.sectors.get(key);
    if (!sec) {
      sec = new Sector(sx, sy, this.nearest);
      this.sectors.set(key, sec);
      this.sectorRoot.addChild(sec.sprite);
    }
    return sec;
  }

  private paintRoom(room: string, terrain: string | null) {
    const [rx, ry] = roomToXY(room);
    const sx = Math.floor(rx / SECTOR_ROOMS);
    const sy = Math.floor(ry / SECTOR_ROOMS);
    let sec = this.sectors.get(`${sx},${sy}`);
    if (!sec && terrain) {
      sec = this.sectorFor(sx, sy);
      sec.lastSeen = this.frame;
    }
    if (sec) sec.paint(rx - sx * SECTOR_ROOMS, ry - sy * SECTOR_ROOMS, terrain);
    if (terrain) {
      const pending = this.pendingDecoRooms.get(room);
      if (pending) {
        this.pendingDecoRooms.delete(room);
        this.renderRoomDecorationSprite(room, terrain, pending.sig, pending.items);
      }
    }
  }

  // ------------------------------------------------------------- update
  update(range: VisibleRange) {
    this.frame++;
    const { rx0, ry0, rx1, ry1, roomPx } = range;
    let bx0 = rx0,
      by0 = ry0,
      bx1 = rx1,
      by1 = ry1;
    if (this.worldBounds) {
      bx0 = Math.max(bx0, this.worldBounds.x0);
      by0 = Math.max(by0, this.worldBounds.y0);
      bx1 = Math.min(bx1, this.worldBounds.x1);
      by1 = Math.min(by1, this.worldBounds.y1);
    }

    // terrain sectors (client-rendered from encoded terrain, 1px per tile)
    const cellPx = roomPx / 50;
    const nearest = cellPx >= 1.5;
    if (nearest !== this.nearest) {
      this.nearest = nearest;
      this.sectors.forEach((sec) => sec.setNearest(nearest));
    }
    const need: string[] = [];
    const sx0 = Math.floor(bx0 / SECTOR_ROOMS);
    const sy0 = Math.floor(by0 / SECTOR_ROOMS);
    const sx1 = Math.floor(bx1 / SECTOR_ROOMS);
    const sy1 = Math.floor(by1 / SECTOR_ROOMS);
    for (let sx = sx0; sx <= sx1; sx++) {
      for (let sy = sy0; sy <= sy1; sy++) {
        const sec = this.sectors.get(`${sx},${sy}`);
        if (sec) {
          sec.lastSeen = this.frame;
          sec.sprite.visible = true;
        }
      }
    }
    for (let x = bx0; x <= bx1; x++) {
      for (let y = by0; y <= by1; y++) {
        const name = xyToRoom(x, y);
        if (!terrainRepo.has(name)) {
          need.push(name);
          continue;
        }
        const sec = this.sectors.get(`${Math.floor(x / SECTOR_ROOMS)},${Math.floor(y / SECTOR_ROOMS)}`);
        if (!sec || !sec.painted.has(name)) this.paintRoom(name, terrainRepo.get(name) ?? null);
      }
    }
    if (need.length && roomPx >= 3) {
      const cx = range.centerWX / ROOM_SIZE,
        cy = range.centerWY / ROOM_SIZE;
      need.sort((a, b) => {
        const [ax, ay] = roomToXY(a);
        const [bx, by] = roomToXY(b);
        return (ax - cx) ** 2 + (ay - cy) ** 2 - ((bx - cx) ** 2 + (by - cy) ** 2);
      });
      terrainRepo.request(need.slice(0, 2000));
    }
    this.sectors.forEach((sec, key) => {
      if (sec.lastSeen !== this.frame) sec.sprite.visible = false;
      if (this.frame - sec.lastSeen > 600 && this.sectors.size > MAX_SECTORS) {
        sec.destroy();
        this.sectors.delete(key);
      }
    });

    // simplified contents via roomMap2
    this.updateMapRooms(range, bx0, by0, bx1, by1);
    // ownership / mineral overlay
    this.updateStats(range, bx0, by0, bx1, by1);
    // labels
    this.updateLabels(range, bx0, by0, bx1, by1);
  }

  // ------------------------------------------------------------- roomMap2
  private createMapRoomEntry(name: string, now: number): MapRoomEntry {
    const pixels = new Uint8Array(50 * 50 * 4);
    const base = BaseTexture.fromBuffer(pixels, 50, 50, {
      scaleMode: SCALE_MODES.NEAREST,
      mipmap: MIPMAP_MODES.OFF,
    });
    const sprite = new Sprite(new Texture(base));
    const [rx, ry] = roomToXY(name);
    sprite.position.set(rx * ROOM_SIZE, ry * ROOM_SIZE);
    sprite.scale.set(ROOM_SIZE / 50);
    sprite.visible = false;
    this.contentRoot.addChild(sprite);
    const cached = this.roomMapCache.get(name) ?? null;
    const entry: MapRoomEntry = {
      name,
      pixels,
      base,
      sprite,
      unsub: null,
      lastWanted: now,
      data: cached,
      drawn: false,
    };
    if (cached) {
      this.drawMapRoom(entry);
    }
    return entry;
  }

  private subscribeMapRoom(entry: MapRoomEntry, socket: any) {
    entry.unsub?.();
    entry.unsub = socket.subscribe(session.roomMapChannel(entry.name), (data: any) => {
      if (!data) return;
      // Preserve seeded/cached snapshot if server replies with an empty `{}` before next tick populates MAP_VIEW
      if (isNonEmptyMapData(data) || !entry.data) {
        entry.data = data;
        if (isNonEmptyMapData(data)) this.cacheMapData(entry.name, data);
        this.dirtyMapRooms.add(entry);
      }
    });
  }

  private updateMapRooms(range: VisibleRange, bx0: number, by0: number, bx1: number, by1: number) {
    const now = performance.now();
    const socket = session.socket;
    // If socket instance changed (e.g., reconnect / server change), rebind active subscriptions
    if (socket && socket !== this.lastSocket) {
      this.lastSocket = socket;
      this.mapRooms.forEach((entry) => this.subscribeMapRoom(entry, socket));
    }
    const wantContents = range.roomPx >= 8 && !!socket;
    this.contentRoot.visible = wantContents;
    if (wantContents) {
      const cands: { name: string; d: number }[] = [];
      for (let x = bx0; x <= bx1; x++) {
        for (let y = by0; y <= by1; y++) {
          const name = xyToRoom(x, y);
          if (this.detailRooms.has(name)) continue;
          // Skip confirmed out-of-world rooms so MAX_MAP_SUBS goes exclusively to real rooms
          if (terrainRepo.has(name) && terrainRepo.get(name) === null) continue;
          const cx = (x + 0.5) * ROOM_SIZE - range.centerWX;
          const cy = (y + 0.5) * ROOM_SIZE - range.centerWY;
          cands.push({ name, d: cx * cx + cy * cy });
        }
      }
      cands.sort((a, b) => a.d - b.d);
      for (const { name } of cands.slice(0, MAX_MAP_SUBS)) {
        let e = this.mapRooms.get(name);
        if (!e) {
          e = this.createMapRoomEntry(name, now);
          this.subscribeMapRoom(e, socket!);
          this.mapRooms.set(name, e);
        } else if (!e.unsub) {
          this.subscribeMapRoom(e, socket!);
        }
        e.lastWanted = now;
        e.sprite.visible = e.drawn && !this.detailRooms.has(name);
      }
    }
    this.mapRooms.forEach((e, name) => {
      const wanted = e.lastWanted === now;
      if (!wanted || this.detailRooms.has(name)) {
        e.sprite.visible = false;
      }
      if (!wanted && now - e.lastWanted > 6000) {
        this.dirtyMapRooms.delete(e);
        e.unsub?.();
        e.sprite.destroy({ texture: true, baseTexture: true });
        this.mapRooms.delete(name);
      }
    });
  }

  private drawMapRoom(e: MapRoomEntry) {
    if (e.sprite.destroyed) return;
    const pixels = e.pixels;
    pixels.fill(0);
    const data = e.data || {};
    const me = session.userId;
    let hasPixels = false;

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
        pixels[off] = r;
        pixels[off + 1] = g;
        pixels[off + 2] = b;
        pixels[off + 3] = 255;
        hasPixels = true;
      }
    };

    stamp(data.r, MAP_COLORS.road);
    stamp(data.w, MAP_COLORS.wall);
    stamp(data.k, MAP_COLORS.keeperLair);
    stamp(data.c, MAP_COLORS.controller);
    stamp(data.m, MAP_COLORS.mineral);
    stamp(data.d, MAP_COLORS.deposit);
    stamp(data.s, MAP_COLORS.source);
    stamp(data.p, MAP_COLORS.portal);
    stamp(data.pb, MAP_COLORS.powerBank);
    for (const key in data) {
      if (RESERVED_MAP_KEYS.has(key)) continue;
      const color = key === me ? MAP_COLORS.my : key === '2' || key === '3' ? MAP_COLORS.npc : hostileColor(key);
      stamp(data[key], color);
    }

    e.base.update();
    e.drawn = hasPixels;
    e.sprite.visible = hasPixels && !this.detailRooms.has(e.name);
  }

  // ------------------------------------------------------------- stats
  private updateStats(range: VisibleRange, bx0: number, by0: number, bx1: number, by1: number) {
    const show = range.roomPx >= 4;
    this.statsRoot.visible = show && session.settings.mapOverlay !== 'none';
    if (!show || !session.api) return;
    const now = Date.now();
    const need: string[] = [];
    for (let x = bx0; x <= bx1; x++) {
      for (let y = by0; y <= by1; y++) {
        const name = xyToRoom(x, y);
        const isVoid = terrainRepo.has(name) && terrainRepo.get(name) === null;
        const c = this.statsSprites.get(name);
        if (isVoid) {
          if (c) c.visible = false;
          continue;
        }
        const st = this.stats.get(name);
        if ((!st || now - st.fetchedAt > STATS_TTL_MS) && !this.pendingStats.has(name)) need.push(name);
        if (c) c.visible = !this.detailRooms.has(name);
        const deco = this.decoSprites.get(name);
        if (deco) deco.sprite.visible = !this.detailRooms.has(name);
      }
    }
    if (need.length) {
      need.forEach((n) => this.pendingStats.add(n));
      // Do not clearTimeout on continuous panning — let batches flush steadily every 120ms
      if (!this.statsTimer) {
        this.statsTimer = setTimeout(() => {
          this.statsTimer = null;
          this.flushStats();
        }, 120);
      }
    }
  }

  private async flushStats() {
    const api = session.api;
    if (!api) return;
    const gen = this.resetGen;
    const rooms = [...this.pendingStats];
    this.pendingStats.clear();
    for (let i = 0; i < rooms.length; i += 100) {
      if (gen !== this.resetGen) return;
      const chunk = rooms.slice(i, i + 100);
      try {
        const statName = session.settings.mapOverlay === 'minerals' ? 'minerals0' : 'owner0';
        const res = await api.mapStats(chunk, statName, session.shard ?? undefined);
        if (gen !== this.resetGen) return;
        Object.assign(this.statsUsers, res.users || {});
        if (res.decorations && typeof res.decorations === 'object') {
          Object.assign(this.statsDecorations, res.decorations);
        }
        const now = Date.now();
        for (const name of chunk) {
          const prev = this.stats.get(name)?.data;
          const incoming = res.stats?.[name] || null;
          // Replace room stats wholesale (matching official client) so omitted fields like `own`,
          // `safeMode`, `sign`, or `novice` are cleared immediately when a room loses control.
          // Preserve only cached `minerals0` when polling `owner0` if the server omits it.
          const data = incoming
            ? statName !== 'minerals0' && prev?.minerals0 !== undefined && incoming.minerals0 === undefined
              ? { ...incoming, minerals0: prev.minerals0 }
              : incoming
            : null;
          this.stats.set(name, { fetchedAt: now, data });
          this.drawStats(name, data);
          this.syncRoomDecorations(name, data?.decorations);
        }
        this.onStatsUpdated?.();
      } catch (e) {
        if (gen !== this.resetGen) return;
        console.warn('[map] map-stats failed', e);
        const isRateLimit = e instanceof ApiError && e.status === 429;
        // On HTTP 429, back off the full TTL (30s) and abort remaining chunks in this batch
        // so we don't hammer the rate-limited endpoint every 5s.
        const retryMark = isRateLimit ? Date.now() : Date.now() - (STATS_TTL_MS - STATS_RETRY_MS);
        const markRooms = isRateLimit ? rooms.slice(i) : chunk;
        for (const name of markRooms) {
          const prev = this.stats.get(name);
          this.stats.set(name, { fetchedAt: retryMark, data: prev ? prev.data : undefined });
        }
        if (isRateLimit) break;
      }
    }
  }

  private lastOverlay = '';

  refreshOverlay() {
    const mode = session.settings.mapOverlay;
    if (mode === this.lastOverlay) return;
    this.lastOverlay = mode;
    if (mode === 'none') {
      this.statsRoot.visible = false;
      return;
    }
    this.stats.forEach((entry, name) => {
      if (mode === 'minerals' && entry.data && entry.data.minerals0 === undefined) {
        entry.fetchedAt = 0;
      }
      if (entry.data !== undefined) {
        this.drawStats(name, entry.data);
      }
    });
  }

  /** Redraws visible room owner badges (e.g. right after the user updates their badge). */
  refreshBadges() {
    this.stats.forEach((entry, name) => {
      if (entry.data?.own) this.drawStats(name, entry.data);
    });
  }

  /** Forces visible rooms to re-fetch `map-stats` (e.g. right after activating/deactivating map skins). */
  invalidateStats() {
    this.stats.forEach((entry) => {
      entry.fetchedAt = 0;
    });
  }

  private syncRoomDecorations(roomName: string, rawList: any[] | undefined) {
    if (!Array.isArray(rawList) || rawList.length === 0) {
      this.decoDesiredSig.delete(roomName);
      this.pendingDecoRooms.delete(roomName);
      const old = this.decoSprites.get(roomName);
      if (old) {
        old.sprite.destroy({ texture: true, baseTexture: true });
        this.decoSprites.delete(roomName);
      }
      return;
    }

    const items: MapDecorationItem[] = [];
    for (const raw of rawList) {
      if (!raw) continue;
      const meta = typeof raw.decoration === 'string' ? this.statsDecorations[raw.decoration] : raw.decoration;
      if (!meta || !meta.type) continue;
      items.push({
        ...(raw.active || {}),
        tiling: meta.tiling,
        decoration: {
          _id: raw._id,
          activatedAt: raw.activatedAt,
          type: meta.type,
          graphics: meta.graphics,
          foregroundUrl: meta.foregroundUrl,
          floorForegroundUrl: meta.floorForegroundUrl,
        },
      });
    }

    if (items.length === 0) {
      this.syncRoomDecorations(roomName, undefined);
      return;
    }

    const sig = rawList
      .map((r) => `${r?._id || ''}:${r?.activatedAt || 0}:${JSON.stringify(r?.active || {})}`)
      .join('|');
    if (this.decoDesiredSig.get(roomName) === sig && (this.decoSprites.has(roomName) || this.pendingDecoRooms.has(roomName))) {
      return;
    }
    this.decoDesiredSig.set(roomName, sig);

    const terrain = terrainRepo.get(roomName);
    if (!terrain) {
      this.pendingDecoRooms.set(roomName, { sig, items });
      return;
    }
    this.pendingDecoRooms.delete(roomName);
    this.renderRoomDecorationSprite(roomName, terrain, sig, items);
  }

  private renderRoomDecorationSprite(roomName: string, terrain: string, sig: string, items: MapDecorationItem[]) {
    const gen = this.resetGen;
    renderMapRoomDecorations(terrain, items)
      .then((canvas) => {
        if (gen !== this.resetGen) return;
        if (this.decoDesiredSig.get(roomName) !== sig) return;
        const old = this.decoSprites.get(roomName);
        if (old) {
          old.sprite.destroy({ texture: true, baseTexture: true });
          this.decoSprites.delete(roomName);
        }
        if (!canvas) return;
        const base = BaseTexture.from(canvas, {
          scaleMode: SCALE_MODES.LINEAR,
          mipmap: MIPMAP_MODES.ON,
        });
        const sprite = new Sprite(new Texture(base));
        const [rx, ry] = roomToXY(roomName);
        sprite.position.set(rx * ROOM_SIZE, ry * ROOM_SIZE);
        sprite.width = ROOM_SIZE;
        sprite.height = ROOM_SIZE;
        sprite.visible = !this.detailRooms.has(roomName);
        this.decorationRoot.addChild(sprite);
        this.decoSprites.set(roomName, { sig, sprite });
      })
      .catch((err) => {
        console.warn('[map] decoration composite failed', roomName, err);
      });
  }

  getRoomStats(room: string): any {
    return this.stats.get(room)?.data || null;
  }

  getUser(id: string): any {
    return this.statsUsers[id];
  }

  private badgeUrl(username: string): string {
    const isSelf =
      Boolean(session.user?.username) &&
      username.trim().toLowerCase() === String(session.user.username).trim().toLowerCase();
    const bust = isSelf && session.badgeVersion > 0 ? `&_v=${session.badgeVersion}` : '';
    return proxify(`${session.server!.url}api/user/badge-svg?username=${encodeURIComponent(username)}&border=1${bust}`);
  }

  private drawStats(name: string, data: any) {
    const old = this.statsSprites.get(name);
    if (old) {
      old.destroy({ children: true });
      this.statsSprites.delete(name);
    }
    if (data === undefined) return;
    if (terrainRepo.has(name) && terrainRepo.get(name) === null) return;
    const [rx, ry] = roomToXY(name);
    const c = new Container();
    c.position.set(rx * ROOM_SIZE, ry * ROOM_SIZE);
    const g = new Graphics();
    c.addChild(g);
    const now = Date.now();
    const R = ROOM_SIZE;
    if (!data) {
      g.beginFill(0x000000, 0.4).drawRect(0, 0, R, R).endFill();
    } else {
      const outOfBorders = (data.status !== 'normal' && !data.safeMode) || (data.openTime && data.openTime > now);
      const prohibited =
        session.worldStatus === 'empty' &&
        (outOfBorders || !!data.own || isHighwayOrCenter(name));
      if (outOfBorders) {
        g.beginFill(0x4d0f0f, 0.5).drawRect(0, 0, R, R).endFill();
      } else if (prohibited) {
        g.beginFill(0xff3232, 0.2).drawRect(0, 0, R, R).endFill();
      } else if (data.novice && data.novice > now) {
        g.beginFill(0x57ff59, 0.1).drawRect(0, 0, R, R).endFill();
      } else if (data.respawnArea && data.respawnArea > now) {
        g.beginFill(0x006eff, 0.15).drawRect(0, 0, R, R).endFill();
      }
      // Safe Mode yellow border is rendered uniformly in WorldView.drawRoomGrid() across both map & detailed rooms
      if (session.settings.mapOverlay === 'minerals') {
        const min = data.minerals0;
        if (min?.type) {
          const mc = MINERAL_COLORS[min.type] || { text: '#cccccc', fill: '#4d4d4d' };
          const dens = Math.max(1, Math.min(4, min.density || 1));
          const rad = (0.14 + (dens - 1) * 0.065) * R;
          const border = (0.025 + (dens - 1) * 0.012) * R;
          g.beginFill(parseInt(mc.fill.slice(1), 16), 0.9)
            .lineStyle(border, parseInt(mc.text.slice(1), 16), 0.95)
            .drawCircle(R / 2, R / 2, rad)
            .endFill();
          g.lineStyle(0);
          const lbl = new BitmapText(min.type, { fontName: FONT_NAME, fontSize: rad * 1.15 });
          lbl.anchor.set(0.5);
          lbl.tint = parseInt(mc.text.slice(1), 16);
          lbl.position.set(R / 2, R / 2);
          c.addChild(lbl);
        }
      } else {
        const own = data.own;
        if (own && own.user) {
          const user = this.statsUsers[own.user];
          if (user?.username) {
            const level = own.level || 0;
            const s = new Sprite(Texture.EMPTY);
            s.name = 'badge';
            s.anchor.set(0.5);
            const size = R * (0.05 * level + 0.2);
            s.visible = false;
            loadBadgeTexture(this.badgeUrl(user.username))
              .then((tex) => {
                if (s.destroyed) return;
                s.texture = tex;
                s.scale.set(size / tex.width);
                s.visible = true;
              })
              .catch(() => {});
            s.position.set(R / 2, R / 2);
            s.alpha = level ? 0.85 : 0.45;
            c.addChild(s);
          }
        }
      }
    }
    c.visible = !this.detailRooms.has(name);
    this.statsRoot.addChild(c);
    this.statsSprites.set(name, c);
  }

  // ------------------------------------------------------------- labels
  private lastLabelFont = 0;
  private lastFourCorners = false;

  private layoutCornerLabels(
    corners: [BitmapText, BitmapText, BitmapText, BitmapText],
    fontSize: number,
    fourCorners: boolean,
  ) {
    // Keep corner room names cleanly inside the Safe Mode yellow border (~2px core + ~4px glow)
    const padX = fontSize * 0.72;
    const padY = fontSize * 0.6;
    const coords: [number, number][] = [
      [padX, padY],
      [ROOM_SIZE - padX, padY],
      [padX, ROOM_SIZE - padY],
      [ROOM_SIZE - padX, ROOM_SIZE - padY],
    ];
    for (let i = 0; i < 4; i++) {
      const t = corners[i];
      t.fontSize = fontSize;
      t.position.set(coords[i][0], coords[i][1]);
      t.visible = i === 0 || fourCorners;
    }
  }

  private updateLabels(range: VisibleRange, bx0: number, by0: number, bx1: number, by1: number) {
    const show = range.roomPx >= 55 && session.settings.showRoomNames;
    this.labelRoot.visible = show;
    if (!show) return;
    const fontSize = Math.max(11, Math.min(15, range.roomPx / 14)) / (range.roomPx / ROOM_SIZE);
    const fourCorners = range.roomPx >= 130;
    const resizeAll =
      !this.lastLabelFont ||
      Math.abs(fontSize - this.lastLabelFont) / this.lastLabelFont > 0.08 ||
      fourCorners !== this.lastFourCorners;
    if (resizeAll) {
      this.lastLabelFont = fontSize;
      this.lastFourCorners = fourCorners;
    }
    const activeFont = this.lastLabelFont;
    const seen = new Set<string>();
    for (let x = bx0; x <= bx1; x++) {
      for (let y = by0; y <= by1; y++) {
        const name = xyToRoom(x, y);
        if (terrainRepo.has(name) && terrainRepo.get(name) === null) continue;
        seen.add(name);
        let entry = this.labels.get(name);
        if (!entry) {
          const root = new Container();
          root.position.set(x * ROOM_SIZE, y * ROOM_SIZE);
          const anchors: [number, number][] = [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ];
          const corners = anchors.map(([ax, ay]) => {
            const bt = new BitmapText(name, { fontName: FONT_NAME, fontSize: activeFont });
            bt.anchor.set(ax, ay);
            bt.alpha = 0.5;
            root.addChild(bt);
            return bt;
          }) as [BitmapText, BitmapText, BitmapText, BitmapText];
          this.layoutCornerLabels(corners, activeFont, fourCorners);
          this.labelRoot.addChild(root);
          entry = { root, corners };
          this.labels.set(name, entry);
        } else if (resizeAll) {
          this.layoutCornerLabels(entry.corners, activeFont, fourCorners);
        }
        entry.root.visible = true;
      }
    }
    this.labels.forEach((entry, name) => {
      if (!seen.has(name)) {
        entry.root.destroy({ children: true });
        this.labels.delete(name);
      }
    });
  }

  /** clears everything (e.g. on shard switch) */
  reset() {
    this.resetGen++;
    clearTimeout(this.statsTimer);
    this.statsTimer = null;
    this.pendingStats.clear();
    this.paintQueue = [];
    this.dirtyMapRooms.clear();
    this.roomMapCache.clear();
    this.detailRooms.clear();
    this.lastSocket = null;
    this.sectors.forEach((sec) => sec.destroy());
    this.sectors.clear();
    this.mapRooms.forEach((e) => {
      e.unsub?.();
      e.sprite.destroy({ texture: true, baseTexture: true });
    });
    this.mapRooms.clear();
    this.statsSprites.forEach((c) => c.destroy({ children: true }));
    this.statsSprites.clear();
    this.decoSprites.forEach((entry) => entry.sprite.destroy({ texture: true, baseTexture: true }));
    this.decoSprites.clear();
    this.pendingDecoRooms.clear();
    this.decoDesiredSig.clear();
    this.stats.clear();
    this.statsUsers = {};
    this.statsDecorations = {};
    this.labels.forEach((entry) => entry.root.destroy({ children: true }));
    this.labels.clear();
  }

  destroy() {
    this.offTerrain?.();
    this.reset();
    this.root.destroy({ children: true });
  }
}

// Terrain colors of the official world map (@screeps/map)
const T_PLAIN = [0x2b, 0x2b, 0x2b];
const T_BORDER = [0x32, 0x32, 0x32];
const T_SWAMP = [0x23, 0x25, 0x13];
const T_WALL = [0x00, 0x00, 0x00];

/** 8x8 rooms painted into one canvas texture (400x400 px, 1px per tile). */
class Sector {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imgBuf: ImageData;
  base: BaseTexture;
  sprite: Sprite;
  painted = new Set<string>();
  lastSeen = 0;
  private dirty = false;

  constructor(public sx: number, public sy: number, nearest: boolean) {
    const px = SECTOR_ROOMS * 50;
    this.canvas = document.createElement('canvas');
    this.canvas.width = px;
    this.canvas.height = px;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false })!;
    this.imgBuf = this.ctx.createImageData(50, 50);
    this.base = BaseTexture.from(this.canvas, {
      scaleMode: nearest ? SCALE_MODES.NEAREST : SCALE_MODES.LINEAR,
      mipmap: nearest ? MIPMAP_MODES.OFF : MIPMAP_MODES.ON,
    });
    this.sprite = new Sprite(new Texture(this.base));
    this.sprite.position.set(sx * SECTOR_ROOMS * ROOM_SIZE, sy * SECTOR_ROOMS * ROOM_SIZE);
    this.sprite.scale.set(ROOM_SIZE / 50);
  }

  setNearest(n: boolean) {
    this.base.scaleMode = n ? SCALE_MODES.NEAREST : SCALE_MODES.LINEAR;
    this.base.mipmap = n ? MIPMAP_MODES.OFF : MIPMAP_MODES.ON;
    this.base.update();
  }

  paint(lx: number, ly: number, terrain: string | null) {
    const name = xyToRoom(this.sx * SECTOR_ROOMS + lx, this.sy * SECTOR_ROOMS + ly);
    this.painted.add(name);
    if (!terrain) return;
    const img = this.imgBuf;
    const d = img.data;
    for (let y = 0; y < 50; y++) {
      for (let x = 0; x < 50; x++) {
        const c = terrain.charCodeAt(y * 50 + x) - 48;
        let col = T_PLAIN;
        if (c & 1) col = T_WALL;
        else if (c & 2) col = T_SWAMP;
        else if (x === 0 || y === 0 || x === 49 || y === 49) col = T_BORDER;
        const i = (y * 50 + x) * 4;
        d[i] = col[0];
        d[i + 1] = col[1];
        d[i + 2] = col[2];
        d[i + 3] = 255;
      }
    }
    this.ctx.putImageData(img, lx * 50, ly * 50);
    if (!this.dirty) {
      this.dirty = true;
      requestAnimationFrame(() => {
        this.dirty = false;
        if (!this.base.destroyed) this.base.update();
      });
    }
  }

  destroy() {
    this.sprite.destroy({ texture: true, baseTexture: true });
  }
}
