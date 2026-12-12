/** Formatting helpers and game constants used by the UI. */

export const GCL_POW = 2.4;
export const GCL_MULTIPLY = 1000000;
export const POWER_LEVEL_MULTIPLY = 1000;
export const POWER_LEVEL_POW = 2;

export function gclLevel(gcl: number) {
  const level = Math.floor(Math.pow((gcl || 0) / GCL_MULTIPLY, 1 / GCL_POW)) + 1;
  const base = Math.pow(level - 1, GCL_POW) * GCL_MULTIPLY;
  const next = Math.pow(level, GCL_POW) * GCL_MULTIPLY;
  return { level, progress: gcl - base, total: next - base, progressPct: ((gcl - base) / (next - base)) * 100 };
}

export function gplLevel(power: number) {
  const level = Math.floor(Math.pow((power || 0) / POWER_LEVEL_MULTIPLY, 1 / POWER_LEVEL_POW));
  const base = Math.pow(level, POWER_LEVEL_POW) * POWER_LEVEL_MULTIPLY;
  const next = Math.pow(level + 1, POWER_LEVEL_POW) * POWER_LEVEL_MULTIPLY;
  return { level, progress: power - base, total: next - base, progressPct: ((power - base) / (next - base)) * 100 };
}

export const CONTROLLER_LEVELS: Record<number, number> = {
  1: 200,
  2: 45000,
  3: 135000,
  4: 405000,
  5: 1215000,
  6: 3645000,
  7: 10935000,
};

export const CONTROLLER_STRUCTURES: Record<string, Record<number, number>> = {
  spawn: { 0: 0, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 2, 8: 3 },
  extension: { 0: 0, 1: 0, 2: 5, 3: 10, 4: 20, 5: 30, 6: 40, 7: 50, 8: 60 },
  link: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 2, 6: 3, 7: 4, 8: 6 },
  road: { 0: 2500, 1: 2500, 2: 2500, 3: 2500, 4: 2500, 5: 2500, 6: 2500, 7: 2500, 8: 2500 },
  constructedWall: { 1: 0, 2: 2500, 3: 2500, 4: 2500, 5: 2500, 6: 2500, 7: 2500, 8: 2500 },
  rampart: { 1: 0, 2: 2500, 3: 2500, 4: 2500, 5: 2500, 6: 2500, 7: 2500, 8: 2500 },
  storage: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1 },
  tower: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 2, 6: 2, 7: 3, 8: 6 },
  observer: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 1 },
  powerSpawn: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 1 },
  extractor: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 1, 7: 1, 8: 1 },
  terminal: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 1, 7: 1, 8: 1 },
  lab: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 3, 7: 6, 8: 10 },
  container: { 0: 5, 1: 5, 2: 5, 3: 5, 4: 5, 5: 5, 6: 5, 7: 5, 8: 5 },
  nuker: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 1 },
  factory: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 1, 8: 1 },
};

export const STRUCTURE_NAMES: Record<string, string> = {
  spawn: 'Spawn',
  extension: 'Extension',
  road: 'Road',
  constructedWall: 'Wall',
  rampart: 'Rampart',
  container: 'Container',
  tower: 'Tower',
  storage: 'Storage',
  link: 'Link',
  extractor: 'Extractor',
  terminal: 'Terminal',
  lab: 'Lab',
  factory: 'Factory',
  observer: 'Observer',
  powerSpawn: 'Power Spawn',
  nuker: 'Nuker',
};

export const BODYPART_COLORS: Record<string, string> = {
  move: '#a9b7c6',
  work: '#ffe56d',
  carry: '#777',
  attack: '#f93842',
  ranged_attack: '#5d80b2',
  heal: '#65fd62',
  claim: '#b99cfb',
  tough: '#fff',
};

export const FLAG_COLORS: Record<number, string> = {
  1: '#F44336',
  2: '#9C27B0',
  3: '#2196F3',
  4: '#00BCD4',
  5: '#4CAF50',
  6: '#FFEB3B',
  7: '#FF9800',
  8: '#795548',
  9: '#9E9E9E',
  10: '#FFFFFF',
};
export const FLAG_COLOR_NAMES: Record<number, string> = {
  1: 'red',
  2: 'purple',
  3: 'blue',
  4: 'cyan',
  5: 'green',
  6: 'yellow',
  7: 'orange',
  8: 'brown',
  9: 'grey',
  10: 'white',
};

export const MINERAL_COLORS: Record<string, { text: string; fill: string }> = {
  H: { text: '#CCCCCC', fill: '#4D4D4D' },
  O: { text: '#CCCCCC', fill: '#4D4D4D' },
  U: { text: '#88D6F7', fill: '#1B617F' },
  L: { text: '#89F4A5', fill: '#3F6147' },
  K: { text: '#9370FF', fill: '#331A80' },
  Z: { text: '#F2D28B', fill: '#594D33' },
  X: { text: '#FF7A7A', fill: '#4F2626' },
};

export const RESOURCE_COLORS: Record<string, string> = {
  energy: '#FFE56D',
  power: '#FF1930',
  ops: '#FF6D6D',
  token: '#FFD180',
  cpuUnlock: '#47B165',
  pixel: '#FF7378',
  accessKey: '#CCBC30',
  H: '#CCCCCC',
  O: '#CCCCCC',
  OH: '#CCCCCC',
  U: '#50D7F9',
  L: '#00F4A2',
  K: '#A071FF',
  Z: '#FDD388',
  X: '#FF7B7B',
  G: '#FFFFFF',
  ZK: '#D0B4C8',
  UL: '#4AE6CA',
  battery: '#FFE56D',
  reductant: '#CCCCCC',
  oxidant: '#CCCCCC',
  utrium_bar: '#50D7F9',
  lemergium_bar: '#00F4A2',
  keanium_bar: '#A071FF',
  zynthium_bar: '#FDD388',
  purifier: '#FF7B7B',
  ghodium_melt: '#FFFFFF',
  composite: '#E6E6E6',
  crystal: '#E6E6E6',
  liquid: '#E6E6E6',
  silicon: '#4FB3FF',
  wire: '#4FB3FF',
  switch: '#4FB3FF',
  transistor: '#4FB3FF',
  microchip: '#4FB3FF',
  circuit: '#4FB3FF',
  device: '#4FB3FF',
  metal: '#B5895A',
  alloy: '#B5895A',
  tube: '#B5895A',
  fixtures: '#B5895A',
  frame: '#B5895A',
  hydraulics: '#B5895A',
  machine: '#B5895A',
  biomass: '#84B012',
  cell: '#84B012',
  phlegm: '#84B012',
  tissue: '#84B012',
  muscle: '#84B012',
  organoid: '#84B012',
  organism: '#84B012',
  mist: '#DA6BF5',
  condensate: '#DA6BF5',
  concentrate: '#DA6BF5',
  extract: '#DA6BF5',
  spirit: '#DA6BF5',
  emanation: '#DA6BF5',
  essence: '#DA6BF5',
};

export function resourceColor(r: string): string {
  if (RESOURCE_COLORS[r]) return RESOURCE_COLORS[r];
  if (/U/.test(r)) return '#50D7F9';
  if (/L/.test(r)) return '#00F4A2';
  if (/K/.test(r)) return '#A071FF';
  if (/Z/.test(r)) return '#FDD388';
  if (/G/.test(r)) return '#FFFFFF';
  return '#aaa';
}

/**
 * Canonical resource ordering shared by Storage/Terminal/Carry views and Market:
 *  1. Core resources (energy, power, ops) & intershard account resources
 *  2. Boost compounds sorted strictly T3 -> T2 -> T1 (grouped by U/K/L/Z/G families)
 *  3. Lab synthesis intermediates (OH, ZK, UL)
 *  4. Raw minerals & Ghodium (H, O, U, K, L, Z, X, G)
 *  5. Compressed bars & common factory intermediates
 *  6. Deposit commodity chains grouped by family (Silicon, Metal, Biomass, Mist)
 */
export const RESOURCE_SORT_LIST: readonly string[] = [
  // Core
  'energy', 'power', 'ops',
  // Intershard / Account
  'token', 'cpuUnlock', 'pixel', 'accessKey',
  // T3 Boosts
  'XUH2O', 'XUHO2',
  'XKH2O', 'XKHO2',
  'XLH2O', 'XLHO2',
  'XZH2O', 'XZHO2',
  'XGH2O', 'XGHO2',
  // T2 Boosts
  'UH2O', 'UHO2',
  'KH2O', 'KHO2',
  'LH2O', 'LHO2',
  'ZH2O', 'ZHO2',
  'GH2O', 'GHO2',
  // T1 Boosts
  'UH', 'UO',
  'KH', 'KO',
  'LH', 'LO',
  'ZH', 'ZO',
  'GH', 'GO',
  // Lab synthesis base compounds
  'OH', 'ZK', 'UL',
  // Raw minerals
  'H', 'O', 'U', 'K', 'L', 'Z', 'X', 'G',
  // Compressed bars & common factory intermediates
  'battery',
  'reductant', 'oxidant',
  'utrium_bar', 'keanium_bar', 'lemergium_bar', 'zynthium_bar', 'purifier', 'ghodium_melt',
  'composite', 'crystal', 'liquid',
  // Commodity chains (grouped by deposit chain)
  'silicon', 'wire', 'switch', 'transistor', 'microchip', 'circuit', 'device',
  'metal', 'alloy', 'tube', 'fixtures', 'frame', 'hydraulics', 'machine',
  'biomass', 'cell', 'phlegm', 'tissue', 'muscle', 'organoid', 'organism',
  'mist', 'condensate', 'concentrate', 'extract', 'spirit', 'emanation', 'essence',
];

const RESOURCE_RANK_MAP = new Map<string, number>(RESOURCE_SORT_LIST.map((r, i) => [r, i]));

const T3_SET = new Set(['XUH2O', 'XUHO2', 'XKH2O', 'XKHO2', 'XLH2O', 'XLHO2', 'XZH2O', 'XZHO2', 'XGH2O', 'XGHO2']);
const T2_SET = new Set(['UH2O', 'UHO2', 'KH2O', 'KHO2', 'LH2O', 'LHO2', 'ZH2O', 'ZHO2', 'GH2O', 'GHO2']);
const T1_SET = new Set(['UH', 'UO', 'KH', 'KO', 'LH', 'LO', 'ZH', 'ZO', 'GH', 'GO']);

export function resourceTier(r: string): 'T3' | 'T2' | 'T1' | null {
  if (T3_SET.has(r)) return 'T3';
  if (T2_SET.has(r)) return 'T2';
  if (T1_SET.has(r)) return 'T1';
  return null;
}

export function resourceSortRank(r: string): number {
  const rank = RESOURCE_RANK_MAP.get(r);
  return rank !== undefined ? rank : 10000;
}

export function compareResources(a: string, b: string): number {
  const ra = resourceSortRank(a);
  const rb = resourceSortRank(b);
  if (ra !== rb) return ra - rb;
  return a.localeCompare(b);
}

export function fmtNum(n: number | undefined | null): string {
  if (n === undefined || n === null || isNaN(n as number)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

/**
 * Exact port of official Screeps Angular `round` filter (`build.min.js`):
 *  - < 10,000 -> integer ("5000", "9999")
 *  - 10K..99.9K -> 1 decimal ("10.0K", "50.5K")
 *  - 100K..999K -> integer ("500K")
 *  - 1.00M..9.99M -> 2 decimals ("1.25M")
 *  - 10.0M..99.9M -> 1 decimal ("12.5M")
 *  - 100M..999M -> integer ("300M")
 */
export function fmtRound(n: number | undefined | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—';
  const v = Math.round(n);
  const abs = Math.abs(v);
  if (abs < 10000) return String(v);
  const sign = v < 0 ? '-' : '';
  const t = Math.floor(Math.log10(abs));
  const o = Math.min(3, Math.floor(t / 3));
  let r = 100;
  if (t - 3 * o > 0) r = 10;
  if (t - 3 * o > 1) r = 1;
  let s = String(Math.floor((abs / Math.pow(10, 3 * o)) * r) / r);
  if (s.length < 3 && !s.includes('.')) s += '.0';
  const suffix = ['', 'K', 'M', 'B'][o] || '';
  return sign + s + suffix;
}

export const RESOURCE_NAMES: Record<string, string> = {
  energy: 'Energy',
  power: 'Power',
  ops: 'Ops',
  token: 'Subscription token',
  cpuUnlock: 'CPU Unlock',
  pixel: 'Pixel',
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
  ZK: 'Zynthium keanite',
  UL: 'Utrium lemergite',
  UH: 'Utrium hydride',
  UO: 'Utrium oxide',
  KH: 'Keanium hydride',
  KO: 'Keanium oxide',
  LH: 'Lemergium hydride',
  LO: 'Lemergium oxide',
  ZH: 'Zynthium hydride',
  ZO: 'Zynthium oxide',
  GH: 'Ghodium hydride',
  GO: 'Ghodium oxide',
  UH2O: 'Utrium acid',
  UHO2: 'Utrium alkalide',
  KH2O: 'Keanium acid',
  KHO2: 'Keanium alkalide',
  LH2O: 'Lemergium acid',
  LHO2: 'Lemergium alkalide',
  ZH2O: 'Zynthium acid',
  ZHO2: 'Zynthium alkalide',
  GH2O: 'Ghodium acid',
  GHO2: 'Ghodium alkalide',
  XUH2O: 'Catalyzed utrium acid',
  XUHO2: 'Catalyzed utrium alkalide',
  XKH2O: 'Catalyzed keanium acid',
  XKHO2: 'Catalyzed keanium alkalide',
  XLH2O: 'Catalyzed lemergium acid',
  XLHO2: 'Catalyzed lemergium alkalide',
  XZH2O: 'Catalyzed zynthium acid',
  XZHO2: 'Catalyzed zynthium alkalide',
  XGH2O: 'Catalyzed ghodium acid',
  XGHO2: 'Catalyzed ghodium alkalide',
  battery: 'Battery',
  utrium_bar: 'Utrium bar',
  lemergium_bar: 'Lemergium bar',
  zynthium_bar: 'Zynthium bar',
  keanium_bar: 'Keanium bar',
  ghodium_melt: 'Ghodium melt',
  oxidant: 'Oxidant',
  reductant: 'Reductant',
  purifier: 'Purifier',
  composite: 'Composite',
  crystal: 'Crystal',
  liquid: 'Liquid',
  silicon: 'Silicon',
  metal: 'Metal',
  biomass: 'Biomass',
  mist: 'Mist',
  wire: 'Wire',
  switch: 'Switch',
  transistor: 'Transistor',
  microchip: 'Microchip',
  circuit: 'Circuit',
  device: 'Device',
  alloy: 'Alloy',
  tube: 'Tube',
  fixtures: 'Fixtures',
  frame: 'Frame',
  hydraulics: 'Hydraulics',
  machine: 'Machine',
  cell: 'Cell',
  phlegm: 'Phlegm',
  tissue: 'Tissue',
  muscle: 'Muscle',
  organoid: 'Organoid',
  organism: 'Organism',
  condensate: 'Condensate',
  concentrate: 'Concentrate',
  extract: 'Extract',
  spirit: 'Spirit',
  emanation: 'Emanation',
  essence: 'Essence',
};

export function fmtShort(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(1) + 'K';
  return String(Math.round(n));
}

export function fmtTicks(ticks: number, tickRate = 0): string {
  if (!tickRate) return `${fmtNum(ticks)} ticks`;
  const s = ticks * tickRate;
  if (s < 90) return `${fmtNum(ticks)} ticks (${Math.round(s)}s)`;
  if (s < 5400) return `${fmtNum(ticks)} ticks (${Math.round(s / 60)}m)`;
  if (s < 172800) return `${fmtNum(ticks)} ticks (${(s / 3600).toFixed(1)}h)`;
  return `${fmtNum(ticks)} ticks (${(s / 86400).toFixed(1)}d)`;
}

export function fmtDate(ts: number | string | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleString();
}
