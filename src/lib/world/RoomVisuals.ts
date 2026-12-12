/**
 * RoomVisual rendering — faithful port of the official client's `appRoomVisual`
 * Canvas 2D renderer, enhanced with zoom-adaptive, viewport-clipped rasterization
 * so shapes and text remain razor-sharp at ANY zoom level (even 5x–10x close-ups)
 * while staying within a single fast GPU Sprite quad per room.
 *
 * How zoom-adaptive rasterization works:
 *  - Normal / zoomed-out view (`roomPx * dpr <= 1536`): renders the full 50x50 room
 *    into a 1024..1536 px canvas (always >= 1:1 display pixels).
 *  - Zoomed-in view (`roomPx * dpr > 1536`): clips to the visible sub-rectangle of
 *    the room (padded by 3 tiles for smooth panning) and rasterizes at exact 1:1
 *    physical screen pixel density (capped to 2048px per side), positioning the
 *    Sprite over that exact tile sub-region.
 *  - Parsed visual ops are cached across zoom/pan resamples so camera changes never
 *    re-run JSON.parse().
 */
import { BaseTexture, Container, MIPMAP_MODES, SCALE_MODES, Sprite, Texture } from 'pixi.js';
import { CELL_SIZE, ROOM_SIZE } from '../game/rooms';

export interface VisualViewport {
  /** World-space visible camera rectangle */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Physical screen pixels per 1 Screeps tile (= camera.zoom * CELL_SIZE * dpr) */
  pxPerTile: number;
}

/** Logical tile coordinate unit used when drawing to Canvas 2D (avoids tiny-font browser clamping). */
const CELL = 100;
const MIN_WHOLE_PX = 1024;
const MAX_WHOLE_PX = 1536;
const MAX_CANVAS_PX = 2048;
const CLIP_PAD_TILES = 3;

function ceilTo128(n: number): number {
  return Math.ceil(n / 128) * 128;
}

function fillStroke(ctx: CanvasRenderingContext2D, s: Record<string, any>) {
  ctx.globalAlpha = s.opacity;
  if (s.fill) {
    ctx.fillStyle = s.fill;
    ctx.fill();
  }
  if (s.stroke) {
    if (s.lineStyle === 'dotted') {
      ctx.setLineDash([0.1 * CELL, 0.2 * CELL]);
    } else if (s.lineStyle === 'dashed') {
      ctx.setLineDash([0.3 * CELL, 0.25 * CELL]);
    }
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = (s.strokeWidth || 0.1) * CELL;
    ctx.stroke();
  }
}

function defaults<T extends Record<string, any>>(src: any, def: T): T & Record<string, any> {
  const out: Record<string, any> = { ...(src || {}) };
  for (const k in def) {
    if (out[k] === undefined) out[k] = def[k];
  }
  return out as T & Record<string, any>;
}

export class RoomVisualLayer {
  root = new Container();
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private base: BaseTexture | null = null;
  private sprite: Sprite | null = null;
  private lastRaw = '';
  private ops: any[] = [];

  /** Last rendered tile bounds [tx0..tx1, ty0..ty1] & pixel density */
  private renderedTx0 = 0;
  private renderedTy0 = 0;
  private renderedTx1 = 50;
  private renderedTy1 = 50;
  private renderedPxPerTile = 0;
  private hasRendered = false;

  get hasVisuals(): boolean {
    return this.ops.length > 0;
  }

  private ensureCanvas(cw: number, ch: number): CanvasRenderingContext2D {
    if (!this.canvas) {
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d')!;
      const base = BaseTexture.from(canvas, {
        scaleMode: SCALE_MODES.LINEAR,
        mipmap: MIPMAP_MODES.OFF,
      });
      const sprite = new Sprite(new Texture(base));
      this.root.addChild(sprite);
      this.canvas = canvas;
      this.ctx = ctx;
      this.base = base;
      this.sprite = sprite;
    } else if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
      if (this.base && !this.base.destroyed) {
        this.base.setRealSize(cw, ch, 1);
      }
    }
    return this.ctx!;
  }

  /**
   * Store new raw visual payload (from server tick) and parse once.
   * Returns true if visual data changed and needs rasterization.
   */
  updateRaw(raw: string): boolean {
    if (raw === this.lastRaw) return false;
    this.lastRaw = raw;
    this.ops = [];
    if (!raw) {
      this.hasRendered = false;
      if (this.sprite) this.sprite.visible = false;
      return false;
    }
    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      try {
        const e = JSON.parse(line);
        if (e && e.t) this.ops.push(e);
      } catch {
        /* ignore malformed line */
      }
    }
    if (this.ops.length === 0) {
      this.hasRendered = false;
      if (this.sprite) this.sprite.visible = false;
      return false;
    }
    return true;
  }

  /**
   * Check whether the current camera viewport/zoom requires re-rasterizing
   * existing visual ops at higher resolution or a shifted clipped sub-rect.
   */
  needsResample(vp: VisualViewport, roomOx: number, roomOy: number, zoomSettled: boolean): boolean {
    if (this.ops.length === 0) return false;
    const vx0 = (vp.minX - roomOx) / CELL_SIZE;
    const vx1 = (vp.maxX - roomOx) / CELL_SIZE;
    const vy0 = (vp.minY - roomOy) / CELL_SIZE;
    const vy1 = (vp.maxY - roomOy) / CELL_SIZE;
    // Room completely off-screen -> skip
    if (vx1 <= 0 || vx0 >= 50 || vy1 <= 0 || vy0 >= 50) return false;
    if (!this.hasRendered) return true;

    // Clipped coverage check: if user panned outside the currently cached tile rect, redraw immediately!
    const visTx0 = Math.max(0, vx0);
    const visTy0 = Math.max(0, vy0);
    const visTx1 = Math.min(50, vx1);
    const visTy1 = Math.min(50, vy1);
    if (
      visTx0 < this.renderedTx0 - 0.05 ||
      visTy0 < this.renderedTy0 - 0.05 ||
      visTx1 > this.renderedTx1 + 0.05 ||
      visTy1 > this.renderedTy1 + 0.05
    ) {
      return true;
    }

    // Desired effective px/tile for current zoom
    const desired = this.computeTargetLayout(vp, vx0, vy0, vx1, vy1);
    if (!desired) return false;
    const ratio =
      this.renderedPxPerTile > 0
        ? Math.max(desired.effPxPerTile / this.renderedPxPerTile, this.renderedPxPerTile / desired.effPxPerTile)
        : 99;
    // During active zoom only trigger on very large density jumps; once zoom settles (~90ms), sharpen on >1.18x mismatch
    if (ratio > 1.75) return true;
    if (zoomSettled && ratio > 1.18) return true;
    // Also reclaim whole-room coverage cleanly once zoomed back out
    const isClipped = this.renderedTx0 > 0 || this.renderedTy0 > 0 || this.renderedTx1 < 50 || this.renderedTy1 < 50;
    const wantClipped = desired.tx0 > 0 || desired.ty0 > 0 || desired.tx1 < 50 || desired.ty1 < 50;
    if (zoomSettled && isClipped && !wantClipped) return true;
    return false;
  }

  private computeTargetLayout(vp: VisualViewport, vx0: number, vy0: number, vx1: number, vy1: number) {
    if (vx1 <= 0 || vx0 >= 50 || vy1 <= 0 || vy0 >= 50) return null;
    const pxPerTile = Math.max(10, vp.pxPerTile);
    const wholePx = pxPerTile * 50;

    if (wholePx <= MAX_WHOLE_PX) {
      const size = Math.max(MIN_WHOLE_PX, Math.min(MAX_WHOLE_PX, ceilTo128(wholePx)));
      return {
        tx0: 0,
        ty0: 0,
        tx1: 50,
        ty1: 50,
        cw: size,
        ch: size,
        effPxPerTile: size / 50,
      };
    }

    // Zoomed in closely: render only the visible sub-region (+3 tile padding) at native 1:1 physical pixels,
    // quantized to 128px buckets to prevent reallocating GPU textures on tiny pan/zoom steps.
    const tx0 = Math.max(0, Math.floor(vx0 - CLIP_PAD_TILES));
    const ty0 = Math.max(0, Math.floor(vy0 - CLIP_PAD_TILES));
    const tx1 = Math.min(50, Math.ceil(vx1 + CLIP_PAD_TILES));
    const ty1 = Math.min(50, Math.ceil(vy1 + CLIP_PAD_TILES));
    const tw = Math.max(1, tx1 - tx0);
    const th = Math.max(1, ty1 - ty0);
    const effPxPerTile = Math.min(pxPerTile, MAX_CANVAS_PX / Math.max(tw, th));
    const cw = Math.max(128, Math.min(MAX_CANVAS_PX, ceilTo128(tw * effPxPerTile)));
    const ch = Math.max(128, Math.min(MAX_CANVAS_PX, ceilTo128(th * effPxPerTile)));
    return { tx0, ty0, tx1, ty1, cw, ch, effPxPerTile: Math.min(cw / tw, ch / th) };
  }

  /** Rasterize cached visual ops for the given viewport (or whole 1024px room fallback). */
  render(vp?: VisualViewport, roomOx = 0, roomOy = 0) {
    if (this.ops.length === 0) {
      if (this.sprite) this.sprite.visible = false;
      this.hasRendered = false;
      return;
    }

    let layout = {
      tx0: 0,
      ty0: 0,
      tx1: 50,
      ty1: 50,
      cw: MIN_WHOLE_PX,
      ch: MIN_WHOLE_PX,
      effPxPerTile: MIN_WHOLE_PX / 50,
    };

    if (vp) {
      const vx0 = (vp.minX - roomOx) / CELL_SIZE;
      const vx1 = (vp.maxX - roomOx) / CELL_SIZE;
      const vy0 = (vp.minY - roomOy) / CELL_SIZE;
      const vy1 = (vp.maxY - roomOy) / CELL_SIZE;
      const computed = this.computeTargetLayout(vp, vx0, vy0, vx1, vy1);
      if (!computed) return; // off-screen: defer until room enters viewport
      layout = computed;
    }

    const { tx0, ty0, tx1, ty1, cw, ch, effPxPerTile } = layout;
    const tw = tx1 - tx0;
    const th = ty1 - ty0;
    const ctx = this.ensureCanvas(cw, ch);
    const sprite = this.sprite!;
    sprite.visible = true;
    sprite.position.set(tx0 * CELL_SIZE, ty0 * CELL_SIZE);
    sprite.width = tw * CELL_SIZE;
    sprite.height = th * CELL_SIZE;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const scaleX = cw / (tw * CELL);
    const scaleY = ch / (th * CELL);
    ctx.setTransform(scaleX, 0, 0, scaleY, -tx0 * CELL * scaleX, -ty0 * CELL * scaleY);

    const isClipped = tx0 > 0 || ty0 > 0 || tx1 < 50 || ty1 < 50;
    const ops = this.ops;
    for (let i = 0; i < ops.length; i++) {
      const e = ops[i];
      if (isClipped && this.isOutsideClip(e, tx0, ty0, tx1, ty1)) continue;
      ctx.save();
      try {
        this.drawOne(ctx, e);
      } catch {
        /* ignore malformed visual command */
      }
      ctx.restore();
    }

    if (this.base && !this.base.destroyed) {
      this.base.update();
    }

    this.renderedTx0 = tx0;
    this.renderedTy0 = ty0;
    this.renderedTx1 = tx1;
    this.renderedTy1 = ty1;
    this.renderedPxPerTile = effPxPerTile;
    this.hasRendered = true;
  }

  /** Backward-compatible entry point (updates raw payload and renders immediately). */
  set(raw: string, vp?: VisualViewport, roomOx = 0, roomOy = 0) {
    const changed = this.updateRaw(raw);
    if (changed || (this.ops.length > 0 && !this.hasRendered)) {
      this.render(vp, roomOx, roomOy);
    }
  }

  /** Fast conservative bounding-box reject for zoomed-in clipped sub-regions. */
  private isOutsideClip(e: any, tx0: number, ty0: number, tx1: number, ty1: number): boolean {
    switch (e.t) {
      case 'c': {
        const r = (e.s?.radius ?? 0.15) + (e.s?.strokeWidth ?? 0.1) + 1;
        const cx = 0.5 + e.x;
        const cy = 0.5 + e.y;
        return cx + r < tx0 || cx - r > tx1 || cy + r < ty0 || cy - r > ty1;
      }
      case 'r': {
        const x0 = 0.5 + e.x;
        const y0 = 0.5 + e.y;
        const pad = (e.s?.strokeWidth ?? 0.1) + 1;
        const minX = Math.min(x0, x0 + e.w);
        const maxX = Math.max(x0, x0 + e.w);
        const minY = Math.min(y0, y0 + e.h);
        const maxY = Math.max(y0, y0 + e.h);
        return maxX + pad < tx0 || minX - pad > tx1 || maxY + pad < ty0 || minY - pad > ty1;
      }
      case 'l': {
        const pad = (e.s?.width ?? 0.1) + 1;
        const minX = 0.5 + Math.min(e.x1, e.x2);
        const maxX = 0.5 + Math.max(e.x1, e.x2);
        const minY = 0.5 + Math.min(e.y1, e.y2);
        const maxY = 0.5 + Math.max(e.y1, e.y2);
        return maxX + pad < tx0 || minX - pad > tx1 || maxY + pad < ty0 || minY - pad > ty1;
      }
      case 't': {
        // Text strings can extend far horizontally; only cull vertically with generous margin
        const ty = 0.5 + e.y;
        return ty + 4 < ty0 || ty - 4 > ty1;
      }
      default:
        return false;
    }
  }

  private drawOne(ctx: CanvasRenderingContext2D, e: any) {
    switch (e.t) {
      case 'l': {
        const s = defaults(e.s, { width: 0.1, color: '#fff', opacity: 0.5 });
        ctx.beginPath();
        ctx.moveTo((0.5 + e.x1) * CELL, (0.5 + e.y1) * CELL);
        ctx.lineTo((0.5 + e.x2) * CELL, (0.5 + e.y2) * CELL);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width * CELL;
        ctx.globalAlpha = s.opacity;
        if (s.lineStyle === 'dotted') ctx.setLineDash([0.1 * CELL, 0.2 * CELL]);
        else if (s.lineStyle === 'dashed') ctx.setLineDash([0.3 * CELL, 0.25 * CELL]);
        ctx.stroke();
        break;
      }
      case 'c': {
        const s = defaults(e.s, { radius: 0.15, fill: '#fff', opacity: 0.5 });
        ctx.beginPath();
        ctx.arc((0.5 + e.x) * CELL, (0.5 + e.y) * CELL, s.radius * CELL, 0, 2 * Math.PI);
        fillStroke(ctx, s);
        break;
      }
      case 'r': {
        const s = defaults(e.s, { fill: '#fff', opacity: 0.5 });
        ctx.beginPath();
        ctx.rect((0.5 + e.x) * CELL, (0.5 + e.y) * CELL, e.w * CELL, e.h * CELL);
        fillStroke(ctx, s);
        break;
      }
      case 'p': {
        const pts = e.points;
        if (!Array.isArray(pts) || pts.length < 1) break;
        const s = defaults(e.s, { stroke: '#fff', opacity: 0.5 });
        ctx.beginPath();
        const x0 = Array.isArray(pts[0]) ? pts[0][0] : pts[0].x;
        const y0 = Array.isArray(pts[0]) ? pts[0][1] : pts[0].y;
        ctx.moveTo((0.5 + x0) * CELL, (0.5 + y0) * CELL);
        for (let i = 1; i < pts.length; i++) {
          const xi = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
          const yi = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
          ctx.lineTo((0.5 + xi) * CELL, (0.5 + yi) * CELL);
        }
        fillStroke(ctx, s);
        break;
      }
      case 't': {
        const s = defaults(e.s, {
          color: '#fff',
          opacity: 1,
          align: 'center',
          strokeWidth: 0.15,
          backgroundPadding: 0.3,
        });
        ctx.globalAlpha = s.opacity;

        let font = `${0.7 * CELL}px`;
        if (s.size && s.font === undefined) {
          font = `${+s.size * CELL}px`;
        }
        if (s.font !== undefined) {
          if (typeof s.font === 'number') {
            font = `${s.font * CELL}px`;
          } else {
            font = String(s.font).replace(/([\d.]+)(?![\d\w])/, (_m, num) => `${+num * CELL}px`);
          }
        }
        if (/^[\d.]+px$/.test(font)) {
          font += ' sans-serif';
        }
        ctx.font = font;
        ctx.textAlign = s.align as CanvasTextAlign;

        const textStr = String(e.text ?? '');
        const tx = (0.5 + e.x) * CELL;
        const ty = (0.5 + e.y) * CELL;

        if (s.backgroundColor) {
          ctx.textBaseline = 'middle';
          const metrics = ctx.measureText(textStr);
          ctx.fillStyle = s.backgroundColor;
          let bx = tx;
          if (s.align === 'center') bx -= metrics.width / 2;
          else if (s.align === 'right') bx -= metrics.width;
          const pad = s.backgroundPadding * CELL;
          const fontMatch = ctx.font.match(/([\d.]+)px/);
          const fontPx = fontMatch ? +fontMatch[1] : 0.7 * CELL;
          ctx.fillRect(bx - pad, ty - pad - fontPx / 2, metrics.width + 2 * pad, fontPx + 2 * pad);
        }

        ctx.fillStyle = s.color;
        if (s.stroke) {
          ctx.strokeStyle = s.stroke;
          ctx.lineWidth = s.strokeWidth * CELL;
          ctx.lineJoin = 'round';
          ctx.strokeText(textStr, tx, ty);
        }
        ctx.fillText(textStr, tx, ty);
        break;
      }
    }
  }

  destroy() {
    if (this.sprite) {
      this.sprite.destroy({ texture: true, baseTexture: true });
      this.sprite = null;
      this.base = null;
      this.canvas = null;
      this.ctx = null;
    }
    this.ops = [];
    this.root.destroy({ children: true });
  }
}
