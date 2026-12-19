/**
 * Official `@screeps/map` world-map decoration compositor.
 *
 * Composites `floorLandscape`, `wallLandscape`, `landscape`, and `wallGraffiti`
 * decorations onto a single 256×256 Canvas2D per decorated room using the exact
 * HSL saturation/brightness tint formulas and terrain wall/floor masking from
 * official `@screeps/map`, so WorldView renders decorated rooms in a single
 * Pixi Sprite with zero WebGL mask FBO switches.
 */
import { proxify } from '../api/http';

export interface MapDecorationItem {
  decoration: {
    _id?: string;
    activatedAt?: number;
    type: string;
    graphics?: { url: string; color?: string; visible?: string }[];
    tiling?: boolean;
    foregroundUrl?: string;
    floorForegroundUrl?: string;
  };
  tiling?: boolean;
  tileScale?: number;
  backgroundColor?: string;
  backgroundBrightness?: number;
  foregroundColor?: string;
  foregroundBrightness?: number;
  foregroundAlpha?: number;
  floorBackgroundColor?: string;
  floorBackgroundBrightness?: number;
  floorForegroundColor?: string;
  floorForegroundBrightness?: number;
  floorForegroundAlpha?: number;
  swampColor?: string;
  alpha?: number;
  brightness?: number;
  lighting?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  flip?: boolean;
  [key: string]: any;
}

const SIZE = 256;
const ROOM_TILES = 50;

const SORT_PRIORITY: Record<string, number> = {
  wallGraffiti: 1,
  wallLandscape: 2,
  landscape: 2.5,
  floorLandscape: 3,
};

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadImage(rawUrl: string): Promise<HTMLImageElement | null> {
  if (!rawUrl || typeof rawUrl !== 'string') return Promise.resolve(null);
  const url = /^https?:\/\//i.test(rawUrl) ? proxify(rawUrl) : rawUrl;
  let pending = imageCache.get(url);
  if (!pending) {
    pending = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => {
        imageCache.delete(url);
        resolve(null);
      };
      img.src = url;
    });
    imageCache.set(url, pending);
  }
  return pending;
}

function parseHexRgb(hex: unknown, fallback = 0xffffff): [number, number, number] {
  if (typeof hex !== 'string') {
    return [(fallback >> 16) & 0xff, (fallback >> 8) & 0xff, fallback & 0xff];
  }
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) {
    return [(fallback >> 16) & 0xff, (fallback >> 8) & 0xff, fallback & 0xff];
  }
  const n = parseInt(clean, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hue2rgb(p: number, q: number, t: number): number {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const cs = Math.max(0, Math.min(1, s));
  const cl = Math.max(0, Math.min(1, l));
  if (cs === 0) {
    const v = Math.round(cl * 255);
    return [v, v, v];
  }
  const q = cl < 0.5 ? cl * (1 + cs) : cl + cs - cl * cs;
  const p = 2 * cl - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function adjustHsl(rgb: [number, number, number], satMult: number, ligMult: number): [number, number, number] {
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  return hslToRgb(h, s * satMult, l * ligMult);
}

/** Builds a 50×50 terrain mask canvas: opaque white on wall tiles (forWalls=true) or floor tiles (forWalls=false). */
function buildTerrainMask(terrain: string, forWalls: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = ROOM_TILES;
  c.height = ROOM_TILES;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(ROOM_TILES, ROOM_TILES);
  const d = img.data;
  for (let i = 0; i < ROOM_TILES * ROOM_TILES; i++) {
    const code = terrain.charCodeAt(i) - 48;
    const isWall = (code & 1) !== 0;
    if (isWall === forWalls) {
      const off = i * 4;
      d[off] = 255;
      d[off + 1] = 255;
      d[off + 2] = 255;
      d[off + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Builds a 50×50 terrain color fill canvas (used for wallLandscape/floorLandscape background tint). */
function buildTerrainColorCanvas(
  terrain: string,
  plainRgb: [number, number, number] | null,
  swampRgb: [number, number, number] | null,
  wallRgb: [number, number, number] | null,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = ROOM_TILES;
  c.height = ROOM_TILES;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(ROOM_TILES, ROOM_TILES);
  const d = img.data;
  for (let i = 0; i < ROOM_TILES * ROOM_TILES; i++) {
    const code = terrain.charCodeAt(i) - 48;
    const col = (code & 1) !== 0 ? wallRgb : (code & 2) !== 0 ? swampRgb : plainRgb;
    if (!col) continue;
    const off = i * 4;
    d[off] = col[0];
    d[off + 1] = col[1];
    d[off + 2] = col[2];
    d[off + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Multiplies RGB channels of `ctx` by `(tr, tg, tb)` without altering alpha (exact Pixi sprite.tint parity). */
function applyRgbTint(ctx: CanvasRenderingContext2D, w: number, h: number, tint: [number, number, number]) {
  const [tr, tg, tb] = tint;
  if (tr === 255 && tg === 255 && tb === 255) return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    d[i] = (d[i] * tr) / 255;
    d[i + 1] = (d[i + 1] * tg) / 255;
    d[i + 2] = (d[i + 2] * tb) / 255;
  }
  ctx.putImageData(img, 0, 0);
}

function drawMaskedLayer(
  dstCtx: CanvasRenderingContext2D,
  layerCanvas: HTMLCanvasElement,
  mask50: HTMLCanvasElement,
) {
  const lCtx = layerCanvas.getContext('2d')!;
  lCtx.save();
  lCtx.globalCompositeOperation = 'destination-in';
  lCtx.imageSmoothingEnabled = false;
  lCtx.drawImage(mask50, 0, 0, SIZE, SIZE);
  lCtx.restore();
  dstCtx.drawImage(layerCanvas, 0, 0);
}

function drawTintedSpriteToLayer(
  layerCtx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  tint: [number, number, number],
  alpha: number,
  drawFn: (ctx: CanvasRenderingContext2D) => void,
) {
  if (alpha <= 0) return;
  const tmp = document.createElement('canvas');
  tmp.width = SIZE;
  tmp.height = SIZE;
  const tCtx = tmp.getContext('2d', { willReadFrequently: true })!;
  drawFn(tCtx);
  applyRgbTint(tCtx, SIZE, SIZE, tint);
  layerCtx.save();
  layerCtx.globalAlpha = Math.max(0, Math.min(1, alpha));
  layerCtx.drawImage(tmp, 0, 0);
  layerCtx.restore();
  void img;
}

/**
 * Composites all map-visible decorations for one room into a `256×256` canvas.
 * Returns `null` if no map-visible decorations exist or nothing was drawn.
 */
export async function renderMapRoomDecorations(
  terrain: string,
  items: MapDecorationItem[],
): Promise<HTMLCanvasElement | null> {
  if (!terrain || terrain.length < ROOM_TILES * ROOM_TILES || !items.length) return null;

  const relevant = items
    .filter((it) => {
      const t = it?.decoration?.type;
      return t === 'floorLandscape' || t === 'wallLandscape' || t === 'landscape' || t === 'wallGraffiti';
    })
    .sort((a, b) => (SORT_PRIORITY[b.decoration.type] || 0) - (SORT_PRIORITY[a.decoration.type] || 0));

  if (!relevant.length) return null;

  // Preload all external images concurrently
  const urls = new Set<string>();
  for (const it of relevant) {
    const d = it.decoration;
    if (d.foregroundUrl) urls.add(d.foregroundUrl);
    if (d.floorForegroundUrl) urls.add(d.floorForegroundUrl);
    if (Array.isArray(d.graphics)) {
      for (const g of d.graphics) {
        if (g?.url) urls.add(g.url);
      }
    }
  }
  const loaded = new Map<string, HTMLImageElement | null>();
  await Promise.all(
    [...urls].map(async (u) => {
      loaded.set(u, await loadImage(u));
    }),
  );

  const out = document.createElement('canvas');
  out.width = SIZE;
  out.height = SIZE;
  const outCtx = out.getContext('2d')!;

  let wallMask: HTMLCanvasElement | null = null;
  let floorMask: HTMLCanvasElement | null = null;
  const getWallMask = () => (wallMask ||= buildTerrainMask(terrain, true));
  const getFloorMask = () => (floorMask ||= buildTerrainMask(terrain, false));

  let drewAnything = false;

  for (const item of relevant) {
    const deco = item.decoration;
    const type = deco.type;

    // 1. Floor pass (floorLandscape or combined landscape)
    if (type === 'floorLandscape' || (type === 'landscape' && (item.floorBackgroundColor || deco.floorForegroundUrl))) {
      const layer = document.createElement('canvas');
      layer.width = SIZE;
      layer.height = SIZE;
      const lCtx = layer.getContext('2d')!;
      let hasFloor = false;

      if (item.floorBackgroundColor) {
        const plainRgb = adjustHsl(
          parseHexRgb(item.floorBackgroundColor, 0x2b2b2b),
          0.5,
          0.55 * (Number(item.floorBackgroundBrightness) || 1),
        );
        const swampRaw = parseHexRgb(item.swampColor, 0x232513);
        const swampRgb: [number, number, number] = [
          Math.round(0.7 * plainRgb[0] + 0.3 * swampRaw[0]),
          Math.round(0.7 * plainRgb[1] + 0.3 * swampRaw[1]),
          Math.round(0.7 * plainRgb[2] + 0.3 * swampRaw[2]),
        ];
        const bg50 = buildTerrainColorCanvas(terrain, plainRgb, swampRgb, null);
        lCtx.imageSmoothingEnabled = false;
        lCtx.drawImage(bg50, 0, 0, SIZE, SIZE);
        lCtx.imageSmoothingEnabled = true;
        hasFloor = true;
      }

      if (deco.floorForegroundUrl) {
        const img = loaded.get(deco.floorForegroundUrl);
        if (img) {
          const tint = adjustHsl(
            parseHexRgb(item.floorForegroundColor, 0xffffff),
            0.35,
            0.5 * (Number(item.floorForegroundBrightness) || 1),
          );
          const alpha = item.floorForegroundAlpha !== undefined ? Number(item.floorForegroundAlpha) : 1;
          drawTintedSpriteToLayer(lCtx, img, tint, Number.isFinite(alpha) ? alpha : 1, (ctx) => {
            ctx.drawImage(img, 0, 0, SIZE, SIZE);
          });
          hasFloor = true;
        }
      }

      if (hasFloor) {
        drawMaskedLayer(outCtx, layer, getFloorMask());
        drewAnything = true;
      }
    }

    // 2. Wall pass (wallLandscape or combined landscape)
    if (type === 'wallLandscape' || (type === 'landscape' && (item.backgroundColor || deco.foregroundUrl))) {
      const layer = document.createElement('canvas');
      layer.width = SIZE;
      layer.height = SIZE;
      const lCtx = layer.getContext('2d')!;
      let hasWall = false;

      if (item.backgroundColor) {
        const wallRgb = adjustHsl(
          parseHexRgb(item.backgroundColor, 0x111111),
          0.48,
          Number(item.backgroundBrightness) || 1,
        );
        const bg50 = buildTerrainColorCanvas(terrain, null, null, wallRgb);
        lCtx.imageSmoothingEnabled = false;
        lCtx.drawImage(bg50, 0, 0, SIZE, SIZE);
        lCtx.imageSmoothingEnabled = true;
        hasWall = true;
      }

      if (deco.foregroundUrl) {
        const img = loaded.get(deco.foregroundUrl);
        if (img) {
          const tint = adjustHsl(
            parseHexRgb(item.foregroundColor, 0xffffff),
            0.75,
            0.5 * (Number(item.foregroundBrightness) || 1),
          );
          const alpha = item.foregroundAlpha !== undefined ? Number(item.foregroundAlpha) : 1;
          drawTintedSpriteToLayer(lCtx, img, tint, Number.isFinite(alpha) ? alpha : 1, (ctx) => {
            ctx.drawImage(img, 0, 0, SIZE, SIZE);
          });
          hasWall = true;
        }
      }

      if (hasWall) {
        drawMaskedLayer(outCtx, layer, getWallMask());
        drewAnything = true;
      }
    }

    // 3. Wall graffiti pass
    if (type === 'wallGraffiti' && Array.isArray(deco.graphics)) {
      const layer = document.createElement('canvas');
      layer.width = SIZE;
      layer.height = SIZE;
      const lCtx = layer.getContext('2d')!;
      let hasGraf = false;

      const pxPerTile = SIZE / ROOM_TILES;
      const wPx = (Number(item.width) || 10) * pxPerTile;
      const hPx = (Number(item.height) || 10) * pxPerTile;
      const xPx = (Number(item.x) || 0) * pxPerTile;
      const yPx = (Number(item.y) || 0) * pxPerTile;
      const alpha = Number.isFinite(Number(item.alpha)) ? Number(item.alpha) : 1;
      const tiling = Boolean(item.tiling || deco.tiling);
      const tileScale = (SIZE / 5000) * (Number(item.tileScale) || 1);
      const lighting = Boolean(item.lighting);
      const brightness = Number.isFinite(Number(item.brightness)) ? Number(item.brightness) : 1;
      const rotation = Number(item.rotation) || 0;
      const flip = Boolean(item.flip);

      for (const graphic of deco.graphics) {
        if (!graphic?.url) continue;
        if (graphic.visible && !item[graphic.visible]) continue;
        const img = loaded.get(graphic.url);
        if (!img) continue;
        const rawColor = graphic.color ? item[graphic.color] : '#ffffff';
        const tint = adjustHsl(
          parseHexRgb(rawColor, 0xffffff),
          lighting ? 1 : 0.25,
          lighting ? brightness : 0.5,
        );
        drawTintedSpriteToLayer(lCtx, img, tint, alpha, (ctx) => {
          ctx.save();
          const cx = xPx + wPx / 2;
          const cy = yPx + hPx / 2;
          ctx.translate(cx, cy);
          if (rotation) ctx.rotate(rotation);
          if (flip) ctx.scale(-1, 1);
          if (tiling) {
            const pat = ctx.createPattern(img, 'repeat');
            if (pat) {
              if (typeof DOMMatrix !== 'undefined' && tileScale > 0) {
                pat.setTransform(new DOMMatrix().scale(tileScale, tileScale));
              }
              ctx.fillStyle = pat;
              ctx.fillRect(-wPx / 2, -hPx / 2, wPx, hPx);
            } else {
              ctx.drawImage(img, -wPx / 2, -hPx / 2, wPx, hPx);
            }
          } else {
            ctx.drawImage(img, -wPx / 2, -hPx / 2, wPx, hPx);
          }
          ctx.restore();
        });
        hasGraf = true;
      }

      if (hasGraf) {
        drawMaskedLayer(outCtx, layer, getWallMask());
        drewAnything = true;
      }
    }
  }

  return drewAnything ? out : null;
}
