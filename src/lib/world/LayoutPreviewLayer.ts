/**
 * Translucent, shadowed blueprint/hologram renderer for the Room Auto-Layout Planner.
 *
 * Composites all planned structures for the active center room onto a single crisp
 * 2000×2000 offscreen Canvas2D (40 px/tile) with floating drop shadows, dashed
 * schematic cell frames, connected dashed blueprint roads, translucent rampart shields,
 * and iconic Screeps structure silhouettes — clearly distinguishable from real built
 * structures and costing only 1 GPU quad per frame (locked 60 FPS).
 */
import { BaseTexture, Container, MIPMAP_MODES, SCALE_MODES, Sprite, Texture } from 'pixi.js';
import { ROOM_SIZE, roomOrigin } from '../game/rooms';
import type { PlannedBuilding } from '../planner/types';

const TILE_PX = 40;
const CANVAS_PX = TILE_PX * 50; // 2000x2000

const BLUEPRINT_STROKE = 'rgba(104, 216, 255, 0.88)';
const BLUEPRINT_CELL = 'rgba(104, 216, 255, 0.28)';

function drawRegularPoly(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, sides: number, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i * Math.PI * 2) / sides;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawBlueprintCellFrame(ctx: CanvasRenderingContext2D, x: number, y: number, color = BLUEPRINT_CELL) {
  const pad = 2.5;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(x * TILE_PX + pad, y * TILE_PX + pad, TILE_PX - pad * 2, TILE_PX - pad * 2);
  ctx.restore();
}

function drawBlueprintStructure(ctx: CanvasRenderingContext2D, b: PlannedBuilding) {
  const cx = (b.x + 0.5) * TILE_PX;
  const cy = (b.y + 0.5) * TILE_PX;
  const T = TILE_PX;

  ctx.save();
  // Floating blueprint shadow so preview stands apart from real built structures
  ctx.shadowColor = 'rgba(0, 6, 18, 0.85)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetX = 1.5;
  ctx.shadowOffsetY = 2.5;

  switch (b.type) {
    case 'spawn': {
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(38, 60, 88, 0.72)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#7ce4ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 226, 108, 0.72)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(255, 245, 190, 0.9)';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 32, 48, 0.85)';
      ctx.fill();
      break;
    }

    case 'extension': {
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(42, 62, 84, 0.72)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#7ce4ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.17, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 229, 109, 0.82)';
      ctx.fill();
      break;
    }

    case 'tower': {
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.39, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(34, 52, 76, 0.78)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#6ad8ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // Turret barrel pointing NE (classic blueprint pose)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-Math.PI / 4);
      drawRoundedRect(ctx, -T * 0.1, -T * 0.44, T * 0.2, T * 0.34, 3);
      ctx.fillStyle = 'rgba(170, 232, 255, 0.85)';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.21, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 210, 96, 0.76)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#d4f6ff';
      ctx.stroke();
      break;
    }

    case 'storage': {
      drawRoundedRect(ctx, cx - T * 0.36, cy - T * 0.42, T * 0.72, T * 0.84, 6);
      ctx.fillStyle = 'rgba(34, 54, 78, 0.78)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#6ad8ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      drawRoundedRect(ctx, cx - T * 0.22, cy - T * 0.26, T * 0.44, T * 0.52, 3);
      ctx.fillStyle = 'rgba(255, 224, 106, 0.72)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 246, 200, 0.8)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      break;
    }

    case 'terminal': {
      drawRegularPoly(ctx, cx, cy, T * 0.44, 8, Math.PI / 8);
      ctx.fillStyle = 'rgba(36, 56, 86, 0.8)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#75dfff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      drawRegularPoly(ctx, cx, cy, T * 0.26, 4, 0);
      ctx.fillStyle = 'rgba(148, 228, 255, 0.82)';
      ctx.fill();
      drawRegularPoly(ctx, cx, cy, T * 0.13, 4, 0);
      ctx.fillStyle = 'rgba(255, 226, 112, 0.9)';
      ctx.fill();
      break;
    }

    case 'lab': {
      // Flask body
      ctx.beginPath();
      ctx.arc(cx, cy - T * 0.04, T * 0.33, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(36, 54, 82, 0.78)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#78e0ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // Flat base bar
      drawRoundedRect(ctx, cx - T * 0.28, cy + T * 0.22, T * 0.56, T * 0.14, 2);
      ctx.fillStyle = 'rgba(130, 218, 255, 0.85)';
      ctx.fill();
      // Inner reagent chamber
      ctx.beginPath();
      ctx.arc(cx, cy - T * 0.04, T * 0.18, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(182, 146, 255, 0.78)';
      ctx.fill();
      break;
    }

    case 'link': {
      drawRegularPoly(ctx, cx, cy, T * 0.38, 4, 0);
      ctx.fillStyle = 'rgba(36, 58, 88, 0.78)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#75e2ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      drawRegularPoly(ctx, cx, cy, T * 0.21, 4, 0);
      ctx.fillStyle = 'rgba(255, 226, 108, 0.82)';
      ctx.fill();
      break;
    }

    case 'factory': {
      drawRegularPoly(ctx, cx, cy, T * 0.42, 6, 0);
      ctx.fillStyle = 'rgba(42, 58, 86, 0.78)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#84e4ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.22, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 212, 128, 0.88)';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.1, 0, Math.PI * 2);
      ctx.fillStyle = '#c8f2ff';
      ctx.fill();
      break;
    }

    case 'observer': {
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(26, 46, 74, 0.78)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#6ad8ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(cx + T * 0.08, cy - T * 0.06, T * 0.15, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(130, 232, 255, 0.9)';
      ctx.fill();
      break;
    }

    case 'powerSpawn': {
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 30, 48, 0.8)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#ff6b81';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 76, 102, 0.8)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 229, 109, 0.9)';
      ctx.fill();
      break;
    }

    case 'nuker': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - T * 0.44);
      ctx.lineTo(cx + T * 0.34, cy + T * 0.38);
      ctx.lineTo(cx - T * 0.34, cy + T * 0.38);
      ctx.closePath();
      ctx.fillStyle = 'rgba(42, 54, 80, 0.8)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#7ce4ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      ctx.moveTo(cx, cy - T * 0.2);
      ctx.lineTo(cx + T * 0.16, cy + T * 0.2);
      ctx.lineTo(cx - T * 0.16, cy + T * 0.2);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 198, 92, 0.85)';
      ctx.fill();
      break;
    }

    case 'extractor': {
      ctx.beginPath();
      ctx.arc(cx, cy, T * 0.42, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(110, 240, 175, 0.9)';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }

    case 'container': {
      drawRoundedRect(ctx, cx - T * 0.26, cy - T * 0.32, T * 0.52, T * 0.64, 3);
      ctx.fillStyle = 'rgba(40, 56, 76, 0.78)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#7ce4ff';
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      drawRoundedRect(ctx, cx - T * 0.16, cy - T * 0.2, T * 0.32, T * 0.4, 2);
      ctx.fillStyle = 'rgba(255, 224, 118, 0.62)';
      ctx.fill();
      break;
    }

    case 'constructedWall': {
      const pad = 3;
      drawRoundedRect(ctx, b.x * T + pad, b.y * T + pad, T - pad * 2, T - pad * 2, 4);
      ctx.fillStyle = 'rgba(26, 36, 56, 0.72)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = BLUEPRINT_STROKE;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Diagonal schematic hatch
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(104, 216, 255, 0.35)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(b.x * T + 7, b.y * T + T - 7);
      ctx.lineTo(b.x * T + T - 7, b.y * T + 7);
      ctx.moveTo(b.x * T + 7, b.y * T + T * 0.5);
      ctx.lineTo(b.x * T + T * 0.5, b.y * T + 7);
      ctx.moveTo(b.x * T + T * 0.5, b.y * T + T - 7);
      ctx.lineTo(b.x * T + T - 7, b.y * T + T * 0.5);
      ctx.stroke();
      break;
    }

    default:
      break;
  }

  ctx.restore();
}

function drawBlueprintRoads(ctx: CanvasRenderingContext2D, roads: PlannedBuilding[]) {
  if (!roads.length) return;
  const grid = new Uint8Array(2500);
  for (const r of roads) grid[r.y * 50 + r.x] = 1;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 8, 22, 0.65)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 1.5;

  // Connected dashed blueprint road lines (distinct from built solid gray roads)
  ctx.strokeStyle = 'rgba(130, 216, 255, 0.62)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  for (const r of roads) {
    const cx = (r.x + 0.5) * TILE_PX;
    const cy = (r.y + 0.5) * TILE_PX;
    const dirs = [
      [1, 0],
      [0, 1],
      [1, 1],
      [-1, 1],
    ];
    for (const [dx, dy] of dirs) {
      const nx = r.x + dx;
      const ny = r.y + dy;
      if (nx < 0 || nx > 49 || ny < 0 || ny > 49) continue;
      if (!grid[ny * 50 + nx]) continue;
      ctx.moveTo(cx, cy);
      ctx.lineTo((nx + 0.5) * TILE_PX, (ny + 0.5) * TILE_PX);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Subtle translucent ring nodes at each planned road tile
  ctx.fillStyle = 'rgba(130, 216, 255, 0.34)';
  ctx.strokeStyle = 'rgba(170, 232, 255, 0.75)';
  ctx.lineWidth = 1.3;
  for (const r of roads) {
    const cx = (r.x + 0.5) * TILE_PX;
    const cy = (r.y + 0.5) * TILE_PX;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawBlueprintRamparts(ctx: CanvasRenderingContext2D, ramparts: PlannedBuilding[]) {
  if (!ramparts.length) return;
  const T = TILE_PX;
  ctx.save();
  for (const r of ramparts) {
    const x0 = r.x * T + 2;
    const y0 = r.y * T + 2;
    const s = T - 4;
    // Translucent emerald-cyan shield glow
    drawRoundedRect(ctx, x0, y0, s, s, 5);
    ctx.fillStyle = 'rgba(78, 240, 178, 0.2)';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = 'rgba(96, 255, 194, 0.82)';
    ctx.setLineDash([5, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Corner blueprint brackets
    const b = 6;
    ctx.strokeStyle = 'rgba(166, 255, 224, 0.92)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + b);
    ctx.lineTo(x0, y0);
    ctx.lineTo(x0 + b, y0);
    ctx.moveTo(x0 + s - b, y0);
    ctx.lineTo(x0 + s, y0);
    ctx.lineTo(x0 + s, y0 + b);
    ctx.moveTo(x0, y0 + s - b);
    ctx.lineTo(x0, y0 + s);
    ctx.lineTo(x0 + b, y0 + s);
    ctx.moveTo(x0 + s - b, y0 + s);
    ctx.lineTo(x0 + s, y0 + s);
    ctx.lineTo(x0 + s, y0 + s - b);
    ctx.stroke();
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
    ctx.fillStyle = 'rgba(255, 68, 84, 0.25)';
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
  private currentRoom = '';

  constructor() {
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
    this.root.addChild(this.sprite);
  }

  setOpacity(alpha: number) {
    this.sprite.alpha = Math.max(0.15, Math.min(0.95, alpha));
  }

  clear() {
    this.currentRoom = '';
    this.sprite.visible = false;
    this.ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
  }

  render(roomName: string, buildings: PlannedBuilding[], maxRcl = 8, opacity = 0.62) {
    this.currentRoom = roomName;
    const [ox, oy] = roomOrigin(roomName);
    this.sprite.position.set(ox, oy);
    this.setOpacity(opacity);

    const ctx = this.ctx;
    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);

    const visible = buildings.filter((b) => b.rcl === undefined || b.rcl <= maxRcl);
    if (!visible.length) {
      this.sprite.visible = false;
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

    // 1. Roads (bottom-most)
    drawBlueprintRoads(ctx, roads);

    // 2. Subtle dashed blueprint slot outlines under non-road structures
    const slotSeen = new Set<number>();
    for (const b of [...walls, ...structs]) {
      const idx = b.y * 50 + b.x;
      if (slotSeen.has(idx)) continue;
      slotSeen.add(idx);
      drawBlueprintCellFrame(ctx, b.x, b.y);
    }

    // 3. Constructed walls & major structures (with floating shadows)
    for (const w of walls) drawBlueprintStructure(ctx, w);
    for (const s of structs) drawBlueprintStructure(ctx, s);

    // 4. Translucent rampart shield overlay on top so structures beneath stay visible
    drawBlueprintRamparts(ctx, ramparts);

    // 5. Wall conflict markers on top
    drawWallConflicts(ctx, conflicts);

    this.base.update();
    this.sprite.visible = true;
  }

  get room(): string {
    return this.currentRoom;
  }

  destroy() {
    this.sprite.destroy({ texture: true, baseTexture: true });
    this.root.destroy({ children: true });
  }
}
