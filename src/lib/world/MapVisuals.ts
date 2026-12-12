/**
 * MapVisual rendering (PIXI). Subscribes to `mapVisual:<userId>[/<shard>]`
 * and draws newline-separated JSON shapes across the entire world map,
 * matching official `@screeps/map` visual coordinates, styles, and exact Z-order.
 */
import { Container, Graphics, Text, TextStyle, MIPMAP_MODES } from 'pixi.js';
import { CELL_SIZE, roomOrigin } from '../game/rooms';
import { session } from '../state/session.svelte';

const C = CELL_SIZE;

function parseColor(c: any, fallback = 0xffffff): { color: number; alpha: number } | null {
  if (c === undefined || c === null || c === 'transparent' || c === false) return null;
  if (typeof c === 'number') return { color: c, alpha: 1 };
  const s = String(c).trim();
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map((ch) => ch + ch).join('');
    const color = parseInt(h.slice(0, 6), 16);
    const alpha = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { color: isNaN(color) ? fallback : color, alpha };
  }
  const m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(',').map((v) => parseFloat(v));
    return { color: ((p[0] & 255) << 16) | ((p[1] & 255) << 8) | (p[2] & 255), alpha: p[3] ?? 1 };
  }
  return { color: fallback, alpha: 1 };
}

/** Official @screeps/map coordinates: roomOrigin + x * cell (no +0.5 offset). */
function worldXY(x: number, y: number, roomName: string): [number, number] {
  const [ox, oy] = roomOrigin(roomName);
  return [ox + x * C, oy + y * C];
}

function dashedLine(g: Graphics, x1: number, y1: number, x2: number, y2: number, dash: number, gap: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (!len || dash <= 0) return;
  const ux = dx / len;
  const uy = dy / len;
  let d = 0;
  while (d < len) {
    const e = Math.min(d + dash, len);
    g.moveTo(x1 + ux * d, y1 + uy * d);
    g.lineTo(x1 + ux * e, y1 + uy * e);
    d = e + gap;
  }
}

function strokePath(
  g: Graphics,
  pts: [number, number][],
  widthTiles: number,
  color: { color: number; alpha: number },
  opacity: number,
  lineStyle?: string,
  close = false,
) {
  const w = widthTiles * C;
  g.lineStyle(w, color.color, color.alpha * opacity);
  const path = close ? [...pts, pts[0]] : pts;
  if (lineStyle === 'dashed' || lineStyle === 'dotted') {
    const dash = (lineStyle === 'dashed' ? 3 : 1) * widthTiles * C;
    const gap = (lineStyle === 'dashed' ? 2.5 : 2) * widthTiles * C;
    for (let i = 1; i < path.length; i++) dashedLine(g, path[i - 1][0], path[i - 1][1], path[i][0], path[i][1], dash, gap);
  } else {
    g.moveTo(path[0][0], path[0][1]);
    for (let i = 1; i < path.length; i++) g.lineTo(path[i][0], path[i][1]);
  }
  g.lineStyle(0);
}

export class MapVisualLayer {
  root = new Container();
  private unsub: (() => void) | null = null;
  private lastRaw = '';
  private currentGraphics: Graphics | null = null;

  subscribe() {
    this.unsubscribe();
    const uid = session.userId;
    const socket = session.socket;
    if (!uid || !socket) return;
    const channel = session.shard ? `mapVisual:${uid}/${session.shard}` : `mapVisual:${uid}`;
    this.unsub = socket.subscribe(channel, (data) => {
      this.set(typeof data === 'string' ? data : '');
    });
  }

  unsubscribe() {
    this.unsub?.();
    this.unsub = null;
  }

  setVisible(v: boolean) {
    this.root.visible = v;
  }

  private clearChildren() {
    const old = this.root.removeChildren();
    for (const c of old) c.destroy({ children: true, texture: c instanceof Text, baseTexture: c instanceof Text });
    this.currentGraphics = null;
  }

  private graphics(): Graphics {
    if (!this.currentGraphics) {
      this.currentGraphics = new Graphics();
      this.root.addChild(this.currentGraphics);
    }
    return this.currentGraphics;
  }

  set(raw: string) {
    if (raw === this.lastRaw) return;
    this.lastRaw = raw;
    this.clearChildren();
    if (!raw) return;
    for (const line of raw.split('\n')) {
      if (!line) continue;
      let v: any;
      try {
        v = JSON.parse(line);
      } catch {
        continue;
      }
      try {
        this.draw(v);
      } catch {
        /* ignore invalid shape */
      }
    }
  }

  private draw(v: any) {
    const s = v.s || {};
    switch (v.t) {
      case 'l': {
        if (!v.n1 || !v.n2) break;
        const g = this.graphics();
        const p1 = worldXY(v.x1, v.y1, v.n1);
        const p2 = worldXY(v.x2, v.y2, v.n2);
        const color = parseColor(s.color ?? '#fff')!;
        strokePath(g, [p1, p2], s.width ?? 0.5, color, s.opacity ?? 0.5, s.lineStyle);
        break;
      }
      case 'c': {
        if (!v.n) break;
        const g = this.graphics();
        const [cx, cy] = worldXY(v.x, v.y, v.n);
        const op = s.opacity ?? 0.5;
        const fill = parseColor(s.fill === undefined ? '#fff' : s.fill);
        const r = (s.radius ?? 10) * C;
        const sw = s.strokeWidth ?? 0.5;
        if (fill) g.beginFill(fill.color, fill.alpha * op);
        const stroke = parseColor(s.stroke);
        if (stroke && !s.lineStyle) g.lineStyle(sw * C, stroke.color, stroke.alpha * op);
        g.drawCircle(cx, cy, r);
        if (fill) g.endFill();
        g.lineStyle(0);
        if (stroke && s.lineStyle) {
          const pts: [number, number][] = [];
          for (let i = 0; i < 32; i++) {
            const a = (i / 32) * Math.PI * 2;
            pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
          }
          strokePath(g, pts, sw, stroke, op, s.lineStyle, true);
        }
        break;
      }
      case 'r': {
        if (!v.n) break;
        const g = this.graphics();
        const [x, y] = worldXY(v.x, v.y, v.n);
        const w = v.w * C;
        const h = v.h * C;
        const op = s.opacity ?? 0.5;
        const fill = parseColor(s.fill === undefined ? '#fff' : s.fill);
        if (fill) g.beginFill(fill.color, fill.alpha * op).drawRect(x, y, w, h).endFill();
        const stroke = parseColor(s.stroke);
        if (stroke) {
          strokePath(g, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], s.strokeWidth ?? 0.5, stroke, op, s.lineStyle, true);
        }
        break;
      }
      case 'p': {
        const pts: [number, number][] = (v.points || [])
          .filter((p: any) => p && p.n)
          .map((p: any) => worldXY(p.x, p.y, p.n));
        if (pts.length < 2) break;
        const g = this.graphics();
        const op = s.opacity ?? 0.5;
        const fill = parseColor(s.fill);
        if (fill) g.beginFill(fill.color, fill.alpha * op).drawPolygon(pts.flat()).endFill();
        const stroke = parseColor(s.stroke === undefined ? '#fff' : s.stroke);
        if (stroke) strokePath(g, pts, s.strokeWidth ?? 0.5, stroke, op, s.lineStyle);
        break;
      }
      case 't': {
        if (!v.n) break;
        const [x, y] = worldXY(v.x, v.y, v.n);
        const worldFontSize = (s.fontSize ?? 10) * C;
        // Rasterize at a crisp, GPU-friendly font size (64..200px) and scale cleanly to world units
        const rasterSize = Math.max(64, Math.min(200, worldFontSize));
        const fontScale = worldFontSize / rasterSize;
        const color = parseColor(s.color ?? '#fff')!;
        const stroke = parseColor(s.stroke);
        const pad = ((s.backgroundPadding ?? 2) * C) / fontScale;
        const t = new Text(
          String(v.text ?? ''),
          new TextStyle({
            fontFamily: s.fontFamily || 'sans-serif',
            fontSize: rasterSize,
            fontStyle: s.fontStyle || 'normal',
            fontVariant: s.fontVariant || 'normal',
            fill: color.color,
            align: s.align || 'center',
            stroke: stroke ? stroke.color : undefined,
            strokeThickness: stroke ? ((s.strokeWidth ?? 0.15) * C) / fontScale : 0,
            padding: pad,
            lineJoin: 'round',
          }),
        );
        t.resolution = Math.min(2, window.devicePixelRatio || 1);
        t.scale.set(fontScale);
        t.texture.baseTexture.mipmap = MIPMAP_MODES.ON;
        const align = s.align || 'center';
        const op = s.opacity ?? 0.5;
        t.alpha = op * color.alpha;
        let px = x;
        const py = y - t.height / 2;
        if (align === 'center') px -= t.width / 2;
        else if (align === 'right') px -= t.width;

        const bg = parseColor(s.backgroundColor);
        if (bg) {
          const g = this.graphics();
          g.beginFill(bg.color, bg.alpha * op).drawRect(px, py, t.width, t.height).endFill();
        }
        t.position.set(px, py);
        this.root.addChild(t);
        // start a fresh Graphics for subsequent shapes so Z-order is strictly preserved
        this.currentGraphics = null;
        break;
      }
    }
  }

  clear() {
    this.set('');
  }

  destroy() {
    this.unsubscribe();
    this.clearChildren();
    this.root.destroy({ children: true });
  }
}
