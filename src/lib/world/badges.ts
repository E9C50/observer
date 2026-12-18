/**
 * Badge textures. The server's `user/badge-svg` endpoint returns an SVG without a
 * file extension in the URL, which PIXI cannot auto-detect, so we load the SVG
 * text ourselves and rasterize it at a fixed size.
 */
import { Texture, Assets, SVGResource, BaseTexture, MIPMAP_MODES } from 'pixi.js';
import { getBadgeSvg, normalizeBadge, type BadgeData } from '../game/badgeSvg';

const cache = new Map<string, Promise<Texture>>();
const registeredAliases = new Set<string>();
const BADGE_PX = 256;

let overrideUsernameLower = '';
let overrideBadge: BadgeData | null = null;

/**
 * Registers a local badge override for the currently signed-in user so updating their badge
 * reflects immediately across the world map and live rooms (even if a private server caches
 * `/api/user/badge-svg` for an hour).
 */
export function setLocalBadgeOverride(username: string | null | undefined, badge: BadgeData | null | undefined) {
  overrideUsernameLower = username ? username.trim().toLowerCase() : '';
  overrideBadge = badge ? normalizeBadge(badge) : null;
}

export function invalidateUserBadge(username: string | null | undefined) {
  if (!username) return;
  const lower = username.trim().toLowerCase();
  const encoded = encodeURIComponent(username).toLowerCase();
  for (const key of [...cache.keys()]) {
    const lk = key.toLowerCase();
    if (lk.includes(`username=${encoded}`) || lk.includes(`username=${lower}`)) {
      cache.delete(key);
    }
  }
  for (const alias of [...registeredAliases]) {
    const la = alias.toLowerCase();
    if (la.includes(lower) || la.includes(encoded)) {
      if (Assets.cache.has(alias)) Assets.cache.remove(alias);
      registeredAliases.delete(alias);
    }
  }
}

export function isBadgeUrl(url: string) {
  return typeof url === 'string' && url.includes('badge-svg');
}

function getLocalOverrideSvg(url: string): string | null {
  if (!overrideUsernameLower || !overrideBadge) return null;
  const m = /[?&]username=([^&]+)/i.exec(url);
  if (!m) return null;
  let uname = m[1];
  try {
    uname = decodeURIComponent(uname);
  } catch {
    /* ignore */
  }
  if (uname.trim().toLowerCase() !== overrideUsernameLower) return null;
  const border = /[?&]border=1(?:&|$)/i.test(url);
  return getBadgeSvg(overrideBadge, border);
}

export function loadBadgeTexture(url: string): Promise<Texture> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      let svg = getLocalOverrideSvg(url);
      if (!svg) {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`badge ${res.status}`);
        svg = await res.text();
      }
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
