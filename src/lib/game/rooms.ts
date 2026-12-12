/** Room name / coordinate helpers. World units: 1 cell = CELL_SIZE (100) units, 1 room = 50 cells. */

export const CELL_SIZE = 100;
export const ROOM_CELLS = 50;
export const ROOM_SIZE = CELL_SIZE * ROOM_CELLS; // 5000 world units

const ROOM_RE = /^([WE])(\d+)([NS])(\d+)$/;

export function isRoomName(name: string): boolean {
  return ROOM_RE.test(name);
}

/** W0 -> -1, E0 -> 0, N0 -> -1, S0 -> 0 (same as @screeps/common roomNameToXY). */
export function roomToXY(name: string): [number, number] {
  const m = ROOM_RE.exec(name.toUpperCase());
  if (!m) return [NaN, NaN];
  const [, h, xs, v, ys] = m;
  const x = h === 'W' ? -Number(xs) - 1 : Number(xs);
  const y = v === 'N' ? -Number(ys) - 1 : Number(ys);
  return [x, y];
}

export function xyToRoom(x: number, y: number): string {
  const h = x < 0 ? `W${-x - 1}` : `E${x}`;
  const v = y < 0 ? `N${-y - 1}` : `S${y}`;
  return h + v;
}

/** World-unit origin (top-left corner) of a room. */
export function roomOrigin(name: string): [number, number] {
  const [x, y] = roomToXY(name);
  return [x * ROOM_SIZE, y * ROOM_SIZE];
}

/** Returns room name + cell coordinates for a world position (world units). */
export function worldToRoomPos(wx: number, wy: number): { room: string; x: number; y: number; rx: number; ry: number } {
  const rx = Math.floor(wx / ROOM_SIZE);
  const ry = Math.floor(wy / ROOM_SIZE);
  const x = Math.floor((wx - rx * ROOM_SIZE) / CELL_SIZE);
  const y = Math.floor((wy - ry * ROOM_SIZE) / CELL_SIZE);
  return { room: xyToRoom(rx, ry), x, y, rx, ry };
}

/** Highway rooms: x or y coordinate divisible by 10. */
export function isHighway(name: string): boolean {
  const m = ROOM_RE.exec(name);
  if (!m) return false;
  return Number(m[2]) % 10 === 0 || Number(m[4]) % 10 === 0;
}

/** Source keeper / center rooms of a sector (4..6 within sector). */
export function isCenterOrSK(name: string): boolean {
  const m = ROOM_RE.exec(name);
  if (!m) return false;
  const fx = Number(m[2]) % 10;
  const fy = Number(m[4]) % 10;
  return fx >= 4 && fx <= 6 && fy >= 4 && fy <= 6;
}

export function terrainAt(encoded: string, x: number, y: number): 'plain' | 'wall' | 'swamp' {
  const c = Number(encoded.charAt(y * 50 + x));
  if (c & 1) return 'wall';
  if (c & 2) return 'swamp';
  return 'plain';
}
