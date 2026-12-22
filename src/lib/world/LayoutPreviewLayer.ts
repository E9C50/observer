/**
 * Official-icon translucent blueprint renderer for the Room Auto-Layout Planner.
 *
 * Uses the exact bundled official Screeps structure SVGs (`/renderer/*.svg`) and
 * official procedural geometries/proportions from `src/lib/metadata/objects/*.metadata.js`
 * (matching official `CELL_SIZE = 100` & `userOwnerColor = #8fbb93`), composited onto a
 * single crisp 2000×2000 offscreen Canvas2D (40 px/tile) with floating drop shadows,
 * subtle dashed preview tile frames, and adjustable ghost translucency so planned
 * structures look 1:1 like official icons while staying clearly distinguishable from
 * live constructed buildings (only 1 GPU quad per frame, locked 60 FPS).
 */
import { BaseTexture, BLEND_MODES, Container, MIPMAP_MODES, SCALE_MODES, Sprite, Texture } from 'pixi.js';
import { getRenderPath } from '../engine';
import { ROOM_SIZE, roomOrigin } from '../game/rooms';
import type { PlannedBuilding } from '../planner/types';

const TILE_PX = 40;
const CANVAS_PX = TILE_PX * 50; // 2000×2000
const S = TILE_PX / 100; // official CELL_SIZE = 100 -> 0.4 px/unit

// Official Screeps owned-structure outline color (from _all.metadata.js userOwnerColor=true)
const PLAYER_COLOR = '#8fbb93';
const BLUEPRINT_CELL = 'rgba(110, 216, 255, 0.28)';

const OFFICIAL_SVGS = [
  'extension',
  'extension-border50',
  'extension-border100',
  'extension-border200',
  'tower-base',
  'tower-rotatable',
  'storage',
  'storage-border',
  'terminal',
  'terminal-border',
  'terminal-arrows',
  'lab',
  'lab-mineral',
  'link',
  'link-border',
  'factory',
  'factory-border',
  'factory-highlight',
  'factory-lvl0',
  'nuker',
  'nuker-border',
  'extractor',
  'constructedWall',
] as const;

type OfficialSvgName = (typeof OFFICIAL_SVGS)[number];

// Official z-index order from src/lib/metadata/objects/*.metadata.js
const STRUCTURE_Z: Record<PlannedBuilding['type'], number> = {
  road: -1,
  constructedWall: 0,
  extractor: 0,
  container: 4,
  extension: 7,
  storage: 7,
  factory: 7,
  nuker: 7,
  link: 9,
  observer: 10,
  powerSpawn: 12,
  spawn: 12,
  tower: 12,
  lab: 15,
  terminal: 16,
  rampart: 20,
};

// Shared SVG image & multiplicative-tint bitmap cache across instances
const svgImages = new Map<string, HTMLImageElement>();
const tintedBitmaps = new Map<string, HTMLCanvasElement>();
const readyListeners = new Set<() => void>();
let preloadStarted = false;
let pendingLoads = 0;

function ensurePreload() {
  if (preloadStarted) return;
  preloadStarted = true;
  for (const name of OFFICIAL_SVGS) {
    const img = new Image();
    pendingLoads++;
    const done = () => {
      pendingLoads = Math.max(0, pendingLoads - 1);
      if (pendingLoads === 0) {
        for (const cb of readyListeners) cb();
      }
    };
    img.onload = done;
    img.onerror = done;
    img.src = `/renderer/${name}.svg`;
    svgImages.set(name, img);
  }
}

function isSvgLoaded(img: HTMLImageElement | undefined): img is HTMLImageElement {
  return !!img && img.complete && img.naturalWidth > 0;
}

/**
 * Returns a crisp cached bitmap for an official SVG, optionally tinted via exact
 * PIXI-equivalent multiplicative tinting (`multiply` + `destination-in` alpha preserve).
 */
function getOfficialSprite(
  name: OfficialSvgName,
  cachePx: number,
  tint?: string,
): HTMLImageElement | HTMLCanvasElement | null {
  ensurePreload();
  const img = svgImages.get(name);
  if (!isSvgLoaded(img)) return null;
  if (!tint) return img;

  const key = `${name}|${cachePx}|${tint}`;
  const hit = tintedBitmaps.get(key);
  if (hit) return hit;

  const c = document.createElement('canvas');
  c.width = cachePx;
  c.height = cachePx;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, cachePx, cachePx);
  g.globalCompositeOperation = 'source-over';
  g.drawImage(img, 0, 0, cachePx, cachePx);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = tint;
  g.fillRect(0, 0, cachePx, cachePx);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(img, 0, 0, cachePx, cachePx);
  g.globalCompositeOperation = 'source-over';

  tintedBitmaps.set(key, c);
  return c;
}

function setFloatShadow(ctx: CanvasRenderingContext2D) {
  ctx.shadowColor = 'rgba(0, 4, 12, 0.88)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 3;
}

function clearShadow(ctx: CanvasRenderingContext2D) {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

function drawCenteredSprite(
  ctx: CanvasRenderingContext2D,
  name: OfficialSvgName,
  cx: number,
  cy: number,
  worldW: number,
  worldH: number,
  tint?: string,
  withShadow = false,
) {
  const dw = worldW * S;
  const dh = worldH * S;
  const cachePx = worldW >= 250 ? 240 : worldW >= 150 ? 160 : 96;
  const bmp = getOfficialSprite(name, cachePx, tint);
  if (!bmp) return false;
  if (withShadow) setFloatShadow(ctx);
  else clearShadow(ctx);
  ctx.drawImage(bmp, cx - dw / 2, cy - dh / 2, dw, dh);
  if (withShadow) clearShadow(ctx);
  return true;
}

function drawBlueprintCellFrame(ctx: CanvasRenderingContext2D, x: number, y: number, color = BLUEPRINT_CELL) {
  const pad = 2;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(x * TILE_PX + pad, y * TILE_PX + pad, TILE_PX - pad * 2, TILE_PX - pad * 2);
  ctx.restore();
}

/**
 * Official Screeps roads (`src/lib/engine/lib/processors/road.js`):
 * Exact width `0.30 * TILE_PX` (`r = 0.15 * TILE_PX`), round joint caps on every
 * bend/endpoint/8-way intersection, flat on the terrain (no floating bridge shadow),
 * and ambient-matched `#8a8a8a` color (blending to official `#666` over dark floor).
 *
 * Uses a single round-capped stroke path instead of mixed-winding filled quads so
 * NE/NW/orthogonal intersections never cancel out or punch winding holes.
 */
function drawOfficialRoads(ctx: CanvasRenderingContext2D, roads: PlannedBuilding[]) {
  if (!roads.length) return;
  const grid = new Uint8Array(2500);
  for (const r of roads) {
    if (r.x >= 0 && r.x < 50 && r.y >= 0 && r.y < 50) grid[r.y * 50 + r.x] = 1;
  }

  ctx.save();
  clearShadow(ctx);
  ctx.strokeStyle = '#8a8a8a';
  ctx.lineWidth = 0.3 * TILE_PX; // exact official r = 0.15 * CELL_SIZE (diameter = 0.30)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  for (let y = 0; y < 50; y++) {
    const row = y * 50;
    for (let x = 0; x < 50; x++) {
      if (!grid[row + x]) continue;
      const cx = (x + 0.5) * TILE_PX;
      const cy = (y + 0.5) * TILE_PX;
      let connected = false;

      // Emit each undirected 8-neighbor edge once (NW, N, NE, W)
      if (x > 0 && y > 0 && grid[row - 50 + x - 1]) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx - TILE_PX, cy - TILE_PX);
        connected = true;
      }
      if (y > 0 && grid[row - 50 + x]) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx, cy - TILE_PX);
        connected = true;
      }
      if (x < 49 && y > 0 && grid[row - 50 + x + 1]) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + TILE_PX, cy - TILE_PX);
        connected = true;
      }
      if (x > 0 && grid[row + x - 1]) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx - TILE_PX, cy);
        connected = true;
      }

      // Check remaining 4 directions only to detect isolated single-tile road nodes
      if (
        !connected &&
        !(x < 49 && grid[row + x + 1]) &&
        !(x > 0 && y < 49 && grid[row + 50 + x - 1]) &&
        !(y < 49 && grid[row + 50 + x]) &&
        !(x < 49 && y < 49 && grid[row + 50 + x + 1])
      ) {
        // Zero-length segment with round lineCap draws an exact circle of radius 0.15 * TILE_PX
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + 0.01, cy);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Official Screeps constructedWalls (`src/lib/engine/lib/pathHelper.js` + `terrain.js` + `constructedWall.svg`):
 * Exact 0.5-cell organic rounded path with `paint-order: stroke` (`#000` width 10 outer crease
 * + `#111` fill covering internal seams) overlaid with official `constructedWall.svg` brick lines.
 */
function drawOfficialWalls(ctx: CanvasRenderingContext2D, walls: PlannedBuilding[]) {
  if (!walls.length) return;
  const { result: wallPath } = getRenderPath({ ROOM_SIZE: 50 }, [walls], () => true, '', false);
  if (typeof wallPath !== 'string' || !wallPath) return;

  const p2d = new Path2D(wallPath);
  ctx.save();
  ctx.scale(S, S);

  // paint-order: stroke -> stroke first (#000 width 10) with soft floating drop shadow, then fill (#111) on top
  setFloatShadow(ctx);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 10;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke(p2d);

  clearShadow(ctx);
  ctx.fillStyle = '#111111';
  ctx.fill(p2d);
  ctx.restore();

  // Official `constructedWall.svg` masonry seams on each tile
  ctx.save();
  for (const w of walls) {
    const cx = (w.x + 0.5) * TILE_PX;
    const cy = (w.y + 0.5) * TILE_PX;
    drawCenteredSprite(ctx, 'constructedWall', cx, cy, 100, 100, undefined, false);
  }
  ctx.restore();
}

/**
 * Official Screeps private green ramparts (`src/lib/engine/lib/pathHelper.js` + `terrain.js` + `terrainGpu.js`):
 * Uses the exact official C1-continuous `0.5`-cell rounded SVG path (`getRenderPath`) with
 * `paint-order: stroke` (`#44ff44` width 25 outer glow rim, then opaque `#105010` fill covering
 * all internal shared subpath edges) onto a dedicated `BLEND_MODES.ADD` sprite (`alpha ~ 0.40`).
 */
function drawOfficialRamparts(ctx: CanvasRenderingContext2D, ramparts: PlannedBuilding[]): boolean {
  ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
  if (!ramparts.length) return false;
  const { result: rampartPath } = getRenderPath({ ROOM_SIZE: 50 }, [ramparts], () => true, '', false);
  if (typeof rampartPath !== 'string' || !rampartPath) return false;

  const p2d = new Path2D(rampartPath);
  ctx.save();
  ctx.scale(S, S);
  // Official paint-order: stroke — stroke first, then fill on top to cleanly cover internal subpath seams
  ctx.strokeStyle = '#44ff44';
  ctx.lineWidth = 25;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke(p2d);

  ctx.fillStyle = '#105010';
  ctx.fill(p2d);
  ctx.restore();
  return true;
}

function drawOfficialStructure(ctx: CanvasRenderingContext2D, b: PlannedBuilding, maxRcl: number) {
  const cx = (b.x + 0.5) * TILE_PX;
  const cy = (b.y + 0.5) * TILE_PX;

  ctx.save();
  switch (b.type) {
    case 'spawn': {
      // Exact official spawn.metadata.js: r=70 #cccccc, r=59 #181818, r=38 #555555 + #ffe56d energy core
      setFloatShadow(ctx);
      ctx.beginPath();
      ctx.arc(cx, cy, 70 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#cccccc';
      ctx.fill();

      clearShadow(ctx);
      ctx.beginPath();
      ctx.arc(cx, cy, 59 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#181818';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, 38 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe56d';
      ctx.fill();
      break;
    }

    case 'extension': {
      // Exact official extension.metadata.js (scales with RCL: <=6 -> 50/68, 7 -> 100/80, 8 -> 200/100)
      const borderSvg: OfficialSvgName =
        maxRcl >= 8 ? 'extension-border200' : maxRcl === 7 ? 'extension-border100' : 'extension-border50';
      const innerSize = maxRcl >= 8 ? 100 : maxRcl === 7 ? 80 : 68;
      drawCenteredSprite(ctx, borderSvg, cx, cy, 100, 100, PLAYER_COLOR, true);
      drawCenteredSprite(ctx, 'extension', cx, cy, innerSize, innerSize, undefined, false);
      break;
    }

    case 'tower': {
      // Exact official tower.metadata.js: tower-base (200x200 tinted) + tower-rotatable (115x115, pivot.y=32)
      drawCenteredSprite(ctx, 'tower-base', cx, cy, 200, 200, PLAYER_COLOR, true);
      const rot = getOfficialSprite('tower-rotatable', 128);
      if (rot) {
        ctx.save();
        ctx.translate(cx, cy);
        // Official tower-rotatable.svg barrel points +Y; -135 deg rotates barrel to classic NE angle
        ctx.rotate(-Math.PI * 0.75);
        ctx.drawImage(rot, -57.5 * S, -32 * S, 115 * S, 115 * S);
        ctx.restore();
      }
      break;
    }

    case 'storage': {
      // Exact official storage.metadata.js: storage-border (200x200 tinted) + storage (200x200)
      drawCenteredSprite(ctx, 'storage-border', cx, cy, 200, 200, PLAYER_COLOR, true);
      drawCenteredSprite(ctx, 'storage', cx, cy, 200, 200, undefined, false);
      break;
    }

    case 'terminal': {
      // Exact official terminal.metadata.js: border + base + arrows (all 200x200)
      drawCenteredSprite(ctx, 'terminal-border', cx, cy, 200, 200, PLAYER_COLOR, true);
      drawCenteredSprite(ctx, 'terminal', cx, cy, 200, 200, undefined, false);
      drawCenteredSprite(ctx, 'terminal-arrows', cx, cy, 200, 200, undefined, false);
      break;
    }

    case 'lab': {
      // Exact official lab.metadata.js: lab (200x200 tinted) + lab-mineral (128*0.6875=88, anchor(0.5,1), y=+25, tint #777)
      drawCenteredSprite(ctx, 'lab', cx, cy, 200, 200, PLAYER_COLOR, true);
      const min = getOfficialSprite('lab-mineral', 96, '#777777');
      if (min) {
        const sz = 88 * S;
        ctx.drawImage(min, cx - sz / 2, cy + 25 * S - sz, sz, sz);
      }
      break;
    }

    case 'link': {
      // Exact official link.metadata.js: link-border (100x100 tinted) + link (100x100)
      drawCenteredSprite(ctx, 'link-border', cx, cy, 100, 100, PLAYER_COLOR, true);
      drawCenteredSprite(ctx, 'link', cx, cy, 100, 100, undefined, false);
      break;
    }

    case 'factory': {
      // Exact official factory.metadata.js: border + factory + highlight(0.4) + lvl0 + 50x50 inner container (#555)
      drawCenteredSprite(ctx, 'factory-border', cx, cy, 200, 200, PLAYER_COLOR, true);
      drawCenteredSprite(ctx, 'factory', cx, cy, 200, 200, undefined, false);
      const prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = prevAlpha * 0.4;
      drawCenteredSprite(ctx, 'factory-highlight', cx, cy, 200, 200, undefined, false);
      ctx.globalAlpha = prevAlpha;
      drawCenteredSprite(ctx, 'factory-lvl0', cx, cy, 200, 200, undefined, false);
      const cs = 50 * S;
      ctx.fillStyle = '#555555';
      ctx.fillRect(cx - cs / 2, cy - cs / 2, cs, cs);
      break;
    }

    case 'observer': {
      // Exact official observer.metadata.js: ellipse(45,40) fill #111 stroke 5 playerColor + eye r=20 playerColor
      setFloatShadow(ctx);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 45 * S, 40 * S, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#111111';
      ctx.fill();
      clearShadow(ctx);
      ctx.lineWidth = 5 * S;
      ctx.strokeStyle = PLAYER_COLOR;
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(cx + 15 * S, cy, 20 * S, 20 * S, 0, 0, Math.PI * 2);
      ctx.fillStyle = PLAYER_COLOR;
      ctx.fill();
      break;
    }

    case 'powerSpawn': {
      // Exact official powerSpawn.metadata.js: r=75 (#222, stroke #ccc w=7), r=68 (#222, stroke #f41f33 w=10), r=59 #181818, r=38 #555555
      setFloatShadow(ctx);
      ctx.beginPath();
      ctx.arc(cx, cy, 75 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#222222';
      ctx.fill();
      clearShadow(ctx);
      ctx.lineWidth = 7 * S;
      ctx.strokeStyle = '#cccccc';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 68 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#222222';
      ctx.fill();
      ctx.lineWidth = 10 * S;
      ctx.strokeStyle = '#f41f33';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 59 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#181818';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, 38 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#555555';
      ctx.fill();
      break;
    }

    case 'nuker': {
      // Exact official nuker.metadata.js: nuker-border + nuker (300x300, y = -40)
      drawCenteredSprite(ctx, 'nuker-border', cx, cy - 40 * S, 300, 300, PLAYER_COLOR, true);
      drawCenteredSprite(ctx, 'nuker', cx, cy - 40 * S, 300, 300, undefined, false);
      break;
    }

    case 'extractor': {
      // Exact official extractor.metadata.js: extractor (200x200 tinted)
      drawCenteredSprite(ctx, 'extractor', cx, cy, 200, 200, PLAYER_COLOR, true);
      break;
    }

    case 'container': {
      // Exact official container.metadata.js: outer 60x70 #181818, inner 40x50 #555555
      setFloatShadow(ctx);
      ctx.fillStyle = '#181818';
      ctx.fillRect(cx - 30 * S, cy - 35 * S, 60 * S, 70 * S);
      clearShadow(ctx);
      ctx.fillStyle = '#555555';
      ctx.fillRect(cx - 20 * S, cy - 25 * S, 40 * S, 50 * S);
      break;
    }

    default:
      break;
  }
  ctx.restore();
}

function drawWallConflicts(ctx: CanvasRenderingContext2D, conflicts: PlannedBuilding[]) {
  if (!conflicts.length) return;
  const T = TILE_PX;
  ctx.save();
  for (const b of conflicts) {
    const x0 = b.x * T + 2;
    const y0 = b.y * T + 2;
    const s = T - 4;
    ctx.fillStyle = 'rgba(255, 68, 84, 0.28)';
    ctx.fillRect(x0, y0, s, s);
    ctx.strokeStyle = 'rgba(255, 92, 106, 0.95)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, s, s);
    ctx.beginPath();
    ctx.moveTo(x0 + 7, y0 + 7);
    ctx.lineTo(x0 + s - 7, y0 + s - 7);
    ctx.moveTo(x0 + s - 7, y0 + 7);
    ctx.lineTo(x0 + 7, y0 + s - 7);
    ctx.stroke();
  }
  ctx.restore();
}

export class LayoutPreviewLayer {
  root = new Container();
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: BaseTexture;
  private sprite: Sprite;
  private rampartCanvas: HTMLCanvasElement;
  private rampartCtx: CanvasRenderingContext2D;
  private rampartBase: BaseTexture;
  private rampartSprite: Sprite;
  private currentRoom = '';
  private lastArgs: { roomName: string; buildings: PlannedBuilding[]; maxRcl: number; opacity: number } | null = null;
  private readonly onAssetsReady: () => void;

  constructor() {
    ensurePreload();
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_PX;
    this.canvas.height = CANVAS_PX;
    this.ctx = this.canvas.getContext('2d')!;
    this.base = BaseTexture.from(this.canvas, {
      scaleMode: SCALE_MODES.LINEAR,
      mipmap: MIPMAP_MODES.ON,
    });
    this.sprite = new Sprite(new Texture(this.base));
    this.sprite.width = ROOM_SIZE;
    this.sprite.height = ROOM_SIZE;
    this.sprite.visible = false;
    this.sprite.alpha = 0.62;

    // Dedicated additive-blended rampart canvas matching official `effectsLayer` (`BLEND_MODES.ADD`, `alpha ~ 0.40`)
    this.rampartCanvas = document.createElement('canvas');
    this.rampartCanvas.width = CANVAS_PX;
    this.rampartCanvas.height = CANVAS_PX;
    this.rampartCtx = this.rampartCanvas.getContext('2d')!;
    this.rampartBase = BaseTexture.from(this.rampartCanvas, {
      scaleMode: SCALE_MODES.LINEAR,
      mipmap: MIPMAP_MODES.ON,
    });
    this.rampartSprite = new Sprite(new Texture(this.rampartBase));
    this.rampartSprite.width = ROOM_SIZE;
    this.rampartSprite.height = ROOM_SIZE;
    this.rampartSprite.blendMode = BLEND_MODES.ADD;
    this.rampartSprite.visible = false;
    this.rampartSprite.alpha = 0.4;

    this.root.addChild(this.sprite, this.rampartSprite);

    this.onAssetsReady = () => {
      if (this.lastArgs && (this.sprite.visible || this.rampartSprite.visible)) {
        const a = this.lastArgs;
        this.render(a.roomName, a.buildings, a.maxRcl, a.opacity);
      }
    };
    readyListeners.add(this.onAssetsReady);
  }

  setOpacity(alpha: number) {
    const clamped = Math.max(0.15, Math.min(0.95, alpha));
    this.sprite.alpha = clamped;
    // Scale additive rampart intensity proportionally (0.62 -> 0.40 matching official alpha 0.4)
    this.rampartSprite.alpha = Math.min(0.6, clamped * 0.65);
    if (this.lastArgs) this.lastArgs.opacity = clamped;
  }

  clear() {
    this.currentRoom = '';
    this.lastArgs = null;
    this.sprite.visible = false;
    this.rampartSprite.visible = false;
    this.ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
    this.rampartCtx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
  }

  render(roomName: string, buildings: PlannedBuilding[], maxRcl = 8, opacity = 0.62) {
    ensurePreload();
    this.currentRoom = roomName;
    this.lastArgs = { roomName, buildings, maxRcl, opacity };
    const [ox, oy] = roomOrigin(roomName);
    this.sprite.position.set(ox, oy);
    this.rampartSprite.position.set(ox, oy);
    this.setOpacity(opacity);

    const ctx = this.ctx;
    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);

    const visible = buildings.filter((b) => b.rcl === undefined || b.rcl <= maxRcl);
    if (!visible.length) {
      this.sprite.visible = false;
      this.rampartSprite.visible = false;
      this.base.update();
      return;
    }

    const roads: PlannedBuilding[] = [];
    const walls: PlannedBuilding[] = [];
    const structs: PlannedBuilding[] = [];
    const ramparts: PlannedBuilding[] = [];
    const conflicts: PlannedBuilding[] = [];

    for (const b of visible) {
      if (b.onWall) conflicts.push(b);
      if (b.type === 'road') roads.push(b);
      else if (b.type === 'rampart') ramparts.push(b);
      else if (b.type === 'constructedWall') walls.push(b);
      else structs.push(b);
    }

    // Sort non-road/non-wall/non-rampart structures by official Screeps zIndex
    structs.sort((a, b) => (STRUCTURE_Z[a.type] ?? 7) - (STRUCTURE_Z[b.type] ?? 7));

    // 1. Official connected roads (bottom-most, zIndex -1)
    drawOfficialRoads(ctx, roads);

    // 2. Subtle dashed preview slot outline beneath planned non-road/non-wall structures
    const slotSeen = new Set<number>();
    for (const b of structs) {
      const idx = b.y * 50 + b.x;
      if (slotSeen.has(idx)) continue;
      slotSeen.add(idx);
      drawBlueprintCellFrame(ctx, b.x, b.y);
    }

    // 3. Official connected constructed walls (zIndex 0)
    drawOfficialWalls(ctx, walls);

    // 4. Official structure icons in official z-order with floating drop shadows
    for (const s of structs) drawOfficialStructure(ctx, s, maxRcl);

    // 5. Wall conflict markers on top of normal layer
    drawWallConflicts(ctx, conflicts);

    this.base.update();
    this.sprite.visible = roads.length > 0 || walls.length > 0 || structs.length > 0 || conflicts.length > 0;

    // 6. Official additive-blended connected green ramparts (`effectsLayer` style)
    const hasRamparts = drawOfficialRamparts(this.rampartCtx, ramparts);
    if (hasRamparts) this.rampartBase.update();
    this.rampartSprite.visible = hasRamparts;
  }

  get room(): string {
    return this.currentRoom;
  }

  destroy() {
    readyListeners.delete(this.onAssetsReady);
    this.sprite.destroy({ texture: true, baseTexture: true });
    this.rampartSprite.destroy({ texture: true, baseTexture: true });
    this.root.destroy({ children: true });
  }
}
