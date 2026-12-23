/** Shared helpers for full-screen pages under src/ui/pages/. */
import { session } from '../../lib/state/session.svelte';
import { ui } from '../../lib/state/ui.svelte';
import { proxify } from '../../lib/api/http';
import { resourceSortRank } from '../../lib/game/format';
import { badgeToDataUrl, normalizeBadge } from '../../lib/game/badgeSvg';

export { resourceSortRank };

/** Proxied URL (or instant local SVG data URL for current user) for a player's badge SVG. */
export function badgeUrl(username: string | undefined | null, border = true): string {
  const v = session.badgeVersion;
  if (!username || !session.server?.url) return '';
  const isSelf =
    Boolean(session.user?.username) &&
    username.trim().toLowerCase() === String(session.user.username).trim().toLowerCase();
  if (isSelf && session.user?.badge && (!session.isOfficial || session.resolvedOfficialBadge)) {
    return badgeToDataUrl(normalizeBadge(session.user.badge), border);
  }
  const base = session.server.url.endsWith('/') ? session.server.url : session.server.url + '/';
  const b = border ? '&border=1' : '';
  const bust = isSelf && v > 0 ? `&_v=${v}` : '';
  return proxify(`${base}api/user/badge-svg?username=${encodeURIComponent(username)}${b}${bust}`);
}

/** Navigate from any full-screen page directly to a room in the unified world view. */
export function jumpToRoom(room: string, shard?: string | null) {
  if (!room) return;
  if (shard && shard !== session.shard) {
    session.setShard(shard);
  }
  ui.page = 'world';
  ui.world?.goToRoom(room, { roomPx: 800 });
}

/** Format market prices with meaningful precision (up to 3 decimals). */
export function fmtPrice(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (abs >= 1) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 4 });
}

/** Format credit balances and deltas cleanly. */
export function fmtCredits(n: number | undefined | null, showSign = false): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  const sign = showSign && n > 0 ? '+' : '';
  const abs = Math.abs(n);
  if (abs >= 1e6) {
    return sign + n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }
  return sign + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
}

/** Short relative or calendar timestamp for lists and chat bubbles. */
export function fmtRelTime(ts: number | string | Date | undefined | null): string {
  if (!ts) return '';
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const diff = Date.now() - d.getTime();
  if (diff < 60_000 && diff >= 0) return 'just now';
  if (diff < 3_600_000 && diff >= 0) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000 && diff >= 0) return `${Math.floor(diff / 3_600_000)}h ago`;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}

export const RESOURCE_LABELS: Record<string, string> = {
  energy: 'Energy',
  power: 'Power',
  ops: 'Ops',
  token: 'Subscription Token',
  pixel: 'Pixel',
  cpuUnlock: 'CPU Unlock',
  accessKey: 'Access Key',
  H: 'Hydrogen',
  O: 'Oxygen',
  U: 'Utrium',
  L: 'Lemergium',
  K: 'Keanium',
  Z: 'Zynthium',
  X: 'Catalyst',
  G: 'Ghodium',
  OH: 'Hydroxide',
  ZK: 'Zynthium Keanite',
  UL: 'Utrium Lemergite',
  UH: 'Utrium Hydride',
  UO: 'Utrium Oxide',
  KH: 'Keanium Hydride',
  KO: 'Keanium Oxide',
  LH: 'Lemergium Hydride',
  LO: 'Lemergium Oxide',
  ZH: 'Zynthium Hydride',
  ZO: 'Zynthium Oxide',
  GH: 'Ghodium Hydride',
  GO: 'Ghodium Oxide',
  UH2O: 'Utrium Acid',
  UHO2: 'Utrium Alkalide',
  KH2O: 'Keanium Acid',
  KHO2: 'Keanium Alkalide',
  LH2O: 'Lemergium Acid',
  LHO2: 'Lemergium Alkalide',
  ZH2O: 'Zynthium Acid',
  ZHO2: 'Zynthium Alkalide',
  GH2O: 'Ghodium Acid',
  GHO2: 'Ghodium Alkalide',
  XUH2O: 'Catalyzed Utrium Acid',
  XUHO2: 'Catalyzed Utrium Alkalide',
  XKH2O: 'Catalyzed Keanium Acid',
  XKHO2: 'Catalyzed Keanium Alkalide',
  XLH2O: 'Catalyzed Lemergium Acid',
  XLHO2: 'Catalyzed Lemergium Alkalide',
  XZH2O: 'Catalyzed Zynthium Acid',
  XZHO2: 'Catalyzed Zynthium Alkalide',
  XGH2O: 'Catalyzed Ghodium Acid',
  XGHO2: 'Catalyzed Ghodium Alkalide',
  battery: 'Battery',
  utrium_bar: 'Utrium Bar',
  lemergium_bar: 'Lemergium Bar',
  zynthium_bar: 'Zynthium Bar',
  keanium_bar: 'Keanium Bar',
  ghodium_melt: 'Ghodium Melt',
  oxidant: 'Oxidant',
  reductant: 'Reductant',
  purifier: 'Purifier',
  composite: 'Composite',
  crystal: 'Crystal',
  liquid: 'Liquid',
  metal: 'Metal',
  alloy: 'Alloy',
  tube: 'Tube',
  fixtures: 'Fixtures',
  frame: 'Frame',
  hydraulics: 'Hydraulics',
  machine: 'Machine',
  biomass: 'Biomass',
  cell: 'Cell',
  phlegm: 'Phlegm',
  tissue: 'Tissue',
  muscle: 'Muscle',
  organoid: 'Organoid',
  organism: 'Organism',
  silicon: 'Silicon',
  wire: 'Wire',
  switch: 'Switch',
  transistor: 'Transistor',
  microchip: 'Microchip',
  circuit: 'Circuit',
  device: 'Device',
  mist: 'Mist',
  condensate: 'Condensate',
  concentrate: 'Concentrate',
  extract: 'Extract',
  spirit: 'Spirit',
  emanation: 'Emanation',
  essence: 'Essence',
};
