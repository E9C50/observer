/**
 * Badge textures. The server's `user/badge-svg` endpoint returns an SVG without a
 * file extension in the URL, which PIXI cannot auto-detect, so we load the SVG
 * text ourselves and rasterize it at a fixed size.
 */
import { Texture, Assets, SVGResource, BaseTexture, MIPMAP_MODES } from 'pixi.js';

const cache = new Map<string, Promise<Texture>>();
const registeredAliases = new Set<string>();
const BADGE_PX = 256;

export function isBadgeUrl(url: string) {
  return typeof url === 'string' && url.includes('badge-svg');
}

export function loadBadgeTexture(url: string): Promise<Texture> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`badge ${res.status}`);
      let svg = await res.text();
      if (!/\swidth=/.test(svg.slice(0, 200))) {
        svg = svg.replace('<svg', `<svg width="${BADGE_PX}" height="${BADGE_PX}"`);
      }
      const resource = new SVGResource(svg, { width: BADGE_PX, height: BADGE_PX, autoLoad: false });
      const base = new BaseTexture(resource, { mipmap: MIPMAP_MODES.ON });
      await resource.load();
      const tex = new Texture(base);
      return tex;
    })();
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p;
}

/** synchronous accessor used by the engine: returns cached texture or undefined */
export function registerBadgeInAssets(alias: string, tex: Texture) {
  registeredAliases.add(alias);
  Assets.cache.set(alias, tex);
}

/** Clears cached badge textures from memory and PIXI Assets cache. */
export function clearBadgeCache() {
  cache.clear();
  for (const alias of registeredAliases) {
    if (Assets.cache.has(alias)) Assets.cache.remove(alias);
  }
  registeredAliases.clear();
}
