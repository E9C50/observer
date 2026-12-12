/**
 * RoomVisual rendering — 100% faithful port of the official client's
 * `appRoomVisual` Canvas 2D renderer, composited into the WebGL scene as a
 * single PIXI.Sprite quad per room.
 *
 * Benefits over per-shape PIXI Graphics/Text:
 *  - Exact Z-order interleaving of shapes and text
 *  - Exact Canvas 2D font parsing, alphabetic/middle baseline, strokeText,
 *    backgroundPadding, open polylines, CSS color strings & dash patterns
 *  - 1 GPU draw call per room (instead of hundreds of PIXI.Text textures/tick)
 *  - Lazily allocates the backing canvas only for rooms that actually emit visuals
 */
import { BaseTexture, Container, MIPMAP_MODES, SCALE_MODES, Sprite, Texture } from 'pixi.js';
import { ROOM_SIZE } from '../game/rooms';

const LOGICAL_SIZE = 1024; // power-of-two 1024x1024 texture for hardware mipmaps & fast GPU upload
const BACKING_SCALE = 1;
const CANVAS_PX = LOGICAL_SIZE * BACKING_SCALE;
const CELL = LOGICAL_SIZE / 50; // 20.48 px per tile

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

  private ensureCanvas(): CanvasRenderingContext2D {
    if (!this.canvas) {
      const canvas = document.createElement('canvas');
      canvas.width = CANVAS_PX;
      canvas.height = CANVAS_PX;
      const ctx = canvas.getContext('2d')!;
      const base = BaseTexture.from(canvas, {
        scaleMode: SCALE_MODES.LINEAR,
        mipmap: MIPMAP_MODES.OFF,
      });
      const sprite = new Sprite(new Texture(base));
      sprite.width = ROOM_SIZE;
      sprite.height = ROOM_SIZE;
      this.root.addChild(sprite);
      this.canvas = canvas;
      this.ctx = ctx;
      this.base = base;
      this.sprite = sprite;
    }
    return this.ctx!;
  }

  set(raw: string) {
    if (raw === this.lastRaw) return;
    this.lastRaw = raw;
    if (!raw) {
      if (this.sprite) this.sprite.visible = false;
      return;
    }

    const ctx = this.ensureCanvas();
    this.sprite!.visible = true;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
    ctx.setTransform(BACKING_SCALE, 0, 0, BACKING_SCALE, 0, 0);

    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (!e || !e.t) continue;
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
        if (s.lineStyle === 'dotted') ctx.setLineDash([1, 2]);
        else if (s.lineStyle === 'dashed') ctx.setLineDash([6, 5]);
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
    this.root.destroy({ children: true });
  }
}
