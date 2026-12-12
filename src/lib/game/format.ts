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
  H: '#CCCCCC',
  O: '#CCCCCC',
  U: '#50D7F9',
  L: '#00F4A2',
  K: '#A071FF',
  Z: '#FDD388',
  X: '#FF7B7B',
  G: '#FFFFFF',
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

export function fmtNum(n: number | undefined | null): string {
  if (n === undefined || n === null || isNaN(n as number)) return '—';
  return Math.round(n).toLocaleString('en-US');
}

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
