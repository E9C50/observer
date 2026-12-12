/**
 * World-map layer: terrain tiles (per-room and 4x4 "zoom2" tiles), simplified room
 * contents (`roomMap2` socket channel), ownership overlay (map-stats) and labels.
 * Rooms that are rendered in full detail are skipped here.
 */
import { Container, Sprite, Texture, Graphics, BitmapText, BitmapFont, BaseTexture, MIPMAP_MODES, SCALE_MODES } from 'pixi.js';
import { terrainRepo } from '../game/terrain';
import { loadBadgeTexture } from './badges';
import { ROOM_SIZE, CELL_SIZE, roomToXY, xyToRoom, isHighway } from '../game/rooms';
import { MINERAL_COLORS } from '../game/format';

function isHighwayOrCenter(name: string) {
  return isHighway(name) || /^[WE]\d*5[NS]\d*5$/.test(name);
}
import { proxify } from '../api/http';
import { session } from '../state/session.svelte';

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
  g: Graphics;
  unsub: (() => void) | null;
  lastWanted: number;
  data: any;
}

interface StatsEntry {
  fetchedAt: number;
  data: any;
}

// Colors of simplified room contents (roomMap2), same as the official map.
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
    { chars: [['A', 'Z'], ['0', '9'], ' .,:-/()#'], resolution: 1, padding: 2 },
  );
}

const SECTOR_ROOMS = 8;
const MAX_SECTORS = 120;
const MAX_MAP_SUBS = 150;

export class MapLayer {
  root = new Container();
  private sectorRoot = new Container();
  private contentRoot = new Container();
  private statsRoot = new Container();
  labelRoot = new Container();
  private sectors = new Map<string, Sector>();
  private dirtyMapRooms = new Set<MapRoomEntry>();
  private paintQueue: { room: string; terrain: string | null }[] = [];
  private offTerrain: (() => void) | null = null;
  private nearest = true;
  private mapRooms = new Map<string, MapRoomEntry>();
  private stats = new Map<string, StatsEntry>();
  private statsUsers: Record<string, any> = {};
  private statsSprites = new Map<string, Container>();
  private labels = new Map<string, BitmapText>();
  private pendingStats = new Set<string>();
  private statsTimer: any = null;
  private frame = 0;
  /** rooms rendered in detail (hidden here) */
  detailRooms = new Set<string>();
  /** rooms known not to exist (tile 404) */
  private worldBounds: { x0: number; y0: number; x1: number; y1: number } | null = null;
  onStatsUpdated: (() => void) | null = null;

  constructor() {
    this.root.addChild(this.sectorRoot, this.contentRoot, this.statsRoot);
    this.offTerrain = terrainRepo.onLoaded((room, t) => {
      this.paintQueue.push({ room, terrain: t });
    });
    ensureFont();
  }

  /** Cooperative per-frame work for terrain sector painting & roomMap2 redraws. */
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
      if (!entry.g.destroyed) this.drawMapRoom(entry);
      if (performance.now() - t0 >= budgetMs) return;
    }
  }

  setWorldBounds(b: { x0: number; y0: number; x1: number; y1: number } | null) {
    this.worldBounds = b;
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
      const cx = range.centerWX / ROOM_SIZE, cy = range.centerWY / ROOM_SIZE;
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
    // ownership overlay
    this.updateStats(range, bx0, by0, bx1, by1);
    // labels
    this.updateLabels(range, bx0, by0, bx1, by1);
  }

  // ------------------------------------------------------------- roomMap2
  private updateMapRooms(range: VisibleRange, bx0: number, by0: number, bx1: number, by1: number) {
    const now = performance.now();
    const socket = session.socket;
    const wantContents = range.roomPx >= 36 && !!socket;
    this.contentRoot.visible = wantContents;
    if (wantContents) {
      const cands: { name: string; d: number }[] = [];
      for (let x = bx0; x <= bx1; x++) {
        for (let y = by0; y <= by1; y++) {
          const name = xyToRoom(x, y);
          if (this.detailRooms.has(name)) continue;
          const cx = (x + 0.5) * ROOM_SIZE - range.centerWX;
          const cy = (y + 0.5) * ROOM_SIZE - range.centerWY;
          cands.push({ name, d: cx * cx + cy * cy });
        }
      }
      cands.sort((a, b) => a.d - b.d);
      for (const { name } of cands.slice(0, MAX_MAP_SUBS)) {
        let e = this.mapRooms.get(name);
        if (!e) {
          const g = new Graphics();
          const [rx, ry] = roomToXY(name);
          g.position.set(rx * ROOM_SIZE, ry * ROOM_SIZE);
          this.contentRoot.addChild(g);
          e = { g, unsub: null, lastWanted: now, data: null };
          const entry = e;
          e.unsub = socket!.subscribe(session.roomMapChannel(name), (data) => {
            entry.data = data;
            this.dirtyMapRooms.add(entry);
          });
          this.mapRooms.set(name, e);
        }
        e.lastWanted = now;
        e.g.visible = true;
      }
    }
    this.mapRooms.forEach((e, name) => {
      const wanted = e.lastWanted === now;
      if (!wanted) e.g.visible = false;
      if (this.detailRooms.has(name)) e.g.visible = false;
      if (!wanted && now - e.lastWanted > 4000) {
        this.dirtyMapRooms.delete(e);
        e.unsub?.();
        e.g.destroy();
        this.mapRooms.delete(name);
      }
    });
  }

  private drawMapRoom(e: MapRoomEntry) {
    const g = e.g;
    if (g.destroyed) return;
    g.clear();
    const data = e.data || {};
    const me = session.userId;
    const C = CELL_SIZE;
    const blocks = (pts: number[][] | undefined, color: number) => {
      if (!pts || !pts.length) return;
      g.beginFill(color, 1);
      for (const p of pts) g.drawRect(p[0] * C, p[1] * C, C, C);
      g.endFill();
    };
    blocks(data.r, MAP_COLORS.road);
    blocks(data.w, MAP_COLORS.wall);
    blocks(data.pb, MAP_COLORS.powerBank);
    blocks(data.p, MAP_COLORS.portal);
    blocks(data.s, MAP_COLORS.source);
    blocks(data.c, MAP_COLORS.controller);
    blocks(data.m, MAP_COLORS.mineral);
    blocks(data.k, MAP_COLORS.keeperLair);
    blocks(data.d, MAP_COLORS.deposit);
    for (const key in data) {
      if (key.length <= 2 && key !== '2' && key !== '3') continue;
      const color = key === me ? MAP_COLORS.my : key === '2' || key === '3' ? MAP_COLORS.npc : hostileColor(key);
      blocks(data[key], color);
    }
  }

  // ------------------------------------------------------------- stats
  private updateStats(range: VisibleRange, bx0: number, by0: number, bx1: number, by1: number) {
    const show = range.roomPx >= 6;
    this.statsRoot.visible = show && session.settings.mapOverlay !== 'none';
    if (!show || !session.api) return;
    const now = Date.now();
    const need: string[] = [];
    for (let x = bx0; x <= bx1; x++) {
      for (let y = by0; y <= by1; y++) {
        const name = xyToRoom(x, y);
        const st = this.stats.get(name);
        if ((!st || now - st.fetchedAt > 120000) && !this.pendingStats.has(name)) need.push(name);
        const c = this.statsSprites.get(name);
        if (c) c.visible = !this.detailRooms.has(name);
      }
    }
    if (need.length) {
      need.forEach((n) => this.pendingStats.add(n));
      clearTimeout(this.statsTimer);
      this.statsTimer = setTimeout(() => this.flushStats(), 150);
    }
  }

  private async flushStats() {
    const api = session.api;
    if (!api) return;
    const rooms = [...this.pendingStats];
    this.pendingStats.clear();
    for (let i = 0; i < rooms.length; i += 100) {
      const chunk = rooms.slice(i, i + 100);
      try {
        const statName = session.settings.mapOverlay === 'minerals' ? 'minerals0' : 'owner0';
        const res = await api.mapStats(chunk, statName, session.shard ?? undefined);
        Object.assign(this.statsUsers, res.users || {});
        const now = Date.now();
        for (const name of chunk) {
          const prev = this.stats.get(name)?.data;
          const incoming = res.stats?.[name] || null;
          const data = prev && incoming ? { ...prev, ...incoming } : incoming;
          this.stats.set(name, { fetchedAt: now, data });
          this.drawStats(name, data);
        }
        this.onStatsUpdated?.();
      } catch (e) {
        console.warn('[map] map-stats failed', e);
        const now = Date.now();
        for (const name of chunk) this.stats.set(name, { fetchedAt: now, data: null });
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
      this.drawStats(name, entry.data);
    });
  }

  getRoomStats(room: string): any {
    return this.stats.get(room)?.data || null;
  }

  getUser(id: string): any {
    return this.statsUsers[id];
  }

  private badgeUrl(username: string): string {
    return proxify(`${session.server!.url}api/user/badge-svg?username=${encodeURIComponent(username)}&border=1`);
  }

  private drawStats(name: string, data: any) {
    const old = this.statsSprites.get(name);
    if (old) {
      old.destroy({ children: true });
      this.statsSprites.delete(name);
    }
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
      if (data.safeMode) {
        g.lineStyle(R / 50, 0xffe800, 0.22).drawRect(R / 100, R / 100, R - R / 50, R - R / 50);
      }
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
            s.alpha = level ? 1 : 0.5;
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

  private updateLabels(range: VisibleRange, bx0: number, by0: number, bx1: number, by1: number) {
    const show = range.roomPx >= 90 && session.settings.showRoomNames;
    this.labelRoot.visible = show;
    if (!show) return;
    const fontSize = Math.max(11, Math.min(15, range.roomPx / 14)) / (range.roomPx / ROOM_SIZE);
    const resizeAll = !this.lastLabelFont || Math.abs(fontSize - this.lastLabelFont) / this.lastLabelFont > 0.08;
    if (resizeAll) this.lastLabelFont = fontSize;
    const activeFont = this.lastLabelFont;
    const seen = new Set<string>();
    for (let x = bx0; x <= bx1; x++) {
      for (let y = by0; y <= by1; y++) {
        const name = xyToRoom(x, y);
        seen.add(name);
        let t = this.labels.get(name);
        if (!t) {
          t = new BitmapText(name, { fontName: FONT_NAME, fontSize: activeFont });
          t.alpha = 0.5;
          t.position.set(x * ROOM_SIZE + activeFont * 0.35, y * ROOM_SIZE + activeFont * 0.2);
          this.labelRoot.addChild(t);
          this.labels.set(name, t);
        } else if (resizeAll) {
          t.fontSize = activeFont;
          t.position.set(x * ROOM_SIZE + activeFont * 0.35, y * ROOM_SIZE + activeFont * 0.2);
        }
        t.visible = true;
      }
    }
    this.labels.forEach((t, name) => {
      if (!seen.has(name)) {
        t.destroy();
        this.labels.delete(name);
      }
    });
  }

  /** clears everything (e.g. on shard switch) */
  reset() {
    this.paintQueue = [];
    this.dirtyMapRooms.clear();
    this.sectors.forEach((sec) => sec.destroy());
    this.sectors.clear();
    this.mapRooms.forEach((e) => {
      e.unsub?.();
      e.g.destroy();
    });
    this.mapRooms.clear();
    this.statsSprites.forEach((c) => c.destroy({ children: true }));
    this.statsSprites.clear();
    this.stats.clear();
    this.labels.forEach((t) => t.destroy());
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
