<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t, type AsideKey } from '../../lib/i18n/index.svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import {
    CONTROLLER_LEVELS,
    FLAG_COLORS,
    FLAG_COLOR_NAMES,
    RESOURCE_NAMES,
    STRUCTURE_NAMES,
    fmtDate,
    fmtNum,
    fmtRound,
  } from '../../lib/game/format';
  import {
    activateSafeMode,
    changeFlagColor,
    destroyStructure,
    moveFlag,
    removeConstructionSite,
    removeFlag,
    setNotifyWhenAttacked,
    setRampartPublic,
    startMoveFlag,
    suicideCreep,
    unclaimController,
  } from '../actions';
  import { isRoomName } from '../../lib/game/rooms';
  import { POWER_MAP, fmtPowerEffect, powerOrEffectName, powerSpecsLine } from '../../lib/game/powers';
  import type { RoomObject } from '../../lib/game/RoomState';
  import AsideBlock from './AsideBlock.svelte';
  import CreepBody from './CreepBody.svelte';
  import CreepMovePad from './CreepMovePad.svelte';
  import OwnerRow from './OwnerRow.svelte';
  import SignBox from './SignBox.svelte';
  import StoreView from './StoreView.svelte';
  import ResourceBadge from './ResourceBadge.svelte';
  import {
    DENSITY_COLORS,
    extractStore,
    objectSortPriority,
    resolveUsername,
    ticksLeft,
    type StoreInfo,
  } from './helpers';

  const DESTRUCTIBLE_STRUCTURE_TYPES = new Set([
    'spawn',
    'extension',
    'road',
    'constructedWall',
    'rampart',
    'link',
    'storage',
    'tower',
    'observer',
    'powerSpawn',
    'extractor',
    'lab',
    'terminal',
    'container',
    'nuker',
    'factory',
  ]);
  const STORAGE_STRUCT_TYPES = new Set([
    'extension',
    'storage',
    'terminal',
    'container',
    'link',
    'lab',
    'factory',
    'powerSpawn',
    'nuker',
    'tower',
    'observer',
    'extractor',
  ]);
  const DIR_ANGLES: Record<number, number> = {
    1: 0,
    2: 45,
    3: 90,
    4: 135,
    5: 180,
    6: -135,
    7: -90,
    8: -45,
  };

  const OBJ_TYPE_KEYS: Record<string, AsideKey> = {
    spawn: 'aside.obj.spawn',
    extension: 'aside.obj.extension',
    road: 'aside.obj.road',
    constructedWall: 'aside.obj.constructedWall',
    rampart: 'aside.obj.rampart',
    container: 'aside.obj.container',
    tower: 'aside.obj.tower',
    storage: 'aside.obj.storage',
    link: 'aside.obj.link',
    extractor: 'aside.obj.extractor',
    terminal: 'aside.obj.terminal',
    lab: 'aside.obj.lab',
    factory: 'aside.obj.factory',
    observer: 'aside.obj.observer',
    powerSpawn: 'aside.obj.powerSpawn',
    nuker: 'aside.obj.nuker',
    creep: 'aside.obj.creep',
    powerCreep: 'aside.obj.powerCreep',
    controller: 'aside.obj.controller',
    source: 'aside.obj.source',
    mineral: 'aside.obj.mineral',
    deposit: 'aside.obj.deposit',
    constructionSite: 'aside.obj.constructionSite',
    flag: 'aside.obj.flag',
    tombstone: 'aside.obj.tombstone',
    ruin: 'aside.obj.ruin',
    portal: 'aside.obj.portal',
    powerBank: 'aside.obj.powerBank',
    keeperLair: 'aside.obj.keeperLair',
    invaderCore: 'aside.obj.invaderCore',
    nuke: 'aside.obj.nuke',
    energy: 'aside.obj.energy',
  };

  const FLAG_COLOR_KEYS: Record<number, AsideKey> = {
    1: 'aside.color.1',
    2: 'aside.color.2',
    3: 'aside.color.3',
    4: 'aside.color.4',
    5: 'aside.color.5',
    6: 'aside.color.6',
    7: 'aside.color.7',
    8: 'aside.color.8',
    9: 'aside.color.9',
    10: 'aside.color.10',
  };

  const DENSITY_KEYS: Record<number, AsideKey> = {
    1: 'aside.density.low',
    2: 'aside.density.moderate',
    3: 'aside.density.high',
    4: 'aside.density.ultra',
  };

  const RES_KEYS: Record<string, AsideKey> = {
    energy: 'aside.res.energy',
    power: 'aside.res.power',
    ops: 'aside.res.ops',
    H: 'aside.res.H',
    O: 'aside.res.O',
    X: 'aside.res.X',
    silicon: 'aside.res.silicon',
    metal: 'aside.res.metal',
    biomass: 'aside.res.biomass',
    mist: 'aside.res.mist',
  };

  const CLASS_KEYS: Record<string, AsideKey> = {
    operator: 'aside.class.operator',
    commander: 'aside.class.commander',
    executor: 'aside.class.executor',
  };

  function localizedObjectType(obj: RoomObject): string {
    if (obj.type === 'energy' && obj.resourceType && obj.resourceType !== 'energy') {
      return t('aside.obj.resourceTyped', { type: obj.resourceType });
    }
    const key = OBJ_TYPE_KEYS[obj.type];
    return key ? t(key) : obj.type;
  }

  function localizedStructureName(type: string): string {
    const key = OBJ_TYPE_KEYS[type];
    return key ? t(key) : STRUCTURE_NAMES[type] || type;
  }

  function flagColorLabel(num: number): string {
    const key = FLAG_COLOR_KEYS[num];
    return key ? t(key) : FLAG_COLOR_NAMES[num] || String(num);
  }

  function densityLabel(density: number): string {
    const key = DENSITY_KEYS[density];
    return key ? t(key) : '';
  }

  function localizedResourceName(res: string): string {
    const key = RES_KEYS[res];
    return key ? t(key) : RESOURCE_NAMES[res] || res;
  }

  function classNameLabel(cls: string): string {
    const key = CLASS_KEYS[cls];
    return key ? t(key) : cls;
  }

  function isDebrisType(type: string): boolean {
    return type === 'tombstone' || type === 'ruin';
  }

  function hasStorePanel(store: StoreInfo, showEmpty = false): boolean {
    if (!store.hasData && !showEmpty) return false;
    const hasPerResourceCap = store.entries.some((e) => e.capacity !== undefined && e.capacity > 0);
    return !(hasPerResourceCap && store.entries.length <= 2);
  }

  function itemBadge(obj: RoomObject): string {
    if (obj.name) return String(obj.name);
    if (obj.type === 'tombstone') {
      const name = obj.creepName || obj.powerCreepName;
      return name ? String(name) : '';
    }
    if (obj.type === 'ruin' && obj.structure?.type) {
      return localizedStructureName(String(obj.structure.type));
    }
    return '';
  }

  let copiedId = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let editPosId = $state<string | null>(null);
  let editRoom = $state('');
  let editX = $state(25);
  let editY = $state(25);
  let confirmDestroyId = $state<string | null>(null);

  $effect(() => {
    void ui.selectionSeq;
    copiedId = null;
    editPosId = null;
    confirmDestroyId = null;
  });

  function hasHostileCreeps(state: any): boolean {
    if (!state?.objects || !session.userId) return false;
    let hostile = false;
    state.objects.forEach((o: any) => {
      if ((o.type === 'creep' || o.type === 'powerCreep') && o.user && o.user !== session.userId) {
        hostile = true;
      }
    });
    return hostile;
  }

  function startDestroyConfirm(id: string, state: any) {
    if (hasHostileCreeps(state)) {
      ui.showToast(t('aside.toast.destroyHostilePresent'), 'error');
      return;
    }
    confirmDestroyId = id;
  }

  async function confirmDestroy(room: string, id: string, controllerUser: string) {
    confirmDestroyId = null;
    await destroyStructure(room, id, controllerUser, true);
  }

  function openEditPos(id: string, room: string, x: number, y: number) {
    if (editPosId === id) {
      editPosId = null;
      return;
    }
    editRoom = room;
    editX = x;
    editY = y;
    editPosId = id;
  }

  async function submitEditPos(obj: Record<string, any>) {
    const r = editRoom.trim().toUpperCase();
    if (!isRoomName(r)) {
      ui.showToast(t('aside.toast.invalidRoomName', { room: editRoom }), 'error');
      return;
    }
    const x = Math.max(0, Math.min(49, Number(editX) | 0));
    const y = Math.max(0, Math.min(49, Number(editY) | 0));
    const ok = await moveFlag(r, x, y, obj.name, obj.color ?? 10, obj.secondaryColor ?? obj.color ?? 10);
    if (ok) editPosId = null;
  }

  onDestroy(() => {
    if (copyTimer) clearTimeout(copyTimer);
  });

  let inspectedItems = $derived.by(() => {
    void ui.roomTick;
    const gtFallback = session.gameTime;
    const world = ui.world;
    if (!world) return [];

    const ids = ui.selectedIds.length > 0 ? ui.selectedIds : ui.selectedId ? [ui.selectedId] : [];
    if (ids.length === 0) return [];

    const entries: { obj: RoomObject; state: any; room: string }[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      const hit = world.findObjectById(id, ui.selectedRoom);
      if (hit) {
        seen.add(id);
        entries.push({ obj: hit.obj, state: hit.state, room: hit.room });
      }
    }
    if (entries.length === 0) return [];

    entries.sort((a, b) => {
      const pa = objectSortPriority(a.obj.type);
      const pb = objectSortPriority(b.obj.type);
      if (pa !== pb) return pb - pa;
      return String(a.obj._id).localeCompare(String(b.obj._id));
    });

    return entries.map(({ obj, state, room }) => {
      const gameTime = state.gameTime || gtFallback;
      const controllerUser = state.controller()?.user || '';
      return {
        obj,
        state,
        room,
        gameTime,
        store: extractStore(obj),
        controllerUser,
      };
    });
  });

  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      copiedId = id;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copiedId = null), 1200);
    } catch {
      ui.showToast(t('aside.toast.copyIdFailed'), 'error');
    }
  }

  function watchMemory(prefix: string, name?: string) {
    if (!name) return;
    ui.memoryWatchRequest = prefix + name;
    ui.bottomTab = 'memory';
    ui.bottomOpen = true;
  }

  function cooldownTicks(obj: Record<string, any>, gameTime: number): number {
    if (typeof obj.cooldown === 'number' && obj.cooldown > 0) return obj.cooldown;
    const left = ticksLeft(obj.cooldownTime, gameTime);
    return left ?? 0;
  }

  function creepSay(obj: Record<string, any>): string | null {
    if (obj.actionLog?.say?.message) return String(obj.actionLog.say.message);
    if (obj.saying?.message) return String(obj.saying.message);
    if (typeof obj.saying === 'string' && obj.saying) return obj.saying;
    return null;
  }

  function extractEffects(obj: Record<string, any>): { id: string; level?: number; endTime?: number }[] {
    const raw = obj.effects;
    if (!raw) return [];
    const arr = Array.isArray(raw) ? raw : Object.values(raw);
    return arr
      .filter((e: any) => e && typeof e === 'object')
      .map((e: any) => ({
        id: String(e.effect ?? e.power ?? '?'),
        level: typeof e.level === 'number' ? e.level : undefined,
        endTime: typeof e.endTime === 'number' ? e.endTime : undefined,
      }));
  }

  function formatActionLog(obj: Record<string, any>): string[] {
    const log = obj.actionLog;
    if (!log || typeof log !== 'object') return [];
    const lines: string[] = [];
    if (log.attack) lines.push(t('aside.action.attack', { x: log.attack.x, y: log.attack.y }));
    if (log.heal) lines.push(t('aside.action.heal', { x: log.heal.x, y: log.heal.y }));
    if (log.repair) lines.push(t('aside.action.repair', { x: log.repair.x, y: log.repair.y }));
    if (log.runReaction) {
      const r = log.runReaction;
      lines.push(t('aside.action.reaction', { x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 }));
    }
    if (log.reverseReaction) {
      const r = log.reverseReaction;
      lines.push(t('aside.action.reverseReaction', { x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 }));
    }
    if (log.transferEnergy) lines.push(t('aside.action.transfer', { x: log.transferEnergy.x, y: log.transferEnergy.y }));
    if (log.processPower) lines.push(t('aside.action.processPower'));
    return lines;
  }

  function jumpToRoom(roomName: string, x?: number, y?: number) {
    ui.world?.goToRoom(roomName, { x, y, roomPx: 800 });
  }

  /** Collapse tombstones & ruins by default when the clicked tile contains more than 5 elements. */
  let collapseDebrisByDefault = $derived(ui.selectedIds.length > 5);
</script>

{#each inspectedItems as item (`${ui.selectionSeq}:${item.obj._id}`)}
  {@const { obj, state, room, gameTime, store, controllerUser } = item}
  {@const isOwn = !!session.userId && obj.user === session.userId}
  {@const isMyRoom = !!session.userId && controllerUser === session.userId}
  {@const isDestructibleType = DESTRUCTIBLE_STRUCTURE_TYPES.has(obj.type)}
  {@const isIndestructibleWall = obj.type === 'constructedWall' && Boolean(obj.decayTime && !obj.user)}
  {@const isOwnStructure = isOwn && isDestructibleType}
  {@const canDestroyStructure = isMyRoom && isDestructibleType && !isIndestructibleWall}
  {@const effects = extractEffects(obj)}
  {@const startOpen = !(collapseDebrisByDefault && isDebrisType(obj.type))}

  <AsideBlock
    id={`view:${obj._id}`}
    title={localizedObjectType(obj)}
    badge={itemBadge(obj)}
    highlight={true}
    defaultOpen={startOpen}
    persist={false}
  >
    <div class="object-properties" class:mobile={ui.isMobile}>
      <!-- Official .object-properties-id full-bleed strip -->
      <div class="object-properties-id">
        <span class="id-text selectable" title={obj._id}>{t('aside.id')}: {obj._id}</span>
        <button
          type="button"
          class="copy-btn"
          title={copiedId === obj._id ? t('aside.copied') : t('aside.copyId')}
          onclick={() => copyId(obj._id)}
        >
          {#if copiedId === obj._id}
            <svg viewBox="0 0 16 16"><path d="M3 8.5l3 3 7-7" fill="none" stroke="#65fd62" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
          {:else}
            <svg viewBox="0 0 16 16"><rect x="5" y="5" width="8" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v7A1.5 1.5 0 0 0 3.5 12H5" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
          {/if}
        </button>
      </div>

      <!-- CREEP / POWER CREEP -->
      {#if obj.type === 'creep' || obj.type === 'powerCreep'}
        {@const ttl = obj.ticksToLive !== undefined ? obj.ticksToLive : ticksLeft(obj.ageTime, gameTime)}
        {@const saying = creepSay(obj)}
        {@const powerEntries =
          obj.type === 'powerCreep' && obj.powers && typeof obj.powers === 'object'
            ? Object.entries(obj.powers as Record<string, any>)
                .filter(([, pval]) => (Number(pval?.level) || 0) > 0)
                .sort((a, b) => (Number(b[1]?.level) || 0) - (Number(a[1]?.level) || 0) || Number(a[0]) - Number(b[0]))
            : []}
        {@const hasRightCol = obj.type === 'creep' || powerEntries.length > 0}
        <div class={hasRightCol ? (obj.type === 'creep' ? 'mob-split creep-split' : 'mob-split') : 'mob-kv-grid'}>
          <div class={hasRightCol ? 'mob-main' : 'mob-contents'}>
            {#if obj.user}
              <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
            {/if}
            {#if obj.name}
              <div class="prop-line"><span class="label">{t('aside.name')}:</span><span class="selectable">{obj.name}</span></div>
            {/if}
            <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
            {#if obj.type === 'powerCreep'}
              {#if obj.className}
                <div class="prop-line"><span class="label">{t('aside.class')}:</span>{classNameLabel(obj.className)}</div>
              {/if}
              {#if typeof obj.level === 'number'}
                <div class="prop-line"><span class="label">{t('aside.level')}:</span>{obj.level}</div>
              {/if}
            {/if}
            {#if obj.spawning}
              <div class="prop-line"><span class="label">{t('aside.status')}:</span><span class="amber">{t('aside.spawning')}</span></div>
            {/if}
            {#if typeof obj.hits === 'number'}
              {@const hasMax = typeof obj.hitsMax === 'number'}
              <div class="prop-line" title={hasMax ? `${fmtNum(obj.hits)} / ${fmtNum(obj.hitsMax)}` : fmtNum(obj.hits)}>
                <span class="label">{t('aside.hits')}:</span>
                <span class:damaged={hasMax && obj.hitsMax > 0 && obj.hits < obj.hitsMax * 0.3}>
                  {fmtRound(obj.hits)}{#if hasMax} / {fmtRound(obj.hitsMax)}{/if}
                </span>
              </div>
            {/if}
            {#if obj.type === 'creep'}
              <div class="prop-line">
                <span class="label">{t('aside.fatigue')}:</span>
                <span class:warn={(obj.fatigue ?? 0) > 0}>{fmtNum(obj.fatigue ?? 0)}</span>
              </div>
            {/if}
            {#if ttl !== null}
              <div class="prop-line">
                <span class="label">{t('aside.timeToLive')}:</span>
                <span class:damaged={ttl < 50}>{fmtNum(ttl)}</span>
              </div>
            {/if}
            {#if saying}
              <div class="say-box mob-span-2 selectable">&ldquo;{saying}&rdquo;</div>
            {/if}
            {#if !ui.isMobile}
              <StoreView {store} title={t('aside.carry')} showEmpty={!!obj.storeCapacity} />
            {/if}
          </div>

          {#if hasRightCol}
            <div class="mob-side">
              {#if obj.type === 'creep'}
                <CreepBody body={obj.body} showSummary={ui.isMobile} title={t('aside.body')} />
              {/if}
              {#if obj.type === 'powerCreep' && powerEntries.length > 0}
                <div class="body pc-powers-block">
                  <div class="body-header">
                    <span class="label">{t('aside.powers')}</span>
                    <span class="pull-right">{powerEntries.length}</span>
                  </div>
                  <div class="pc-powers-list">
                    {#each powerEntries as [pid, pval] (pid)}
                      {@const meta = POWER_MAP.get(Number(pid))}
                      {@const lvl = Math.max(1, Math.min(5, Number(pval?.level) || 1))}
                      {@const cd = ticksLeft(pval?.cooldownTime, gameTime)}
                      {@const effText = meta ? `${fmtPowerEffect(meta, lvl - 1)} ${meta.effectLabel}` : ''}
                      <div
                        class="pc-power-item"
                        class:cooling={!!(cd && cd > 0)}
                        title={meta
                          ? t('aside.powerTooltip', {
                              name: meta.name,
                              level: lvl,
                              desc: meta.desc,
                              effect: effText,
                              specs: powerSpecsLine(meta),
                            })
                          : t('aside.powerUnknownTooltip', { id: pid, level: lvl })}
                      >
                        <div class="pc-power-icon">
                          {#if meta?.icon}
                            <img src={meta.icon} alt="" />
                          {:else}
                            <svg viewBox="0 0 32 32" aria-hidden="true">
                              <circle cx="16" cy="16" r="11.5" fill="none" stroke="#cc3d3e" stroke-width="1.4" stroke-dasharray="56 16" />
                              <path d="M16 9l2.2 2.2 3-.6.6 3L24 16l-2.2 2.2-.6 3-3-.6L16 23l-2.2-2.2-3 .6-.6-3L8 16l2.2-2.2.6-3 3 .6z" fill="#cc3d3e" />
                              <circle cx="16" cy="16" r="3.2" fill="#f4e383" />
                            </svg>
                          {/if}
                        </div>
                        <div class="pc-power-mid">
                          <div class="pc-power-name">{meta?.name ?? `#${pid}`}</div>
                          <div class="pc-power-pips">
                            {#each [1, 2, 3, 4, 5] as n}
                              <span class="pc-pip" class:on={n <= lvl}></span>
                            {/each}
                            <span class="pc-power-lv">Lv {lvl}</span>
                          </div>
                        </div>
                        <div class="pc-power-cd">
                          {#if cd && cd > 0}
                            <span class="cd-val">{fmtNum(cd)}</span>
                          {:else}
                            <span class="cd-ready">{t('aside.ready')}</span>
                          {/if}
                        </div>
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        </div>
        {#if ui.isMobile && (store.hasData || obj.storeCapacity)}
          <div class="mob-section-div">
            <StoreView
              {store}
              title={t('aside.carry')}
              showEmpty={!!obj.storeCapacity}
              columns={store.entries.length > 1 ? 2 : 1}
            />
          </div>
        {/if}
        {#if isOwn && !obj.spawning && !ui.isMobile}
          <CreepMovePad
            id={obj._id}
            name={obj.name}
            {room}
            x={obj.x}
            y={obj.y}
            {gameTime}
            fatigue={obj.fatigue ?? 0}
          />
        {/if}
        {#if isOwn}
          <label class="notify-check">
            <input
              type="checkbox"
              checked={obj.notifyWhenAttacked !== false}
              onchange={(e) => setNotifyWhenAttacked(obj._id, (e.currentTarget as HTMLInputElement).checked)}
            />
            <span>{t('aside.notifyWhenAttacked')}</span>
          </label>
          <div class="actions">
            {#if obj.name}
              <button
                type="button"
                class="aside-btn primary"
                onclick={() => watchMemory(obj.type === 'powerCreep' ? 'powerCreeps.' : 'creeps.', obj.name)}
              >
                {t('aside.viewMemory')}
              </button>
            {/if}
            {#if obj.type === 'creep'}
              <button type="button" class="aside-btn warn-btn" onclick={() => suicideCreep(room, obj._id)}>
                {t('aside.suicide')}
              </button>
            {/if}
          </div>
        {/if}

      <!-- SPAWN -->
      {:else if obj.type === 'spawn'}
        <div class={obj.spawning ? 'mob-split' : 'mob-kv-grid'}>
          <div class={obj.spawning ? 'mob-main' : 'mob-contents'}>
            {#if obj.user}
              <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
            {/if}
            {#if obj.name}
              <div class="prop-line"><span class="label">{t('aside.name')}:</span><span class="selectable">{obj.name}</span></div>
            {/if}
            <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
            {#if obj.off}
              <div class="prop-line warn mob-span-2">{t('aside.disabledRclTooLow')}</div>
            {/if}
            <StoreView {store} title={t('aside.energy')} />
            {#if typeof obj.hits === 'number'}
              {@const hasMax = typeof obj.hitsMax === 'number'}
              <div class="prop-line" title={hasMax ? `${fmtNum(obj.hits)} / ${fmtNum(obj.hitsMax)}` : fmtNum(obj.hits)}>
                <span class="label">{t('aside.structureHits')}:</span>{fmtRound(obj.hits)}{#if hasMax} / {fmtRound(obj.hitsMax)}{/if}
              </div>
            {/if}
          </div>
          {#if obj.spawning}
            {@const sp = obj.spawning}
            {@const rem = sp.remainingTime !== undefined ? sp.remainingTime : ticksLeft(sp.spawnTime, gameTime)}
            {@const need = sp.needTime ?? 0}
            <div class="mob-side">
              <div class="body">
                <div class="body-header"><span class="label">{t('aside.spawning')}</span></div>
                {#if rem !== null}
                  <div class="prop-line">
                    <span class="label">{t('aside.timeRemaining')}:</span>
                    {fmtNum(rem)}{#if need > 0} / {fmtNum(need)}{/if}
                  </div>
                {/if}
                {#if Array.isArray(sp.directions) && sp.directions.length > 0}
                  <div class="prop-line">
                    <span class="label">{t('aside.directions')}:</span>
                    <span class="dir-arrow-list">
                      {#each sp.directions as d}
                        {#if DIR_ANGLES[d] !== undefined}
                          <svg class="dir-ico" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" style="transform:rotate({DIR_ANGLES[d]}deg)">
                            <path d="M12 19V5m0 0l-5.5 5.5M12 5l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
                          </svg>
                        {:else}
                          <span>{d}</span>
                        {/if}
                      {/each}
                    </span>
                  </div>
                {/if}
                {#if sp.name}
                  <div class="prop-line"><span class="label">{t('aside.name')}:</span><span class="selectable">{sp.name}</span></div>
                {/if}
              </div>
            </div>
          {/if}
        </div>
        {#if isOwn && obj.name}
          <div class="actions">
            <button type="button" class="aside-btn primary" onclick={() => watchMemory('spawns.', obj.name)}>
              {t('aside.viewMemory')}
            </button>
          </div>
        {/if}

      <!-- CONTROLLER -->
      {:else if obj.type === 'controller'}
        {@const level = obj.level ?? 0}
        {@const progressTotal = level >= 1 && level < 8 ? (obj.progressTotal ?? CONTROLLER_LEVELS[level]) : null}
        {@const downgradeTicks = level > 0 ? (obj.ticksToDowngrade !== undefined ? obj.ticksToDowngrade : ticksLeft(obj.downgradeTime, gameTime)) : null}
        {@const safeTicks = obj.safeMode && gameTime && obj.safeMode > gameTime ? obj.safeMode - gameTime : null}
        {@const safeCd = ticksLeft(obj.safeModeCooldown, gameTime)}
        {@const upgBlocked = ticksLeft(obj.upgradeBlocked, gameTime)}
        {@const res = obj.reservation}
        {@const resTicks = res?.user ? (res.ticksToEnd !== undefined ? res.ticksToEnd : ticksLeft(res.endTime, gameTime)) : null}
        {@const canSafeMode = isOwn && (obj.safeModeAvailable ?? 0) > 0 && !safeTicks && !(safeCd && safeCd > 0) && !(upgBlocked && upgBlocked > 0)}

        <div class="mob-kv-grid">
          {#if obj.user}
            <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
          {:else}
            <div class="prop-line"><span class="label">{t('aside.owner')}:</span>{t('aside.none')}</div>
          {/if}
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          <div class="prop-line"><span class="label">{t('aside.level')}:</span>{level}</div>
          {#if progressTotal}
            <div class="prop-line">
              <span class="label">{t('aside.progress')}:</span>
              {fmtNum(obj.progress ?? 0)} / {fmtNum(progressTotal)}
            </div>
          {/if}
          {#if res?.user}
            <OwnerRow
              label={t('aside.reserved')}
              username={resolveUsername(state, res.user)}
              userId={res.user}
              suffix={resTicks !== null ? `(${fmtNum(resTicks)})` : ''}
            />
          {/if}
          {#if downgradeTicks !== null}
            <div class="prop-line" class:damaged={downgradeTicks < 1000}>
              <span class="label">{t('aside.downgradeIn')}:</span>{fmtNum(downgradeTicks)}
            </div>
          {/if}
          {#if upgBlocked && upgBlocked > 0}
            <div class="prop-line damaged"><span class="label">{t('aside.upgradeBlocked')}:</span>{fmtNum(upgBlocked)}</div>
          {/if}
          <div class="prop-line"><span class="label">{t('aside.safeModesAvailable')}:</span>{obj.safeModeAvailable ?? 0}</div>
          {#if safeCd && safeCd > 0}
            <div class="prop-line"><span class="label">{t('aside.safeModeCooldown')}:</span>{fmtNum(safeCd)}</div>
          {/if}
          {#if safeTicks !== null}
            <div class="prop-line safe"><span class="label">{t('aside.safeMode')}:</span>{fmtNum(safeTicks)}</div>
          {/if}
          <div class="prop-line">
            <span class="label">{t('aside.powerEnabled')}:</span>
            {#if obj.isPowerEnabled}
              <span class="damaged">{t('aside.yes')}</span>
            {:else}
              <span>{t('aside.no')}</span>
            {/if}
          </div>
        </div>
        {#if obj.hardSign || obj.sign}
          <SignBox
            sign={obj.hardSign || obj.sign}
            author={obj.hardSign ? 'Screeps' : obj.sign?.user ? resolveUsername(state, obj.sign.user) : ''}
            isHard={Boolean(obj.hardSign)}
          />
        {/if}
        {#if isOwn}
          <div class="actions">
            <button
              type="button"
              class="aside-btn primary"
              disabled={!canSafeMode}
              onclick={() => activateSafeMode(room, obj._id)}
            >
              {t('aside.activateSafeMode')}
            </button>
            <button type="button" class="aside-btn primary" onclick={() => unclaimController(room, obj._id)}>
              {t('aside.unclaim')}
            </button>
          </div>
        {/if}

      <!-- SOURCE -->
      {:else if obj.type === 'source'}
        {@const regen = ticksLeft(obj.nextRegenerationTime, gameTime)}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          <div class="prop-line">
            <span class="label">{t('aside.energy')}:</span>{fmtNum(obj.energy ?? 0)} / {fmtNum(obj.energyCapacity ?? 3000)}
          </div>
          {#if regen && regen > 0}
            <div class="prop-line"><span class="label">{t('aside.regenerationIn')}:</span>{fmtNum(regen)}</div>
          {/if}
        </div>

      <!-- MINERAL -->
      {:else if obj.type === 'mineral'}
        {@const regen = ticksLeft(obj.nextRegenerationTime, gameTime)}
        {@const densityText = obj.density ? densityLabel(obj.density) : ''}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          <div class="prop-line">
            <span class="label">{t('aside.mineral')}:</span>
            <ResourceBadge resource={obj.mineralType} />
            <span>{localizedResourceName(obj.mineralType)}</span>
          </div>
          {#if obj.density && densityText}
            <div class="prop-line">
              <span class="label">{t('aside.density')}:</span>
              <span style="color:{DENSITY_COLORS[obj.density]}">{densityText}</span>
            </div>
          {/if}
          <div class="prop-line"><span class="label">{t('aside.amount')}:</span>{fmtNum(obj.mineralAmount ?? 0)}</div>
          {#if regen && regen > 0}
            <div class="prop-line"><span class="label">{t('aside.regenerationIn')}:</span>{fmtNum(regen)}</div>
          {/if}
        </div>

      <!-- DEPOSIT -->
      {:else if obj.type === 'deposit'}
        {@const cd = cooldownTicks(obj, gameTime)}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        {@const harvested = Number(obj.harvested ?? 0)}
        {@const lastCd = harvested > 0 ? Math.ceil(0.001 * Math.pow(harvested, 1.2)) : (typeof obj.lastCooldown === 'number' ? obj.lastCooldown : 0)}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          <div class="prop-line">
            <span class="label">{t('aside.deposit')}:</span>
            <ResourceBadge resource={obj.depositType || ''} />
            <span>{localizedResourceName(obj.depositType || '')}</span>
          </div>
          <div class="prop-line"><span class="label">{t('aside.harvested')}:</span>{fmtNum(harvested)}</div>
          {#if lastCd > 0 || harvested > 0}
            <div class="prop-line"><span class="label">{t('aside.lastCooldown')}:</span>{fmtNum(lastCd)}</div>
          {/if}
          {#if cd > 0}
            <div class="prop-line"><span class="label">{t('aside.cooldown')}:</span><span class="warn">{fmtNum(cd)}</span></div>
          {/if}
          {#if decay !== null}
            <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
          {/if}
        </div>

      <!-- CONSTRUCTION SITE -->
      {:else if obj.type === 'constructionSite'}
        <div class="mob-kv-grid">
          {#if obj.user}
            <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
          {/if}
          <div class="prop-line">
            <span class="label">{t('aside.structure')}:</span>{localizedStructureName(obj.structureType)}
          </div>
          {#if obj.name}
            <div class="prop-line"><span class="label">{t('aside.name')}:</span><span class="selectable">{obj.name}</span></div>
          {/if}
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          <div class="prop-line">
            <span class="label">{t('aside.progress')}:</span>{fmtNum(obj.progress ?? 0)} / {fmtNum(obj.progressTotal ?? 0)}
          </div>
        </div>
        {#if isOwn}
          <div class="actions">
            <button type="button" class="aside-btn warn-btn" onclick={() => removeConstructionSite(room, obj._id)}>
              {t('aside.removeConstructionSite')}
            </button>
          </div>
        {/if}

      <!-- ROAD / WALL / RAMPART -->
      {:else if obj.type === 'road' || obj.type === 'constructedWall' || obj.type === 'rampart'}
        {@const decay = ticksLeft(obj.nextDecayTime ?? obj.decayTime, gameTime)}
        <div class="mob-kv-grid">
          {#if obj.user}
            <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
          {/if}
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          {#if typeof obj.hits === 'number'}
            {@const hasMax = typeof obj.hitsMax === 'number'}
            <div class="prop-line" title={hasMax ? `${fmtNum(obj.hits)} / ${fmtNum(obj.hitsMax)}` : fmtNum(obj.hits)}>
              <span class="label">{t('aside.structureHits')}:</span>{fmtRound(obj.hits)}{#if hasMax} / {fmtRound(obj.hitsMax)}{/if}
            </div>
          {:else if obj.type === 'constructedWall'}
            <div class="prop-line"><span class="label">{t('aside.structureHits')}:</span>{t('aside.indestructible')}</div>
          {/if}
          {#if decay !== null}
            <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
          {/if}
          {#if obj.type === 'rampart' && !isOwn}
            <div class="prop-line"><span class="label">{t('aside.public')}:</span>{obj.isPublic ? t('aside.yes') : t('aside.no')}</div>
          {/if}
        </div>
        {#if obj.type === 'rampart' && isOwn}
          <label class="notify-check">
            <input
              type="checkbox"
              checked={!!obj.isPublic}
              onchange={(e) => setRampartPublic(room, obj._id, (e.currentTarget as HTMLInputElement).checked)}
            />
            <span>{t('aside.publicRampart')}</span>
          </label>
        {/if}

      <!-- FLAG -->
      {:else if obj.type === 'flag'}
        {@const isMovingThis = ui.mode === 'moveFlag' && ui.movingFlag?.name === obj.name}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.name')}:</span><span class="selectable">{obj.name}</span></div>
          <div class="prop-line pos-line">
            <span><span class="label">{t('aside.position')}:</span>{room} ({obj.x}, {obj.y})</span>
            <button
              type="button"
              class="pos-edit-toggle"
              title={t('aside.flag.enterCoords')}
              onclick={() => openEditPos(obj._id, room, obj.x, obj.y)}
            >
              {editPosId === obj._id ? '×' : '✎'}
            </button>
          </div>
          {#if editPosId === obj._id}
            <form
              class="flag-pos-form mob-span-2"
              onsubmit={(e) => {
                e.preventDefault();
                submitEditPos(obj);
              }}
            >
              <input type="text" class="fp-room" bind:value={editRoom} placeholder={t('aside.room')} aria-label={t('aside.flag.targetRoom')} />
              <input type="number" class="fp-xy" min="0" max="49" bind:value={editX} aria-label={t('aside.flag.targetX')} />
              <input type="number" class="fp-xy" min="0" max="49" bind:value={editY} aria-label={t('aside.flag.targetY')} />
              <button type="submit" class="fp-go">{t('aside.flag.go')}</button>
            </form>
          {/if}
        </div>
        <div class="flag-colors">
          <div class="flag-label">{t('aside.flag.primaryColor')}</div>
          <div class="swatches">
            {#each Object.entries(FLAG_COLORS) as [cid, hex]}
              {@const num = Number(cid)}
              {@const cname = flagColorLabel(num)}
              <button
                type="button"
                class="swatch"
                class:active={obj.color === num}
                style="background:{hex}"
                title={cname}
                aria-label={t('aside.flag.primaryColorAria', { color: cname })}
                onclick={() => changeFlagColor(room, obj.name, num, obj.secondaryColor)}
              ></button>
            {/each}
          </div>
          <div class="flag-label">{t('aside.flag.secondaryColor')}</div>
          <div class="swatches">
            {#each Object.entries(FLAG_COLORS) as [cid, hex]}
              {@const num = Number(cid)}
              {@const cname = flagColorLabel(num)}
              <button
                type="button"
                class="swatch"
                class:active={obj.secondaryColor === num}
                style="background:{hex}"
                title={cname}
                aria-label={t('aside.flag.secondaryColorAria', { color: cname })}
                onclick={() => changeFlagColor(room, obj.name, obj.color, num)}
              ></button>
            {/each}
          </div>
        </div>
        <div class="actions">
          <button
            type="button"
            class="aside-btn"
            class:primary={!isMovingThis}
            class:active-move={isMovingThis}
            onclick={() => startMoveFlag(room, { name: obj.name, color: obj.color, secondaryColor: obj.secondaryColor })}
          >
            {isMovingThis ? t('aside.flag.clickToPlace') : t('aside.flag.changePosition')}
          </button>
          <button type="button" class="aside-btn primary" onclick={() => watchMemory('flags.', obj.name)}>
            {t('aside.viewMemory')}
          </button>
          <button type="button" class="aside-btn warn-btn" onclick={() => removeFlag(room, obj.name)}>
            {t('aside.flag.remove')}
          </button>
        </div>

      <!-- TOMBSTONE -->
      {:else if obj.type === 'tombstone'}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        {@const ownerId = obj.user || obj.creepOwner}
        {@const isPcTomb = Boolean(obj.powerCreepName || obj.powerCreepClassName)}
        {@const pcTombPowers =
          obj.powerCreepPowers && typeof obj.powerCreepPowers === 'object'
            ? Object.entries(obj.powerCreepPowers as Record<string, any>)
                .filter(([, pv]) => (Number(pv?.level) || 0) > 0)
                .sort((a, b) => (Number(b[1]?.level) || 0) - (Number(a[1]?.level) || 0) || Number(a[0]) - Number(b[0]))
            : []}
        {@const tombHasRight = Boolean(obj.creepBody) || pcTombPowers.length > 0}
        <div class={tombHasRight ? 'mob-split' : 'mob-kv-grid'}>
          <div class={tombHasRight ? 'mob-main' : 'mob-contents'}>
            {#if ownerId}
              <OwnerRow username={resolveUsername(state, ownerId)} userId={ownerId} />
            {/if}
            {#if isPcTomb}
              {#if obj.powerCreepName}
                <div class="prop-line"><span class="label">{t('aside.obj.powerCreep')}:</span><span class="selectable">{obj.powerCreepName}</span></div>
              {/if}
              {#if obj.powerCreepClassName}
                <div class="prop-line"><span class="label">{t('aside.class')}:</span>{classNameLabel(obj.powerCreepClassName)}</div>
              {/if}
              {#if typeof obj.powerCreepLevel === 'number'}
                <div class="prop-line"><span class="label">{t('aside.level')}:</span>{obj.powerCreepLevel}</div>
              {/if}
            {:else if obj.creepName}
              <div class="prop-line"><span class="label">{t('aside.obj.creep')}:</span><span class="selectable">{obj.creepName}</span></div>
            {/if}
            <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
            {#if obj.deathTime}
              <div class="prop-line"><span class="label">{t('aside.diedAt')}:</span>{t('aside.tickNum', { tick: fmtNum(obj.deathTime) })}</div>
            {/if}
            {#if typeof (obj.creepTicksToLive ?? obj.powerCreepTicksToLive) === 'number'}
              <div class="prop-line">
                <span class="label">{t('aside.ttlLeft')}:</span>{fmtNum(Math.max(0, obj.creepTicksToLive ?? obj.powerCreepTicksToLive))}
              </div>
            {/if}
            {#if obj.creepSaying || obj.powerCreepSaying}
              <div class="say-box mob-span-2 selectable">&ldquo;{obj.creepSaying || obj.powerCreepSaying}&rdquo;</div>
            {/if}
            {#if decay !== null}
              <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
            {/if}
          </div>
          {#if tombHasRight}
            <div class="mob-side">
              {#if obj.creepBody}
                <CreepBody body={obj.creepBody} showSummary title={t('aside.creepBody')} />
              {/if}
              {#if pcTombPowers.length > 0}
                <div class="body pc-powers-block">
                  <div class="body-header">
                    <span class="label">{t('aside.powers')}</span>
                    <span class="pull-right">{pcTombPowers.length}</span>
                  </div>
                  <div class="pc-powers-list">
                    {#each pcTombPowers as [pid, pval] (pid)}
                      {@const meta = POWER_MAP.get(Number(pid))}
                      {@const lvl = Math.max(1, Math.min(5, Number(pval?.level) || 1))}
                      <div class="pc-power-item">
                        <div class="pc-power-icon">
                          {#if meta?.icon}
                            <img src={meta.icon} alt="" />
                          {:else}
                            <svg viewBox="0 0 32 32" aria-hidden="true">
                              <circle cx="16" cy="16" r="11.5" fill="none" stroke="#cc3d3e" stroke-width="1.4" stroke-dasharray="56 16" />
                              <path d="M16 9l2.2 2.2 3-.6.6 3L24 16l-2.2 2.2-.6 3-3-.6L16 23l-2.2-2.2-3 .6-.6-3L8 16l2.2-2.2.6-3 3 .6z" fill="#cc3d3e" />
                              <circle cx="16" cy="16" r="3.2" fill="#f4e383" />
                            </svg>
                          {/if}
                        </div>
                        <div class="pc-power-mid">
                          <div class="pc-power-name">{meta?.name ?? `#${pid}`}</div>
                          <div class="pc-power-pips">
                            {#each [1, 2, 3, 4, 5] as n}
                              <span class="pc-pip" class:on={n <= lvl}></span>
                            {/each}
                            <span class="pc-power-lv">Lv {lvl}</span>
                          </div>
                        </div>
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        </div>
        <div class="mob-section-div">
          <StoreView {store} title={t('aside.store')} showEmpty columns={ui.isMobile && store.entries.length > 1 ? 2 : 1} />
        </div>

      <!-- RUIN -->
      {:else if obj.type === 'ruin'}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        {@const sType = obj.structure?.type}
        {@const sOwner = obj.structure?.user}
        <div class="mob-kv-grid">
          {#if sOwner}
            <OwnerRow username={resolveUsername(state, sOwner)} userId={sOwner} />
          {/if}
          {#if sType}
            <div class="prop-line"><span class="label">{t('aside.structure')}:</span>{localizedStructureName(sType)}</div>
          {/if}
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          {#if obj.destroyTime}
            <div class="prop-line"><span class="label">{t('aside.destroyed')}:</span>{t('aside.tickNum', { tick: fmtNum(obj.destroyTime) })}</div>
          {/if}
          {#if decay !== null}
            <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
          {/if}
        </div>
        <div class="mob-section-div">
          <StoreView {store} title={t('aside.store')} showEmpty columns={ui.isMobile && store.entries.length > 1 ? 2 : 1} />
        </div>

      <!-- PORTAL -->
      {:else if obj.type === 'portal'}
        {@const dest = obj.destination}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          {#if dest}
            {#if dest.shard}
              <div class="prop-line"><span class="label">{t('aside.destShard')}:</span>{dest.shard}</div>
            {/if}
            {#if dest.room}
              <div class="prop-line">
                <span class="label">{t('aside.destination')}:</span>
                {#if !dest.shard || dest.shard === session.shard}
                  <button type="button" class="link-btn" onclick={() => jumpToRoom(dest.room, dest.x, dest.y)}>
                    {dest.room}
                  </button>
                {:else}
                  <span>{dest.room}</span>
                {/if}
                {#if typeof dest.x === 'number' && typeof dest.y === 'number'}
                  <span> ({dest.x}, {dest.y})</span>
                {/if}
              </div>
            {/if}
          {/if}
          {#if obj.unstableDate}
            <div class="prop-line"><span class="label">{t('aside.unstable')}:</span><span class="warn">{fmtDate(obj.unstableDate)}</span></div>
          {/if}
          {#if decay !== null}
            <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
          {/if}
        </div>

      <!-- POWER BANK -->
      {:else if obj.type === 'powerBank'}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        {@const powerAmt = Number(obj.store?.power ?? obj.power ?? 0)}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.owner')}:</span><span>{t('aside.obj.powerBank')}</span></div>
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          {#if typeof obj.hits === 'number'}
            {@const hasMax = typeof obj.hitsMax === 'number'}
            <div class="prop-line" title={hasMax ? `${fmtNum(obj.hits)} / ${fmtNum(obj.hitsMax)}` : fmtNum(obj.hits)}>
              <span class="label">{t('aside.structureHits')}:</span>{fmtRound(obj.hits)}{#if hasMax} / {fmtRound(obj.hitsMax)}{/if}
            </div>
          {/if}
          <div class="prop-line">
            <span class="label">{t('aside.power')}:</span>
            <ResourceBadge resource="power" />
            {fmtNum(powerAmt)}
          </div>
          {#if decay !== null}
            <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
          {/if}
        </div>

      <!-- KEEPER LAIR -->
      {:else if obj.type === 'keeperLair'}
        {@const spawnIn = ticksLeft(obj.nextSpawnTime, gameTime)}
        <div class="mob-kv-grid">
          <OwnerRow username={resolveUsername(state, obj.user || '3')} userId={obj.user || '3'} />
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          {#if spawnIn !== null}
            <div class="prop-line"><span class="label">{t('aside.nextSpawn')}:</span>{fmtNum(spawnIn)}</div>
          {/if}
        </div>

      <!-- INVADER CORE -->
      {:else if obj.type === 'invaderCore'}
        {@const deployIn = ticksLeft(obj.deployTime, gameTime)}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        {@const showInvSide = hasStorePanel(store)}
        <div class={showInvSide ? 'mob-split' : 'mob-kv-grid'}>
          <div class={showInvSide ? 'mob-main' : 'mob-contents'}>
            <OwnerRow username={resolveUsername(state, obj.user || '2')} userId={obj.user || '2'} />
            <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
            {#if typeof obj.level === 'number'}
              <div class="prop-line"><span class="label">{t('aside.level')}:</span>{obj.level}</div>
            {/if}
            {#if typeof obj.hits === 'number'}
              {@const hasMax = typeof obj.hitsMax === 'number'}
              <div class="prop-line" title={hasMax ? `${fmtNum(obj.hits)} / ${fmtNum(obj.hitsMax)}` : fmtNum(obj.hits)}>
                <span class="label">{t('aside.structureHits')}:</span>{fmtRound(obj.hits)}{#if hasMax} / {fmtRound(obj.hitsMax)}{/if}
              </div>
            {/if}
            {#if deployIn && deployIn > 0}
              <div class="prop-line"><span class="label">{t('aside.deploysIn')}:</span><span class="warn">{fmtNum(deployIn)}</span></div>
            {/if}
            {#if obj.spawning}
              {@const rem = ticksLeft(obj.spawning.spawnTime, gameTime)}
              <div class="prop-line">
                <span class="label">{t('aside.spawning')}:</span>
                <span class="amber">{obj.spawning.name || 'Invader'}{rem !== null ? ` (${rem})` : ''}</span>
              </div>
            {/if}
            {#if decay !== null}
              <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
            {/if}
            {#if !showInvSide}
              <StoreView {store} title={t('aside.store')} />
            {/if}
          </div>
          {#if showInvSide}
            <div class="mob-side">
              <StoreView {store} title={t('aside.store')} />
            </div>
          {/if}
        </div>

      <!-- NUKE -->
      {:else if obj.type === 'nuke'}
        {@const landIn = ticksLeft(obj.landTime, gameTime)}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          {#if obj.launchRoomName}
            <div class="prop-line">
              <span class="label">{t('aside.launchRoom')}:</span>
              <button type="button" class="link-btn" onclick={() => jumpToRoom(obj.launchRoomName)}>
                {obj.launchRoomName}
              </button>
            </div>
          {/if}
          {#if landIn !== null}
            <div class="prop-line"><span class="label">{t('aside.landsIn')}:</span><span class="damaged">{fmtNum(landIn)}</span></div>
          {/if}
        </div>

      <!-- DROPPED RESOURCE -->
      {:else if obj.type === 'energy'}
        {@const resType = obj.resourceType || 'energy'}
        {@const amt = Number(obj[resType] ?? obj.amount ?? obj.energy ?? 0)}
        <div class="mob-kv-grid">
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          <div class="prop-line">
            <span class="label">{t('aside.resource')}:</span>
            <ResourceBadge resource={resType} />
            <span>{localizedResourceName(resType)}</span>
          </div>
          <div class="prop-line"><span class="label">{t('aside.amount')}:</span>{fmtNum(amt)}</div>
        </div>

      <!-- STANDARD STRUCTURES -->
      {:else}
        {@const cd = cooldownTicks(obj, gameTime)}
        {@const decay = ticksLeft(obj.nextDecayTime ?? obj.decayTime, gameTime)}
        {@const actions = formatActionLog(obj)}
        {@const wantsStore = STORAGE_STRUCT_TYPES.has(obj.type) || store.hasData}
        {@const showStoreBox = wantsStore && hasStorePanel(store)}
        <div class="mob-kv-grid">
          {#if obj.user}
            <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
          {/if}
          {#if obj.name}
            <div class="prop-line"><span class="label">{t('aside.name')}:</span><span class="selectable">{obj.name}</span></div>
          {/if}
          <div class="prop-line"><span class="label">{t('aside.position')}:</span>{obj.x}, {obj.y}</div>
          {#if obj.off}
            <div class="prop-line warn mob-span-2">{t('aside.disabledRclTooLow')}</div>
          {/if}
          {#if typeof obj.hits === 'number'}
            {@const hasMax = typeof obj.hitsMax === 'number'}
            <div class="prop-line" title={hasMax ? `${fmtNum(obj.hits)} / ${fmtNum(obj.hitsMax)}` : fmtNum(obj.hits)}>
              <span class="label">{t('aside.structureHits')}:</span>{fmtRound(obj.hits)}{#if hasMax} / {fmtRound(obj.hitsMax)}{/if}
            </div>
          {/if}
          {#if obj.type === 'factory' && typeof obj.level === 'number'}
            <div class="prop-line"><span class="label">{t('aside.level')}:</span>{obj.level}</div>
          {/if}
          {#if obj.type === 'lab' && obj.mineralType}
            <div class="prop-line">
              <span class="label">{t('aside.mineral')}:</span>
              <ResourceBadge resource={obj.mineralType} />
            </div>
          {/if}
          {#if obj.type === 'observer' && obj.observeRoom}
            <div class="prop-line">
              <span class="label">{t('aside.observing')}:</span>
              <button type="button" class="link-btn" onclick={() => jumpToRoom(obj.observeRoom)}>
                {obj.observeRoom}
              </button>
            </div>
          {/if}
          {#if obj.type === 'terminal' && obj.send}
            <div class="prop-line mob-span-2">
              <span class="label">{t('aside.sending')}:</span>
              {fmtNum(obj.send.amount)} {obj.send.resourceType} → {obj.send.targetRoomName}
            </div>
          {/if}
          {#if cd > 0}
            <div class="prop-line"><span class="label">{t('aside.cooldown')}:</span><span class="warn">{fmtNum(cd)}</span></div>
          {/if}
          {#if decay !== null}
            <div class="prop-line"><span class="label">{t('aside.decayIn')}:</span>{fmtNum(decay)}</div>
          {/if}
          {#if wantsStore && !showStoreBox}
            <StoreView {store} title={t('aside.store')} />
          {/if}
        </div>
        {#if showStoreBox}
          <div class="mob-section-div">
            <StoreView {store} title={t('aside.store')} columns={ui.isMobile && store.entries.length > 1 ? 2 : 1} />
          </div>
        {/if}
        {#if actions.length > 0}
          <div class="mob-section-div">
            <div class="body">
              <div class="body-header"><span class="label">{t('aside.action')}</span></div>
              {#each actions as act}
                <div class="sub-line">{act}</div>
              {/each}
            </div>
          </div>
        {/if}
      {/if}

      <!-- Active Power / Special Effects -->
      {#if effects.length > 0}
        <div class="mob-section-div">
          <div class="body">
            <div class="body-header"><span class="label">{t('aside.effects')}</span><span class="pull-right">{effects.length}</span></div>
            {#each effects as eff}
              {@const left = ticksLeft(eff.endTime, gameTime)}
              <div class="sub-row">
                <span>{powerOrEffectName(eff.id)}{#if eff.level !== undefined} Lv {eff.level}{/if}</span>
                {#if left !== null}
                  <span class="amber">{fmtNum(left)}</span>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Own structure notification toggle -->
      {#if isOwnStructure}
        <label class="notify-check">
          <input
            type="checkbox"
            checked={obj.notifyWhenAttacked !== false}
            onchange={(e) => setNotifyWhenAttacked(obj._id, (e.currentTarget as HTMLInputElement).checked)}
          />
          <span>{t('aside.notifyWhenAttacked')}</span>
        </label>
      {/if}

      <!-- Destroy structure (any buildable structure in your controlled room, including roads/walls/containers & hostile structures) -->
      {#if canDestroyStructure}
        <div class="actions">
          {#if confirmDestroyId === obj._id}
            <div class="destroy-confirm">
              <div class="destroy-confirm-text">
                {isOwn || !obj.user ? t('aside.destroyConfirmOwn') : t('aside.destroyConfirmHostile')}
              </div>
              <div class="destroy-confirm-row">
                <button
                  type="button"
                  class="aside-btn danger-solid"
                  onclick={() => confirmDestroy(room, obj._id, controllerUser)}
                >
                  {t('aside.confirm')}
                </button>
                <button
                  type="button"
                  class="aside-btn"
                  onclick={() => (confirmDestroyId = null)}
                >
                  {t('aside.cancel')}
                </button>
              </div>
            </div>
          {:else}
            <button
              type="button"
              class="aside-btn warn-btn"
              onclick={() => startDestroyConfirm(obj._id, state)}
            >
              {t('aside.destroyStructure')}
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </AsideBlock>
{/each}

<style>
  .object-properties {
    color: #aaa;
    font-size: 12px;
  }
  .object-properties-id {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    background-color: #242424;
    color: #626262;
    font-family: var(--font-mono);
    font-size: 10px;
    margin: -10px -10px 6px -10px;
    padding: 3px 6px 3px 10px;
  }
  .id-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .copy-btn {
    background: transparent;
    border: none;
    padding: 2px;
    color: #555;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 2px;
    flex-shrink: 0;
  }
  .copy-btn:hover {
    color: #ccc;
    background: rgba(255, 255, 255, 0.08);
  }
  .copy-btn svg {
    width: 11px;
    height: 11px;
  }
  .prop-line {
    line-height: 1.55;
    word-break: break-word;
  }
  .dir-arrow-list {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    vertical-align: middle;
  }
  .dir-ico {
    display: inline-block;
    color: #cfd6ea;
  }
  .say-box {
    background: #242424;
    color: #ddd;
    font-size: 11px;
    font-style: italic;
    padding: 4px 7px;
    border-radius: 2px;
    margin: 5px 0;
    border-left: 2px solid #555;
    word-break: break-word;
  }
  .body {
    margin: 6px -10px 8px -10px;
    background-color: #222;
    padding: 5px 10px 6px 10px;
  }
  .body-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 4px;
  }
  .body-header .label {
    margin-right: 0;
  }
  .pull-right {
    font-weight: normal;
    color: #aaa;
  }
  .sub-row {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    line-height: 1.5;
  }
  .sub-line {
    font-size: 11px;
    color: #aaa;
    line-height: 1.45;
  }
  .flag-colors {
    margin: 6px 0;
  }
  .pos-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }
  .pos-edit-toggle {
    background: transparent;
    border: none;
    color: #777;
    cursor: pointer;
    padding: 0 3px;
    font-size: 12px;
    line-height: 1;
    border-radius: 2px;
  }
  .pos-edit-toggle:hover {
    color: #ddd;
    background: rgba(255, 255, 255, 0.08);
  }
  .flag-pos-form {
    display: flex;
    align-items: center;
    gap: 3px;
    margin: 4px 0 6px;
  }
  .flag-pos-form input {
    padding: 2px 4px;
    font-size: 11px;
    background: #222;
    color: #ddd;
    border: 1px solid #444;
    border-radius: 2px;
  }
  .flag-pos-form .fp-room {
    width: 62px;
    text-transform: uppercase;
  }
  .flag-pos-form .fp-xy {
    width: 38px;
    text-align: center;
  }
  .flag-pos-form .fp-go {
    padding: 2px 6px;
    border: none;
    border-radius: 2px;
    background: #3f51b5;
    color: #fff;
    font-size: 11px;
    cursor: pointer;
  }
  .flag-pos-form .fp-go:hover {
    background: #4d5ec1;
  }
  .aside-btn.active-move {
    background: #3f51b5;
    color: #fff;
  }
  .aside-btn.active-move:hover {
    background: #4d5ec1;
  }
  .flag-label {
    font-size: 11px;
    font-weight: 700;
    color: #666;
    margin: 5px 0 4px;
  }
  .swatches {
    display: flex;
    flex-wrap: nowrap;
    gap: 3px;
    padding: 3px 2px;
    align-items: center;
    justify-content: space-between;
  }
  .swatch {
    width: 14px;
    height: 14px;
    flex: 0 0 14px;
    border-radius: 50%;
    border: 1px solid rgba(0, 0, 0, 0.45);
    padding: 0;
    cursor: pointer;
    transition: transform 0.12s, box-shadow 0.12s;
  }
  .swatch:hover {
    transform: scale(1.18);
  }
  .swatch.active {
    transform: scale(1.2);
    box-shadow: 0 0 0 1px #111, 0 0 0 2.5px #fff;
  }

  /* Official-style Power Creep powers list in right aside */
  .pc-powers-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .pc-power-item {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 4px 6px;
    background: #1a1a1a;
    border: 1px solid rgba(197, 68, 68, 0.3);
    border-radius: 3px;
  }
  .pc-power-item.cooling {
    border-color: #353535;
    opacity: 0.85;
  }
  .pc-power-icon {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: #121212;
    border: 1px solid rgba(197, 68, 68, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .pc-power-icon img,
  .pc-power-icon svg {
    width: 20px;
    height: 20px;
    display: block;
  }
  .pc-power-mid {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .pc-power-name {
    font-size: 11px;
    font-weight: 500;
    color: #e4e4e4;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.15;
  }
  .pc-power-pips {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .pc-pip {
    width: 9px;
    height: 3.5px;
    border-radius: 1px;
    background: #333;
  }
  .pc-pip.on {
    background: #cc3d3e;
    box-shadow: 0 0 3px rgba(204, 61, 62, 0.55);
  }
  .pc-power-lv {
    margin-left: 4px;
    font-size: 9.5px;
    color: #ff9a9a;
    font-weight: 600;
    line-height: 1;
  }
  .pc-power-cd {
    flex-shrink: 0;
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .cd-val {
    color: #ffd180;
    font-weight: 600;
  }
  .cd-ready {
    color: #78c882;
    font-weight: 500;
  }
  .notify-check {
    display: flex;
    align-items: center;
    gap: 7px;
    color: #aaa;
    font-size: 12px;
    margin: 8px 0 4px;
    cursor: pointer;
  }
  .notify-check:hover {
    color: #ddd;
  }
  .notify-check input[type='checkbox'] {
    accent-color: #3f51b5;
    width: 14px;
    height: 14px;
    margin: 0;
    cursor: pointer;
  }
  .actions {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 8px;
  }
  /* Official Material md-button.allwidth inside aside */
  .aside-btn {
    display: block;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.04);
    font-size: 11px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    text-align: center;
    cursor: pointer;
    transition: background-color 0.15s, opacity 0.15s;
  }
  .aside-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .aside-btn.primary {
    color: #7986cb;
  }
  .aside-btn.primary:hover:not(:disabled) {
    background: rgba(121, 134, 203, 0.15);
    color: #9fa8da;
  }
  .aside-btn.warn-btn {
    color: #ff9800;
  }
  .aside-btn.warn-btn:hover:not(:disabled) {
    background: rgba(255, 152, 0, 0.14);
    color: #ffb74d;
  }
  .aside-btn.danger-solid {
    background: #c62828;
    color: #fff;
  }
  .aside-btn.danger-solid:hover:not(:disabled) {
    background: #e53935;
  }
  .destroy-confirm {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px;
    border-radius: 2px;
    background: rgba(198, 40, 40, 0.14);
    border: 1px solid rgba(229, 57, 53, 0.35);
  }
  .destroy-confirm-text {
    font-size: 11px;
    color: #ffb3b3;
    line-height: 1.35;
  }
  .destroy-confirm-row {
    display: flex;
    gap: 4px;
  }
  .destroy-confirm-row .aside-btn {
    flex: 1;
    color: #ddd;
  }
  .destroy-confirm-row .aside-btn.danger-solid {
    color: #fff;
  }
  .link-btn {
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    cursor: pointer;
    font-size: inherit;
  }
  .link-btn:hover {
    text-decoration: underline;
  }

  /* Layout helpers: invisible on desktop so 210px aside stays 100% unchanged */
  .mob-split,
  .mob-main,
  .mob-side,
  .mob-kv-grid,
  .mob-contents,
  .mob-span-2,
  .mob-section-div {
    display: contents;
  }

  /* Mobile clean, flat, square-balanced inspector layout (no nested dark inner cards) */
  .object-properties.mobile {
    font-size: 12px;
  }
  .object-properties.mobile .object-properties-id {
    margin: -8px -10px 8px -10px;
    padding: 4px 8px 4px 10px;
    background-color: rgba(0, 0, 0, 0.18);
    color: #7c8399;
    font-size: 10.5px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }
  .object-properties.mobile .mob-split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr);
    gap: 6px 10px;
    align-items: start;
  }
  /* Creep Body: right column sized tightly for strictly 10 dots per row (50 parts = 5×10)
     with clean visible gaps even when every part has a white boost ring */
  .object-properties.mobile .mob-split.creep-split {
    grid-template-columns: minmax(0, 1fr) 154px;
    gap: 6px 8px;
  }
  .object-properties.mobile .mob-split.creep-split .mob-side {
    padding-left: 8px;
  }
  .object-properties.mobile .mob-split.creep-split .mob-side :global(.body-header) {
    font-size: 10px;
    white-space: nowrap;
  }
  .object-properties.mobile .mob-split.creep-split .mob-side :global(.body-dots) {
    display: grid;
    grid-template-columns: repeat(10, 12px);
    grid-auto-rows: 12px;
    gap: 2.5px;
    padding: 2px 1px;
    justify-items: center;
    align-items: center;
  }
  .object-properties.mobile .mob-split.creep-split .mob-side :global(.bodypart) {
    width: 9.5px;
    height: 9.5px;
  }
  .object-properties.mobile .mob-split.creep-split .mob-side :global(.bodypart.boost) {
    width: 12px;
    height: 12px;
    border: 1.5px solid #fff;
    margin: 0;
  }
  .object-properties.mobile .mob-main {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .object-properties.mobile .mob-side {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    border-left: 1px solid rgba(255, 255, 255, 0.08);
    padding-left: 10px;
  }
  .object-properties.mobile .mob-kv-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 3px 12px;
    align-items: baseline;
  }
  .object-properties.mobile .mob-span-2 {
    display: block;
    grid-column: 1 / -1;
  }
  .object-properties.mobile .mob-section-div {
    display: block;
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }
  .object-properties.mobile .prop-line {
    line-height: 1.5;
  }
  .object-properties.mobile .say-box {
    background: transparent;
    padding: 2px 0 2px 8px;
    margin: 4px 0 2px;
    border-radius: 0;
    border-left: 2px solid rgba(255, 255, 255, 0.2);
  }
  /* Flatten nested .body strips into clean transparent divided regions */
  .object-properties.mobile :global(.body) {
    margin: 0;
    padding: 0;
    background: transparent;
    border: none;
    border-radius: 0;
  }
  .object-properties.mobile :global(.body-summary) {
    border-top-color: rgba(255, 255, 255, 0.07);
  }
  .object-properties.mobile .mob-side :global(.carry-resource) {
    width: 100%;
    font-size: 11.5px;
  }
  .object-properties.mobile .mob-side :global(.body-dots) {
    gap: 5px;
  }
  .object-properties.mobile .mob-side :global(.bodypart) {
    width: 10.5px;
    height: 10.5px;
  }
  .object-properties.mobile .mob-side :global(.bodypart.boost) {
    width: 13.5px;
    height: 13.5px;
    border: 1.5px solid #fff;
    margin: -1.5px;
  }
  .object-properties.mobile .mob-side .pc-power-item {
    padding: 4px 5px;
    gap: 5px;
    background: rgba(255, 255, 255, 0.03);
  }
  .object-properties.mobile .mob-side .pc-power-icon {
    width: 21px;
    height: 21px;
  }
  .object-properties.mobile .mob-side .pc-power-icon img,
  .object-properties.mobile .mob-side .pc-power-icon svg {
    width: 17px;
    height: 17px;
  }
  .object-properties.mobile .mob-side .pc-pip {
    width: 7px;
  }
  .object-properties.mobile .notify-check {
    margin: 8px 0 2px;
    padding: 6px 0 2px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }
  .object-properties.mobile .actions {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
  }
  .object-properties.mobile .notify-check + .actions {
    margin-top: 4px;
    padding-top: 2px;
    border-top: none;
  }
  .object-properties.mobile .aside-btn {
    flex: 1 1 100px;
    width: auto;
    padding: 7px 10px;
    border-radius: 5px;
    font-size: 11.5px;
    background: rgba(255, 255, 255, 0.06);
  }
  .object-properties.mobile .destroy-confirm {
    flex: 1 1 100%;
    border-radius: 6px;
  }
  .object-properties.mobile .flag-colors {
    margin: 8px 0 2px;
    padding: 6px 0 2px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }
  .object-properties.mobile .swatches {
    gap: 4px;
    padding: 4px 0;
  }
  .object-properties.mobile .swatch {
    width: 22px;
    height: 22px;
    flex: 0 0 22px;
  }
  .object-properties.mobile .flag-pos-form {
    gap: 6px;
  }
  .object-properties.mobile .flag-pos-form input {
    height: 28px;
    padding: 0 6px;
    font-size: 12px;
  }
  .object-properties.mobile .flag-pos-form .fp-room {
    flex: 1;
    width: auto;
  }
  .object-properties.mobile .flag-pos-form .fp-xy {
    width: 52px;
  }
  .object-properties.mobile .flag-pos-form .fp-go {
    height: 28px;
    padding: 0 12px;
  }
</style>
