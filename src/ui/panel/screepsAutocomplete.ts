/**
 * Screeps API autocomplete source and official tomorrow_night CodeMirror 6 theme.
 */
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

const GLOBAL_COMPLETIONS: Completion[] = [
  { label: 'Game', type: 'variable', detail: 'Screeps global Game object' },
  { label: 'Memory', type: 'variable', detail: 'Persistent JSON memory object' },
  { label: 'RawMemory', type: 'variable', detail: 'Raw string & segments memory API' },
  { label: 'InterShardMemory', type: 'variable', detail: 'Cross-shard memory API' },
  { label: 'PathFinder', type: 'class', detail: 'Fast pathfinding API' },
  { label: 'Room', type: 'class', detail: 'Room prototype' },
  { label: 'RoomPosition', type: 'class', detail: 'new RoomPosition(x, y, roomName)' },
  { label: 'RoomVisual', type: 'class', detail: 'new RoomVisual(roomName?)' },
  { label: 'RoomTerrain', type: 'class', detail: 'new Room.Terrain(roomName)' },
  { label: 'Creep', type: 'class', detail: 'Creep prototype' },
  { label: 'PowerCreep', type: 'class', detail: 'PowerCreep prototype' },
  { label: 'Structure', type: 'class', detail: 'Base structure prototype' },
  { label: 'StructureSpawn', type: 'class', detail: 'Spawn prototype' },
  { label: 'StructureTower', type: 'class', detail: 'Tower prototype' },
  { label: 'StructureController', type: 'class', detail: 'Controller prototype' },
  { label: 'StructureLink', type: 'class', detail: 'Link prototype' },
  { label: 'StructureLab', type: 'class', detail: 'Lab prototype' },
  { label: 'StructureTerminal', type: 'class', detail: 'Terminal prototype' },
  { label: 'StructureStorage', type: 'class', detail: 'Storage prototype' },
  { label: 'StructureFactory', type: 'class', detail: 'Factory prototype' },
  { label: 'StructureObserver', type: 'class', detail: 'Observer prototype' },
  { label: 'StructureNuker', type: 'class', detail: 'Nuker prototype' },
  { label: 'StructurePowerSpawn', type: 'class', detail: 'PowerSpawn prototype' },
  { label: 'StructureRampart', type: 'class', detail: 'Rampart prototype' },
  { label: 'Source', type: 'class', detail: 'Energy source' },
  { label: 'Mineral', type: 'class', detail: 'Mineral deposit' },
  { label: 'Flag', type: 'class', detail: 'Flag object' },
  { label: 'ConstructionSite', type: 'class', detail: 'Construction site' },
  { label: 'Resource', type: 'class', detail: 'Dropped resource' },
  { label: 'Tombstone', type: 'class', detail: 'Creep tombstone' },
  { label: 'Ruin', type: 'class', detail: 'Destroyed structure ruin' },
  { label: 'module.exports.loop', type: 'function', detail: 'Main tick entry point', apply: 'module.exports.loop = function () {\n  \n};' },
  { label: 'require', type: 'function', detail: 'Load module' },
  { label: 'console.log', type: 'function', detail: 'Log to Screeps console' },
];

const CONSTANT_NAMES = [
  // Return codes
  'OK', 'ERR_NOT_OWNER', 'ERR_NO_PATH', 'ERR_NAME_EXISTS', 'ERR_BUSY',
  'ERR_NOT_FOUND', 'ERR_NOT_ENOUGH_ENERGY', 'ERR_NOT_ENOUGH_RESOURCES',
  'ERR_INVALID_TARGET', 'ERR_FULL', 'ERR_NOT_IN_RANGE', 'ERR_INVALID_ARGS',
  'ERR_TIRED', 'ERR_NO_BODYPART', 'ERR_NOT_ENOUGH_EXTENSIONS', 'ERR_RCL_NOT_ENOUGH',
  'ERR_GCL_NOT_ENOUGH',
  // FIND_*
  'FIND_EXIT_TOP', 'FIND_EXIT_RIGHT', 'FIND_EXIT_BOTTOM', 'FIND_EXIT_LEFT', 'FIND_EXIT',
  'FIND_CREEPS', 'FIND_MY_CREEPS', 'FIND_HOSTILE_CREEPS',
  'FIND_SOURCES_ACTIVE', 'FIND_SOURCES', 'FIND_DROPPED_RESOURCES',
  'FIND_STRUCTURES', 'FIND_MY_STRUCTURES', 'FIND_HOSTILE_STRUCTURES',
  'FIND_FLAGS', 'FIND_CONSTRUCTION_SITES', 'FIND_MY_SPAWNS', 'FIND_HOSTILE_SPAWNS',
  'FIND_MY_CONSTRUCTION_SITES', 'FIND_HOSTILE_CONSTRUCTION_SITES',
  'FIND_MINERALS', 'FIND_NUKES', 'FIND_TOMBSTONES', 'FIND_POWER_CREEPS',
  'FIND_MY_POWER_CREEPS', 'FIND_HOSTILE_POWER_CREEPS', 'FIND_DEPOSITS', 'FIND_RUINS',
  // Directions
  'TOP', 'TOP_RIGHT', 'RIGHT', 'BOTTOM_RIGHT', 'BOTTOM', 'BOTTOM_LEFT', 'LEFT', 'TOP_LEFT',
  // Colors
  'COLOR_RED', 'COLOR_PURPLE', 'COLOR_BLUE', 'COLOR_CYAN', 'COLOR_GREEN',
  'COLOR_YELLOW', 'COLOR_ORANGE', 'COLOR_BROWN', 'COLOR_GREY', 'COLOR_WHITE',
  // LOOK_*
  'LOOK_CREEPS', 'LOOK_ENERGY', 'LOOK_RESOURCES', 'LOOK_SOURCES', 'LOOK_MINERALS',
  'LOOK_DEPOSITS', 'LOOK_STRUCTURES', 'LOOK_FLAGS', 'LOOK_CONSTRUCTION_SITES',
  'LOOK_NUKES', 'LOOK_TERRAIN', 'LOOK_TOMBSTONES', 'LOOK_POWER_CREEPS', 'LOOK_RUINS',
  // Body parts
  'MOVE', 'WORK', 'CARRY', 'ATTACK', 'RANGED_ATTACK', 'TOUGH', 'HEAL', 'CLAIM',
  'BODYPART_COST', 'MAX_CREEP_SIZE',
  // Structures
  'STRUCTURE_SPAWN', 'STRUCTURE_EXTENSION', 'STRUCTURE_ROAD', 'STRUCTURE_WALL',
  'STRUCTURE_RAMPART', 'STRUCTURE_KEEPER_LAIR', 'STRUCTURE_PORTAL', 'STRUCTURE_CONTROLLER',
  'STRUCTURE_LINK', 'STRUCTURE_STORAGE', 'STRUCTURE_TOWER', 'STRUCTURE_OBSERVER',
  'STRUCTURE_POWER_BANK', 'STRUCTURE_POWER_SPAWN', 'STRUCTURE_EXTRACTOR',
  'STRUCTURE_LAB', 'STRUCTURE_TERMINAL', 'STRUCTURE_CONTAINER', 'STRUCTURE_NUKER',
  'STRUCTURE_FACTORY', 'STRUCTURE_INVADER_CORE',
  'CONSTRUCTION_COST', 'CONTROLLER_LEVELS', 'CONTROLLER_STRUCTURES',
  // Resources
  'RESOURCE_ENERGY', 'RESOURCE_POWER', 'RESOURCE_OPS',
  'RESOURCE_HYDROGEN', 'RESOURCE_OXYGEN', 'RESOURCE_UTRIUM', 'RESOURCE_LEMERGIUM',
  'RESOURCE_KEANIUM', 'RESOURCE_ZYNTHIUM', 'RESOURCE_CATALYST', 'RESOURCE_GHODIUM',
  'RESOURCES_ALL', 'REACTIONS', 'BOOSTS',
  // Terrain & Market
  'TERRAIN_MASK_WALL', 'TERRAIN_MASK_SWAMP', 'TERRAIN_MASK_LAVA',
  'ORDER_SELL', 'ORDER_BUY',
  // Power
  'PWR_GENERATE_OPS', 'PWR_OPERATE_SPAWN', 'PWR_OPERATE_TOWER', 'PWR_OPERATE_STORAGE',
  'PWR_OPERATE_LAB', 'PWR_OPERATE_EXTENSION', 'PWR_OPERATE_OBSERVER', 'PWR_OPERATE_TERMINAL',
  'PWR_DISRUPT_SPAWN', 'PWR_DISRUPT_TOWER', 'PWR_DISRUPT_SOURCE', 'PWR_SHIELD',
  'PWR_REGEN_SOURCE', 'PWR_REGEN_MINERAL', 'PWR_DISRUPT_TERMINAL', 'PWR_OPERATE_POWER',
  'PWR_FORTIFY', 'PWR_OPERATE_CONTROLLER', 'PWR_OPERATE_FACTORY',
];

const CONSTANT_COMPLETIONS: Completion[] = CONSTANT_NAMES.map((label) => ({
  label,
  type: 'constant',
  detail: 'Screeps constant',
}));

const MEMBER_COMPLETIONS: Record<string, Completion[]> = {
  Game: [
    { label: 'creeps', type: 'property', detail: 'Record<string, Creep>' },
    { label: 'rooms', type: 'property', detail: 'Record<string, Room>' },
    { label: 'spawns', type: 'property', detail: 'Record<string, StructureSpawn>' },
    { label: 'structures', type: 'property', detail: 'Record<string, Structure>' },
    { label: 'constructionSites', type: 'property', detail: 'Record<string, ConstructionSite>' },
    { label: 'flags', type: 'property', detail: 'Record<string, Flag>' },
    { label: 'powerCreeps', type: 'property', detail: 'Record<string, PowerCreep>' },
    { label: 'time', type: 'property', detail: 'Current game tick' },
    { label: 'cpu', type: 'property', detail: 'CPU API & stats' },
    { label: 'gcl', type: 'property', detail: '{ level, progress, progressTotal }' },
    { label: 'gpl', type: 'property', detail: '{ level, progress, progressTotal }' },
    { label: 'map', type: 'property', detail: 'Game.map API' },
    { label: 'market', type: 'property', detail: 'Game.market API' },
    { label: 'shard', type: 'property', detail: '{ name, type, ptr }' },
    { label: 'resources', type: 'property', detail: 'Account resources' },
    { label: 'getObjectById', type: 'method', detail: '(id: string) => T | null' },
    { label: 'notify', type: 'method', detail: '(message: string, groupInterval?: number)' },
  ],
  'Game.cpu': [
    { label: 'limit', type: 'property', detail: 'CPU limit for current shard' },
    { label: 'tickLimit', type: 'property', detail: 'Available CPU this tick' },
    { label: 'bucket', type: 'property', detail: 'Accumulated unused CPU (max 10000)' },
    { label: 'shardLimits', type: 'property', detail: 'Per-shard CPU limits' },
    { label: 'getUsed', type: 'method', detail: '() => number' },
    { label: 'getHeapStatistics', type: 'method', detail: '() => HeapStatistics' },
    { label: 'halt', type: 'method', detail: 'Reset runtime environment' },
    { label: 'setShardLimits', type: 'method', detail: '(limits: Record<string, number>)' },
    { label: 'generatePixel', type: 'method', detail: 'Convert 10000 bucket to 1 pixel' },
  ],
  'Game.map': [
    { label: 'describeExits', type: 'method', detail: '(roomName: string)' },
    { label: 'findExit', type: 'method', detail: '(fromRoom, toRoom, opts?)' },
    { label: 'findRoute', type: 'method', detail: '(fromRoom, toRoom, opts?)' },
    { label: 'getRoomLinearDistance', type: 'method', detail: '(roomName1, roomName2, continuous?)' },
    { label: 'getRoomTerrain', type: 'method', detail: '(roomName: string) => RoomTerrain' },
    { label: 'getRoomStatus', type: 'method', detail: '(roomName: string)' },
    { label: 'getWorldSize', type: 'method', detail: '() => number' },
    { label: 'visual', type: 'property', detail: 'MapVisual API' },
  ],
  'Game.market': [
    { label: 'credits', type: 'property', detail: 'Available credits' },
    { label: 'orders', type: 'property', detail: 'My active market orders' },
    { label: 'incomingTransactions', type: 'property', detail: 'Recent incoming deals' },
    { label: 'outgoingTransactions', type: 'property', detail: 'Recent outgoing deals' },
    { label: 'calcTransactionCost', type: 'method', detail: '(amount, roomName1, roomName2)' },
    { label: 'cancelOrder', type: 'method', detail: '(orderId: string)' },
    { label: 'changeOrderPrice', type: 'method', detail: '(orderId, newPrice)' },
    { label: 'createOrder', type: 'method', detail: '(params)' },
    { label: 'deal', type: 'method', detail: '(orderId, amount, yourRoomName?)' },
    { label: 'extendOrder', type: 'method', detail: '(orderId, addAmount)' },
    { label: 'getAllOrders', type: 'method', detail: '(filter?)' },
    { label: 'getHistory', type: 'method', detail: '(resourceType?)' },
    { label: 'getOrderById', type: 'method', detail: '(id: string)' },
  ],
  Memory: [
    { label: 'creeps', type: 'property', detail: 'Creep memory map' },
    { label: 'rooms', type: 'property', detail: 'Room memory map' },
    { label: 'spawns', type: 'property', detail: 'Spawn memory map' },
    { label: 'flags', type: 'property', detail: 'Flag memory map' },
  ],
  RawMemory: [
    { label: 'segments', type: 'property', detail: 'Active memory segments (0..99)' },
    { label: 'foreignSegment', type: 'property', detail: 'Loaded foreign segment' },
    { label: 'get', type: 'method', detail: '() => string' },
    { label: 'set', type: 'method', detail: '(value: string)' },
    { label: 'setActiveSegments', type: 'method', detail: '(ids: number[])' },
    { label: 'setActiveForeignSegment', type: 'method', detail: '(username, id?)' },
    { label: 'setDefaultPublicSegment', type: 'method', detail: '(id: number | null)' },
    { label: 'setPublicSegments', type: 'method', detail: '(ids: number[])' },
  ],
  InterShardMemory: [
    { label: 'getLocal', type: 'method', detail: '() => string | undefined' },
    { label: 'setLocal', type: 'method', detail: '(value: string)' },
    { label: 'getRemote', type: 'method', detail: '(shard: string) => string | undefined' },
  ],
  PathFinder: [
    { label: 'search', type: 'method', detail: '(origin, goal, opts?)' },
    { label: 'CostMatrix', type: 'class', detail: 'new PathFinder.CostMatrix()' },
  ],
};

const INSTANCE_METHODS: Completion[] = [
  // Creep methods & props
  { label: 'harvest', type: 'method', detail: '(target: Source | Mineral | Deposit)' },
  { label: 'transfer', type: 'method', detail: '(target, resourceType, amount?)' },
  { label: 'withdraw', type: 'method', detail: '(target, resourceType, amount?)' },
  { label: 'pickup', type: 'method', detail: '(target: Resource)' },
  { label: 'drop', type: 'method', detail: '(resourceType, amount?)' },
  { label: 'build', type: 'method', detail: '(target: ConstructionSite)' },
  { label: 'repair', type: 'method', detail: '(target: Structure)' },
  { label: 'dismantle', type: 'method', detail: '(target: Structure)' },
  { label: 'upgradeController', type: 'method', detail: '(target: StructureController)' },
  { label: 'claimController', type: 'method', detail: '(target: StructureController)' },
  { label: 'reserveController', type: 'method', detail: '(target: StructureController)' },
  { label: 'attackController', type: 'method', detail: '(target: StructureController)' },
  { label: 'signController', type: 'method', detail: '(target, text)' },
  { label: 'moveTo', type: 'method', detail: '(x, y, opts?) | (target, opts?)' },
  { label: 'moveByPath', type: 'method', detail: '(path)' },
  { label: 'move', type: 'method', detail: '(direction)' },
  { label: 'attack', type: 'method', detail: '(target)' },
  { label: 'rangedAttack', type: 'method', detail: '(target)' },
  { label: 'rangedMassAttack', type: 'method', detail: '()' },
  { label: 'heal', type: 'method', detail: '(target)' },
  { label: 'rangedHeal', type: 'method', detail: '(target)' },
  { label: 'say', type: 'method', detail: '(message: string, isPublic?: boolean)' },
  { label: 'suicide', type: 'method', detail: '()' },
  { label: 'getActiveBodyparts', type: 'method', detail: '(type: BodyPartConstant)' },
  { label: 'store', type: 'property', detail: 'Store object' },
  { label: 'getFreeCapacity', type: 'method', detail: '(resource?: ResourceConstant)' },
  { label: 'getUsedCapacity', type: 'method', detail: '(resource?: ResourceConstant)' },
  { label: 'getCapacity', type: 'method', detail: '(resource?: ResourceConstant)' },
  { label: 'ticksToLive', type: 'property', detail: 'Remaining creep ticks' },
  { label: 'fatigue', type: 'property', detail: 'Creep movement fatigue' },
  { label: 'spawning', type: 'property', detail: 'Whether creep is spawning' },
  // Room & RoomPosition methods
  { label: 'find', type: 'method', detail: '(type: FindConstant, opts?)' },
  { label: 'findClosestByPath', type: 'method', detail: '(type | objects, opts?)' },
  { label: 'findClosestByRange', type: 'method', detail: '(type | objects, opts?)' },
  { label: 'findInRange', type: 'method', detail: '(type | objects, range, opts?)' },
  { label: 'findPath', type: 'method', detail: '(fromPos, toPos, opts?)' },
  { label: 'findPathTo', type: 'method', detail: '(target, opts?)' },
  { label: 'lookAt', type: 'method', detail: '(x, y) | (target)' },
  { label: 'lookForAt', type: 'method', detail: '(type, x, y)' },
  { label: 'lookAtArea', type: 'method', detail: '(top, left, bottom, right, asArray?)' },
  { label: 'lookForAtArea', type: 'method', detail: '(type, top, left, bottom, right, asArray?)' },
  { label: 'createConstructionSite', type: 'method', detail: '(x, y, structureType, name?)' },
  { label: 'createFlag', type: 'method', detail: '(x, y, name?, color?, secondaryColor?)' },
  { label: 'getPositionAt', type: 'method', detail: '(x, y) => RoomPosition | null' },
  { label: 'getTerrain', type: 'method', detail: '() => RoomTerrain' },
  { label: 'getRangeTo', type: 'method', detail: '(target) => number' },
  { label: 'inRangeTo', type: 'method', detail: '(target, range) => boolean' },
  { label: 'isNearTo', type: 'method', detail: '(target) => boolean' },
  { label: 'isEqualTo', type: 'method', detail: '(target) => boolean' },
  { label: 'getDirectionTo', type: 'method', detail: '(target) => DirectionConstant' },
  // Spawn / Tower / Structure methods
  { label: 'spawnCreep', type: 'method', detail: '(body, name, opts?)' },
  { label: 'renewCreep', type: 'method', detail: '(target: Creep)' },
  { label: 'recycleCreep', type: 'method', detail: '(target: Creep)' },
  { label: 'transferEnergy', type: 'method', detail: '(target, amount?)' },
  { label: 'runReaction', type: 'method', detail: '(lab1, lab2)' },
  { label: 'boostCreep', type: 'method', detail: '(creep, bodyPartsCount?)' },
  { label: 'observeRoom', type: 'method', detail: '(roomName: string)' },
  { label: 'launchNuke', type: 'method', detail: '(pos: RoomPosition)' },
  { label: 'activateSafeMode', type: 'method', detail: '()' },
  { label: 'energyAvailable', type: 'property', detail: 'Total room spawn/extension energy' },
  { label: 'energyCapacityAvailable', type: 'property', detail: 'Total room energy capacity' },
  { label: 'controller', type: 'property', detail: 'Room controller' },
  { label: 'storage', type: 'property', detail: 'Room storage' },
  { label: 'terminal', type: 'property', detail: 'Room terminal' },
  { label: 'visual', type: 'property', detail: 'RoomVisual instance' },
  { label: 'hits', type: 'property', detail: 'Current hit points' },
  { label: 'hitsMax', type: 'property', detail: 'Max hit points' },
  { label: 'structureType', type: 'property', detail: 'StructureConstant' },
  { label: 'notifyWhenAttacked', type: 'method', detail: '(enabled: boolean)' },
];

export function screepsCompletionSource(context: CompletionContext): CompletionResult | null {
  // Check for dotted member access like Game.cpu. or Game.
  const memberMatch = context.matchBefore(/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.\w*$/);
  if (memberMatch) {
    const dotIdx = memberMatch.text.lastIndexOf('.');
    const prefix = memberMatch.text.slice(0, dotIdx);
    const from = memberMatch.from + dotIdx + 1;
    const exact = MEMBER_COMPLETIONS[prefix];
    if (exact) {
      return { from, options: exact, validFor: /^\w*$/ };
    }
    // For generic dot access (e.g. creep.moveTo, room.find, pos.inRangeTo)
    return { from, options: INSTANCE_METHODS, validFor: /^\w*$/ };
  }

  const word = context.matchBefore(/\b[A-Za-z_$][\w$]*/);
  if (!word || (word.from === word.to && !context.explicit)) return null;

  return {
    from: word.from,
    options: [...GLOBAL_COMPLETIONS, ...CONSTANT_COMPLETIONS],
    validFor: /^[\w$]*$/,
  };
}

export interface ConsoleSuggestion {
  label: string;
  insertText: string;
  kind: 'history' | 'method' | 'property' | 'variable' | 'class' | 'constant' | 'function' | 'live';
  detail?: string;
}

export interface ConsoleCompletionContext {
  history: string[];
  rooms: string[];
  creeps: string[];
  flags: string[];
  powerCreeps: string[];
}

export interface ConsoleCompletionResult {
  from: number;
  to: number;
  items: ConsoleSuggestion[];
}

const CONSOLE_SNIPPETS: ConsoleSuggestion[] = [
  { label: 'JSON.stringify(', insertText: 'JSON.stringify(', kind: 'function', detail: 'Format object as JSON' },
  { label: 'Object.keys(', insertText: 'Object.keys(', kind: 'function', detail: 'List object keys' },
  { label: 'Object.values(', insertText: 'Object.values(', kind: 'function', detail: 'List object values' },
  { label: 'Game.cpu.getUsed()', insertText: 'Game.cpu.getUsed()', kind: 'method', detail: 'CPU used this tick' },
  { label: 'Game.cpu.bucket', insertText: 'Game.cpu.bucket', kind: 'property', detail: 'Current CPU bucket' },
  { label: 'Game.time', insertText: 'Game.time', kind: 'property', detail: 'Current game tick' },
  { label: 'Game.getObjectById(', insertText: "Game.getObjectById('", kind: 'method', detail: 'Lookup live object by ID' },
];

function scoreMatch(candidate: string, query: string): number {
  if (!query) return 10;
  const lc = candidate.toLowerCase();
  const lq = query.toLowerCase();
  if (lc === lq) return 100;
  if (lc.startsWith(lq)) return 80 - Math.min(20, (candidate.length - query.length) * 0.25);
  const idx = lc.indexOf(lq);
  if (idx !== -1) return 45 - Math.min(20, idx * 0.5);
  return 0;
}

/**
 * Lightweight Screeps console autocomplete engine for the interactive Console textarea.
 * Combines Screeps API globals/members/constants, live room/creep/flag/PC names, and deduplicated history.
 */
export function getConsoleCompletions(
  text: string,
  cursor: number,
  ctx: ConsoleCompletionContext,
  explicit = false,
): ConsoleCompletionResult | null {
  const before = text.slice(0, cursor);
  const after = text.slice(cursor);

  // 1. Bracket access: Game.rooms['W..., Game.creeps["..., Game.flags['..., Game.powerCreeps['..., Memory.rooms['...
  const bracketMatch = before.match(
    /\b(?:Game|Memory)\.(rooms|creeps|flags|powerCreeps)\s*\[\s*(['"])([^'"]*)$/,
  );
  if (bracketMatch) {
    const [, prop, quote, partial] = bracketMatch;
    const pool =
      prop === 'rooms'
        ? ctx.rooms
        : prop === 'creeps'
          ? ctx.creeps
          : prop === 'flags'
            ? ctx.flags
            : ctx.powerCreeps;
    const from = cursor - partial.length;
    const alreadyClosed = after.startsWith(`${quote}]`) || after.startsWith(quote);
    const items = pool
      .map((name) => ({ name, score: scoreMatch(name, partial) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, 14)
      .map(
        ({ name }): ConsoleSuggestion => ({
          label: name,
          insertText: alreadyClosed ? name : `${name}${quote}]`,
          kind: 'live',
          detail: prop.slice(0, -1),
        }),
      );
    return items.length ? { from, to: cursor, items } : null;
  }

  // 2. Dotted member access: Game., Game.cpu., Game.rooms., creep.move...
  const memberMatch = before.match(/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.(\w*)$/);
  if (memberMatch) {
    const [, prefix, partial] = memberMatch;
    const from = cursor - partial.length;
    const raw: ConsoleSuggestion[] = [];

    const exact = MEMBER_COMPLETIONS[prefix];
    if (exact) {
      for (const c of exact) {
        raw.push({
          label: c.label,
          insertText: c.type === 'method' ? `${c.label}(` : c.label,
          kind: (c.type as ConsoleSuggestion['kind']) || 'property',
          detail: c.detail,
        });
      }
    } else if (prefix === 'Game.rooms' || prefix === 'Memory.rooms') {
      for (const r of ctx.rooms) raw.push({ label: r, insertText: r, kind: 'live', detail: 'live room' });
    } else if (prefix === 'Game.creeps' || prefix === 'Memory.creeps') {
      for (const c of ctx.creeps) raw.push({ label: c, insertText: c, kind: 'live', detail: 'creep' });
    } else if (prefix === 'Game.flags' || prefix === 'Memory.flags') {
      for (const f of ctx.flags) raw.push({ label: f, insertText: f, kind: 'live', detail: 'flag' });
    } else if (prefix === 'Game.powerCreeps') {
      for (const p of ctx.powerCreeps) raw.push({ label: p, insertText: p, kind: 'live', detail: 'powerCreep' });
    } else {
      for (const c of INSTANCE_METHODS) {
        raw.push({
          label: c.label,
          insertText: c.type === 'method' ? `${c.label}(` : c.label,
          kind: (c.type as ConsoleSuggestion['kind']) || 'method',
          detail: c.detail,
        });
      }
    }

    const items = raw
      .map((item) => ({ item, score: scoreMatch(item.label, partial) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))
      .slice(0, 14)
      .map((x) => x.item);
    return items.length ? { from, to: cursor, items } : null;
  }

  // 3. Top-level word or full-line history completion
  const trimmedBefore = before.trimStart();
  const wordMatch = before.match(/[A-Za-z_$][\w$]*$/);
  const partial = wordMatch ? wordMatch[0] : '';

  if (!explicit && !partial && !trimmedBefore) return null;

  const scored: { item: ConsoleSuggestion; score: number }[] = [];
  const seen = new Set<string>();

  // Matching deduplicated history commands (newest first)
  if (trimmedBefore.length > 0 || explicit) {
    const query = trimmedBefore;
    for (let i = ctx.history.length - 1; i >= 0; i--) {
      const cmd = ctx.history[i];
      if (!cmd || cmd === text.trim()) continue;
      const sc = query ? scoreMatch(cmd, query) : 30;
      if (sc > 0 && !seen.has(`h:${cmd}`)) {
        seen.add(`h:${cmd}`);
        scored.push({
          item: {
            label: cmd,
            insertText: cmd,
            kind: 'history',
            detail: 'history',
          },
          // Full-line history replaces from line start
          score: sc + 18,
        });
      }
    }
  }

  // API globals, snippets, and constants when typing an identifier (or explicit Ctrl+Space)
  if (partial.length > 0 || explicit) {
    for (const sn of CONSOLE_SNIPPETS) {
      const sc = scoreMatch(sn.label, partial);
      if (sc > 0 && !seen.has(sn.label)) {
        seen.add(sn.label);
        scored.push({ item: sn, score: sc + 6 });
      }
    }
    for (const g of GLOBAL_COMPLETIONS) {
      const sc = scoreMatch(g.label, partial);
      if (sc > 0 && !seen.has(g.label)) {
        seen.add(g.label);
        scored.push({
          item: {
            label: g.label,
            insertText: typeof g.apply === 'string' ? g.apply : g.label,
            kind: (g.type as ConsoleSuggestion['kind']) || 'variable',
            detail: g.detail,
          },
          score: sc + 4,
        });
      }
    }
    if (partial.length >= 2 || explicit) {
      for (const c of CONSTANT_COMPLETIONS) {
        const sc = scoreMatch(c.label, partial);
        if (sc > 0 && !seen.has(c.label)) {
          seen.add(c.label);
          scored.push({
            item: {
              label: c.label,
              insertText: c.label,
              kind: 'constant',
              detail: c.detail,
            },
            score: sc,
          });
        }
      }
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  const items = scored.slice(0, 14).map((x) => x.item);
  if (!items.length) return null;

  // Note: history items replace the whole line; token items replace [cursor - partial.length, cursor]
  return {
    from: cursor - partial.length,
    to: cursor,
    items,
  };
}

/**
 * Official Screeps tomorrow_night editor theme for CodeMirror 6.
 */
export const screepsEditorTheme = EditorView.theme(
  {
    '&': {
      color: '#a9b7c6',
      backgroundColor: '#2b2b2b',
      height: '100%',
      fontSize: '12px',
      fontFamily: "Monaco, Menlo, 'Ubuntu Mono', Consolas, 'source-code-pro', monospace",
    },
    '.cm-scroller': {
      fontFamily: "Monaco, Menlo, 'Ubuntu Mono', Consolas, 'source-code-pro', monospace",
      lineHeight: '1.45',
      overflow: 'auto',
    },
    '.cm-content': {
      caretColor: '#a9b7c6',
      padding: '4px 0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#a9b7c6',
      borderLeftWidth: '1.5px',
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: '#373B41',
    },
    '.cm-activeLine': {
      backgroundColor: '#323232',
    },
    '.cm-gutters': {
      backgroundColor: '#313335',
      color: '#878779',
      borderRight: '1px solid #3c3f41',
      userSelect: 'none',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#3a3d40',
      color: '#bbb',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#3b3e40',
      border: '1px solid #555',
      color: '#aaa',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(121, 134, 203, 0.28)',
      outline: '1px solid rgba(121, 134, 203, 0.6)',
      color: '#fff',
    },
    '.cm-selectionMatch': {
      backgroundColor: 'rgba(104, 151, 187, 0.22)',
    },
    '.cm-searchMatch': {
      backgroundColor: 'rgba(255, 209, 128, 0.25)',
      outline: '1px solid rgba(255, 209, 128, 0.5)',
    },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: 'rgba(255, 209, 128, 0.45)',
    },
    '.cm-panels': {
      backgroundColor: '#353535',
      color: '#ccc',
      borderColor: '#222',
    },
    '.cm-panels.cm-panels-top': {
      borderBottom: '1px solid #222',
    },
    '.cm-panels.cm-panels-bottom': {
      borderTop: '1px solid #222',
    },
    '.cm-panel.cm-search': {
      padding: '4px 8px',
      fontSize: '12px',
    },
    '.cm-panel.cm-search input, .cm-panel.cm-search button': {
      fontSize: '11px',
      borderRadius: '2px',
    },
    '.cm-panel.cm-search input': {
      backgroundColor: '#242424',
      color: '#ddd',
      border: '1px solid #444',
      padding: '2px 6px',
    },
    '.cm-panel.cm-search button': {
      backgroundColor: '#444',
      color: '#ccc',
      border: 'none',
      padding: '2px 7px',
      cursor: 'pointer',
    },
    '.cm-panel.cm-search button:hover': {
      backgroundColor: '#555',
    },
    '.cm-tooltip': {
      backgroundColor: '#3b3e40',
      border: '1px solid #555',
      color: '#ccc',
      fontSize: '12px',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#4b6eaf',
      color: '#fff',
    },
    '.cm-completionDetail': {
      color: '#999',
      fontStyle: 'normal',
      marginLeft: '8px',
    },
  },
  { dark: true },
);

const screepsHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], color: '#cc7832' },
  { tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom], color: '#6897bb' },
  { tag: [t.string, t.special(t.string), t.character], color: '#6a8759' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#969896', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName)], color: '#ffc66d' },
  { tag: [t.variableName, t.propertyName, t.name], color: '#a9b7c6' },
  { tag: [t.className, t.typeName, t.standard(t.variableName)], color: '#ffc66d' },
  { tag: [t.meta, t.regexp, t.tagName, t.attributeName, t.labelName, t.macroName], color: '#9876aa' },
  { tag: [t.operator, t.punctuation, t.bracket, t.brace, t.paren, t.squareBracket], color: '#a9b7c6' },
  { tag: t.invalid, color: '#df5f5f' },
]);

export const screepsThemeExtension = [screepsEditorTheme, syntaxHighlighting(screepsHighlight)];
