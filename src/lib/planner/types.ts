/** Shared types & structure normalization for the Room Auto-Layout Planner. */

export type PlannedStructureType =
  | 'spawn'
  | 'extension'
  | 'road'
  | 'constructedWall'
  | 'rampart'
  | 'link'
  | 'storage'
  | 'tower'
  | 'observer'
  | 'powerSpawn'
  | 'extractor'
  | 'lab'
  | 'terminal'
  | 'container'
  | 'nuker'
  | 'factory';

export interface PlannedBuilding {
  type: PlannedStructureType;
  x: number;
  y: number;
  /** Optional minimum RCL (1..8) for staged RCL filtering */
  rcl?: number;
  /** Optional short annotation shown in hover/summary */
  label?: string;
  /** True when the planned tile falls on a terrain wall */
  onWall?: boolean;
}

export interface PlannerStrategy {
  id: string;
  name: string;
  description?: string;
  code: string;
  updatedAt: number;
}

export interface PlannerTerminalNode {
  x: number;
  y: number;
  id?: string;
  active?: boolean;
  hits?: number;
  hitsMax?: number;
}

export interface PlannerRoomSnapshot {
  roomName: string;
  terrain: string;
  controller: { x: number; y: number } | null;
  sources: { x: number; y: number; id?: string }[];
  mineral: { x: number; y: number; mineralType?: string; density?: number } | null;
  terminalNode: PlannerTerminalNode | null;
  terminalNodes: PlannerTerminalNode[];
  objects: { type: string; x: number; y: number; id?: string; user?: string }[];
}

export interface PlannerRunResult {
  roomName: string;
  strategyId: string;
  strategyName: string;
  buildings: PlannedBuilding[];
  counts: Record<string, number>;
  wallConflicts: number;
  durationMs: number;
  logs: string[];
  error: string | null;
}

const STRUCTURE_ALIASES: Record<string, PlannedStructureType> = {
  spawn: 'spawn',
  extension: 'extension',
  ext: 'extension',
  road: 'road',
  constructedwall: 'constructedWall',
  wall: 'constructedWall',
  constructed_wall: 'constructedWall',
  rampart: 'rampart',
  ram: 'rampart',
  link: 'link',
  storage: 'storage',
  tower: 'tower',
  observer: 'observer',
  powerspawn: 'powerSpawn',
  power_spawn: 'powerSpawn',
  extractor: 'extractor',
  lab: 'lab',
  terminal: 'terminal',
  container: 'container',
  nuker: 'nuker',
  factory: 'factory',
};

export function normalizeStructureType(raw: unknown): PlannedStructureType | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().replace(/^STRUCTURE_/i, '').toLowerCase();
  return STRUCTURE_ALIASES[key] ?? null;
}
