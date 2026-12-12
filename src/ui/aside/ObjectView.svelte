<script lang="ts">
  import { onDestroy } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import {
    CONTROLLER_LEVELS,
    FLAG_COLORS,
    FLAG_COLOR_NAMES,
    MINERAL_COLORS,
    STRUCTURE_NAMES,
    fmtDate,
    fmtNum,
    resourceColor,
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
  import type { RoomObject } from '../../lib/game/RoomState';
  import AsideBlock from './AsideBlock.svelte';
  import CreepBody from './CreepBody.svelte';
  import OwnerRow from './OwnerRow.svelte';
  import SignBox from './SignBox.svelte';
  import StoreView from './StoreView.svelte';
  import {
    DENSITY_COLORS,
    DENSITY_NAMES,
    extractStore,
    objectTypeLabel,
    resolveUsername,
    ticksLeft,
  } from './helpers';

  const NON_STRUCTURE_TYPES = new Set(['controller', 'flag', 'creep', 'powerCreep', 'constructionSite']);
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
  const DIR_ARROWS: Record<number, string> = {
    1: '⬆',
    2: '↗',
    3: '➡',
    4: '↘',
    5: '⬇',
    6: '↙',
    7: '⬅',
    8: '↖',
  };

  const OBJECT_PRIORITY: Record<string, number> = {
    creep: 10,
    powerCreep: 10,
    energy: 6,
    tombstone: 5,
    ruin: 5,
    constructionSite: 4,
    rampart: 3,
    flag: 2,
    road: 1,
  };

  let copiedId = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let editPosId = $state<string | null>(null);
  let editRoom = $state('');
  let editX = $state(25);
  let editY = $state(25);

  $effect(() => {
    void [ui.selectedRoom, ui.selectedX, ui.selectedY, ui.selectedId];
    copiedId = null;
    editPosId = null;
  });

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
      ui.showToast(`Invalid room name: ${editRoom}`, 'error');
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

  let tileKey = $derived(`${ui.selectedRoom ?? ''}:${ui.selectedX}:${ui.selectedY}`);

  let inspectedItems = $derived.by(() => {
    void ui.roomTick;
    const gtFallback = session.gameTime;
    const room = ui.selectedRoom;
    if (!room) return [];
    const state = ui.world?.getRoomState(room);
    if (!state) return [];

    const objs: RoomObject[] = [];
    const seen = new Set<string>();
    const pushLive = (id: string) => {
      if (seen.has(id)) return;
      const live = state.objects.get(id) || state.flags.find((f) => f._id === id);
      if (live) {
        seen.add(id);
        objs.push(live);
      }
    };

    if (ui.selectedX >= 0 && ui.selectedY >= 0) {
      for (const o of state.objectsAt(ui.selectedX, ui.selectedY)) {
        pushLive(o._id);
      }
    }
    if (objs.length === 0 && ui.selectedId) {
      pushLive(ui.selectedId);
    }
    if (objs.length === 0) return [];

    objs.sort((a, b) => {
      const pa = OBJECT_PRIORITY[a.type] ?? 7;
      const pb = OBJECT_PRIORITY[b.type] ?? 7;
      if (pa !== pb) return pb - pa;
      return String(a._id).localeCompare(String(b._id));
    });

    const gameTime = state.gameTime || gtFallback;
    const controllerUser = state.controller()?.user || session.userId || '';
    return objs.map((obj) => ({
      obj,
      state,
      room,
      gameTime,
      store: extractStore(obj),
      controllerUser,
    }));
  });

  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      copiedId = id;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copiedId = null), 1200);
    } catch {
      ui.showToast('Failed to copy ID', 'error');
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
    if (log.attack) lines.push(`Attack → (${log.attack.x}, ${log.attack.y})`);
    if (log.heal) lines.push(`Heal → (${log.heal.x}, ${log.heal.y})`);
    if (log.repair) lines.push(`Repair → (${log.repair.x}, ${log.repair.y})`);
    if (log.runReaction) {
      const r = log.runReaction;
      lines.push(`Reaction (${r.x1},${r.y1}) + (${r.x2},${r.y2})`);
    }
    if (log.reverseReaction) {
      const r = log.reverseReaction;
      lines.push(`Reverse (${r.x1},${r.y1}) + (${r.x2},${r.y2})`);
    }
    if (log.transferEnergy) lines.push(`Transfer → (${log.transferEnergy.x}, ${log.transferEnergy.y})`);
    if (log.processPower) lines.push('Processing power');
    return lines;
  }

  function jumpToRoom(roomName: string, x?: number, y?: number) {
    ui.world?.goToRoom(roomName, { x, y, roomPx: 800 });
  }
</script>

{#each inspectedItems as item (`${tileKey}:${item.obj._id}`)}
  {@const { obj, state, room, gameTime, store, controllerUser } = item}
  {@const isOwn = !!session.userId && obj.user === session.userId}
  {@const isOwnStructure = isOwn && !NON_STRUCTURE_TYPES.has(obj.type)}
  {@const effects = extractEffects(obj)}

  <AsideBlock
    id={`view:${obj._id}`}
    title={objectTypeLabel(obj)}
    badge={obj.name ? String(obj.name) : ''}
    highlight={true}
    defaultOpen={true}
    persist={false}
  >
    <div class="object-properties">
      <!-- Official .object-properties-id full-bleed strip -->
      <div class="object-properties-id">
        <span class="id-text selectable" title={obj._id}>ID: {obj._id}</span>
        <button
          type="button"
          class="copy-btn"
          title={copiedId === obj._id ? 'Copied!' : 'Copy ID'}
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
        {#if obj.user}
          <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
        {/if}
        {#if obj.name}
          <div class="prop-line"><span class="label">Name:</span><span class="selectable">{obj.name}</span></div>
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if obj.type === 'powerCreep'}
          {#if obj.className}
            <div class="prop-line"><span class="label">Class:</span>{obj.className}</div>
          {/if}
          {#if typeof obj.level === 'number'}
            <div class="prop-line"><span class="label">Level:</span>{obj.level}</div>
          {/if}
        {/if}
        {#if obj.spawning}
          <div class="prop-line"><span class="label">Status:</span><span class="amber">Spawning</span></div>
        {/if}
        {#if typeof obj.hits === 'number' && typeof obj.hitsMax === 'number' && obj.hitsMax > 0}
          <div class="prop-line">
            <span class="label">Hits:</span>
            <span class:damaged={obj.hits < obj.hitsMax * 0.3}>{fmtNum(obj.hits)} / {fmtNum(obj.hitsMax)}</span>
          </div>
        {/if}
        {#if obj.type === 'creep'}
          <div class="prop-line">
            <span class="label">Fatigue:</span>
            <span class:warn={(obj.fatigue ?? 0) > 0}>{fmtNum(obj.fatigue ?? 0)}</span>
          </div>
        {/if}
        {#if ttl !== null}
          <div class="prop-line">
            <span class="label">Time to live:</span>
            <span class:damaged={ttl < 50}>{fmtNum(ttl)}</span>
          </div>
        {/if}
        {#if saying}
          <div class="say-box selectable">&ldquo;{saying}&rdquo;</div>
        {/if}
        <StoreView {store} title="Carry" showEmpty={!!obj.storeCapacity} />
        {#if obj.type === 'creep'}
          <CreepBody body={obj.body} />
        {/if}
        {#if obj.type === 'powerCreep' && obj.powers && typeof obj.powers === 'object'}
          {@const powerEntries = Object.entries(obj.powers as Record<string, any>)}
          {#if powerEntries.length > 0}
            <div class="body">
              <div class="body-header"><span class="label">Powers</span><span class="pull-right">{powerEntries.length}</span></div>
              {#each powerEntries as [pid, pval]}
                {@const cd = ticksLeft(pval?.cooldownTime, gameTime)}
                <div class="sub-row">
                  <span>#{pid} (Lv {pval?.level ?? 1})</span>
                  {#if cd && cd > 0}
                    <span class="warn">{fmtNum(cd)}</span>
                  {:else}
                    <span class="upgraded">Ready</span>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        {/if}
        {#if isOwn}
          <label class="notify-check">
            <input
              type="checkbox"
              checked={obj.notifyWhenAttacked !== false}
              onchange={(e) => setNotifyWhenAttacked(obj._id, (e.currentTarget as HTMLInputElement).checked)}
            />
            <span>Notify me when attacked</span>
          </label>
          <div class="actions">
            {#if obj.name}
              <button
                type="button"
                class="aside-btn primary"
                onclick={() => watchMemory(obj.type === 'powerCreep' ? 'powerCreeps.' : 'creeps.', obj.name)}
              >
                View memory
              </button>
            {/if}
            {#if obj.type === 'creep'}
              <button type="button" class="aside-btn warn-btn" onclick={() => suicideCreep(room, obj._id)}>
                Suicide
              </button>
            {/if}
          </div>
        {/if}

      <!-- SPAWN -->
      {:else if obj.type === 'spawn'}
        {#if obj.user}
          <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
        {/if}
        {#if obj.name}
          <div class="prop-line"><span class="label">Name:</span><span class="selectable">{obj.name}</span></div>
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if obj.off}
          <div class="prop-line warn">Disabled (RCL too low)</div>
        {/if}
        <StoreView {store} title="Energy" />
        {#if typeof obj.hits === 'number' && obj.hitsMax > 0}
          <div class="prop-line"><span class="label">Hits:</span>{fmtNum(obj.hits)} / {fmtNum(obj.hitsMax)}</div>
        {/if}
        {#if obj.spawning}
          {@const sp = obj.spawning}
          {@const rem = sp.remainingTime !== undefined ? sp.remainingTime : ticksLeft(sp.spawnTime, gameTime)}
          {@const need = sp.needTime ?? 0}
          <div class="body">
            <div class="body-header"><span class="label">Spawning</span></div>
            {#if rem !== null}
              <div class="prop-line">
                <span class="label">Time remaining:</span>
                {fmtNum(rem)}{#if need > 0} / {fmtNum(need)}{/if}
              </div>
            {/if}
            {#if Array.isArray(sp.directions) && sp.directions.length > 0}
              <div class="prop-line">
                <span class="label">Directions:</span>
                {sp.directions.map((d: number) => DIR_ARROWS[d] || d).join(' ')}
              </div>
            {/if}
            {#if sp.name}
              <div class="prop-line"><span class="label">Name:</span><span class="selectable">{sp.name}</span></div>
            {/if}
          </div>
        {/if}
        {#if isOwn && obj.name}
          <div class="actions">
            <button type="button" class="aside-btn primary" onclick={() => watchMemory('spawns.', obj.name)}>
              View memory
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

        {#if obj.user}
          <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
        {:else}
          <div class="prop-line"><span class="label">Owner:</span>None</div>
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        <div class="prop-line"><span class="label">Level:</span>{level}</div>
        {#if progressTotal}
          <div class="prop-line">
            <span class="label">Progress:</span>
            {fmtNum(obj.progress ?? 0)} / {fmtNum(progressTotal)}
          </div>
        {/if}
        {#if res?.user}
          <OwnerRow
            label="Reserved"
            username={resolveUsername(state, res.user)}
            userId={res.user}
            suffix={resTicks !== null ? `(${fmtNum(resTicks)})` : ''}
          />
        {/if}
        {#if downgradeTicks !== null}
          <div class="prop-line" class:damaged={downgradeTicks < 1000}>
            <span class="label">Downgrade in:</span>{fmtNum(downgradeTicks)}
          </div>
        {/if}
        {#if upgBlocked && upgBlocked > 0}
          <div class="prop-line damaged"><span class="label">Upgrade blocked:</span>{fmtNum(upgBlocked)}</div>
        {/if}
        <div class="prop-line"><span class="label">Safe modes available:</span>{obj.safeModeAvailable ?? 0}</div>
        {#if safeCd && safeCd > 0}
          <div class="prop-line"><span class="label">Safe mode cooldown:</span>{fmtNum(safeCd)}</div>
        {/if}
        {#if safeTicks !== null}
          <div class="prop-line safe"><span class="label">Safe mode:</span>{fmtNum(safeTicks)}</div>
        {/if}
        <div class="prop-line">
          <span class="label">Power enabled:</span>
          {#if obj.isPowerEnabled}
            <span class="damaged">Yes</span>
          {:else}
            <span>No</span>
          {/if}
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
              Activate safe mode
            </button>
            <button type="button" class="aside-btn primary" onclick={() => unclaimController(room, obj._id)}>
              Unclaim
            </button>
          </div>
        {/if}

      <!-- SOURCE -->
      {:else if obj.type === 'source'}
        {@const regen = ticksLeft(obj.nextRegenerationTime, gameTime)}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        <div class="prop-line">
          <span class="label">Energy:</span>{fmtNum(obj.energy ?? 0)} / {fmtNum(obj.energyCapacity ?? 3000)}
        </div>
        {#if regen && regen > 0}
          <div class="prop-line"><span class="label">Regeneration in:</span>{fmtNum(regen)}</div>
        {/if}

      <!-- MINERAL -->
      {:else if obj.type === 'mineral'}
        {@const mc = MINERAL_COLORS[obj.mineralType]}
        {@const regen = ticksLeft(obj.nextRegenerationTime, gameTime)}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        <div class="prop-line">
          <span class="label">Type:</span>
          <span
            class="mineral-pill"
            style="color:{mc?.text || '#ccc'};background:{mc?.fill || '#444'};border-color:{mc?.text || '#666'}"
          >
            {obj.mineralType}
          </span>
        </div>
        {#if obj.density && DENSITY_NAMES[obj.density]}
          <div class="prop-line">
            <span class="label">Density:</span>
            <span style="color:{DENSITY_COLORS[obj.density]}">{DENSITY_NAMES[obj.density]}</span>
          </div>
        {/if}
        <div class="prop-line"><span class="label">Amount:</span>{fmtNum(obj.mineralAmount ?? 0)}</div>
        {#if regen && regen > 0}
          <div class="prop-line"><span class="label">Regeneration in:</span>{fmtNum(regen)}</div>
        {/if}

      <!-- DEPOSIT -->
      {:else if obj.type === 'deposit'}
        {@const cd = cooldownTicks(obj, gameTime)}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        <div class="prop-line">
          <span class="label">Type:</span>
          <span class="res-dot" style="background:{resourceColor(obj.depositType || '')}"></span>
          {obj.depositType}
        </div>
        <div class="prop-line"><span class="label">Harvested:</span>{fmtNum(obj.harvested ?? 0)}</div>
        <div class="prop-line"><span class="label">Last cooldown:</span>{fmtNum(obj.lastCooldown ?? 0)}</div>
        {#if cd > 0}
          <div class="prop-line"><span class="label">Cooldown:</span><span class="warn">{fmtNum(cd)}</span></div>
        {/if}
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}

      <!-- CONSTRUCTION SITE -->
      {:else if obj.type === 'constructionSite'}
        {#if obj.user}
          <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
        {/if}
        <div class="prop-line">
          <span class="label">Structure:</span>{STRUCTURE_NAMES[obj.structureType] || obj.structureType}
        </div>
        {#if obj.name}
          <div class="prop-line"><span class="label">Name:</span><span class="selectable">{obj.name}</span></div>
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        <div class="prop-line">
          <span class="label">Progress:</span>{fmtNum(obj.progress ?? 0)} / {fmtNum(obj.progressTotal ?? 0)}
        </div>
        {#if isOwn}
          <div class="actions">
            <button type="button" class="aside-btn warn-btn" onclick={() => removeConstructionSite(room, obj._id)}>
              Remove construction site
            </button>
          </div>
        {/if}

      <!-- ROAD / WALL / RAMPART -->
      {:else if obj.type === 'road' || obj.type === 'constructedWall' || obj.type === 'rampart'}
        {@const decay = ticksLeft(obj.nextDecayTime ?? obj.decayTime, gameTime)}
        {#if obj.user}
          <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if typeof obj.hits === 'number' && typeof obj.hitsMax === 'number' && obj.hitsMax > 0}
          <div class="prop-line"><span class="label">Hits:</span>{fmtNum(obj.hits)} / {fmtNum(obj.hitsMax)}</div>
        {:else if obj.type === 'constructedWall'}
          <div class="prop-line"><span class="label">Hits:</span>Indestructible</div>
        {/if}
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}
        {#if obj.type === 'rampart'}
          {#if isOwn}
            <label class="notify-check">
              <input
                type="checkbox"
                checked={!!obj.isPublic}
                onchange={(e) => setRampartPublic(room, obj._id, (e.currentTarget as HTMLInputElement).checked)}
              />
              <span>Public rampart</span>
            </label>
          {:else}
            <div class="prop-line"><span class="label">Public:</span>{obj.isPublic ? 'Yes' : 'No'}</div>
          {/if}
        {/if}

      <!-- FLAG -->
      {:else if obj.type === 'flag'}
        {@const isMovingThis = ui.mode === 'moveFlag' && ui.movingFlag?.name === obj.name}
        <div class="prop-line"><span class="label">Name:</span><span class="selectable">{obj.name}</span></div>
        <div class="prop-line pos-line">
          <span><span class="label">Position:</span>{room} ({obj.x}, {obj.y})</span>
          <button
            type="button"
            class="pos-edit-toggle"
            title="Enter target coordinates"
            onclick={() => openEditPos(obj._id, room, obj.x, obj.y)}
          >
            {editPosId === obj._id ? '×' : '✎'}
          </button>
        </div>
        {#if editPosId === obj._id}
          <form
            class="flag-pos-form"
            onsubmit={(e) => {
              e.preventDefault();
              submitEditPos(obj);
            }}
          >
            <input type="text" class="fp-room" bind:value={editRoom} placeholder="Room" aria-label="Target room" />
            <input type="number" class="fp-xy" min="0" max="49" bind:value={editX} aria-label="Target X" />
            <input type="number" class="fp-xy" min="0" max="49" bind:value={editY} aria-label="Target Y" />
            <button type="submit" class="fp-go">Go</button>
          </form>
        {/if}
        <div class="flag-colors">
          <div class="flag-label">Primary color</div>
          <div class="swatches">
            {#each Object.entries(FLAG_COLORS) as [cid, hex]}
              {@const num = Number(cid)}
              <button
                type="button"
                class="swatch"
                class:active={obj.color === num}
                style="background:{hex}"
                title={FLAG_COLOR_NAMES[num] || cid}
                aria-label="Primary color {FLAG_COLOR_NAMES[num] || cid}"
                onclick={() => changeFlagColor(room, obj.name, num, obj.secondaryColor)}
              ></button>
            {/each}
          </div>
          <div class="flag-label">Secondary color</div>
          <div class="swatches">
            {#each Object.entries(FLAG_COLORS) as [cid, hex]}
              {@const num = Number(cid)}
              <button
                type="button"
                class="swatch"
                class:active={obj.secondaryColor === num}
                style="background:{hex}"
                title={FLAG_COLOR_NAMES[num] || cid}
                aria-label="Secondary color {FLAG_COLOR_NAMES[num] || cid}"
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
            {isMovingThis ? 'Click tile to place (Cancel)' : 'Change position'}
          </button>
          <button type="button" class="aside-btn primary" onclick={() => watchMemory('flags.', obj.name)}>
            View memory
          </button>
          <button type="button" class="aside-btn warn-btn" onclick={() => removeFlag(room, obj.name)}>
            Remove flag
          </button>
        </div>

      <!-- TOMBSTONE -->
      {:else if obj.type === 'tombstone'}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        {@const ownerId = obj.user || obj.creepOwner}
        {#if ownerId}
          <OwnerRow username={resolveUsername(state, ownerId)} userId={ownerId} />
        {/if}
        {#if obj.creepName}
          <div class="prop-line"><span class="label">Creep:</span><span class="selectable">{obj.creepName}</span></div>
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if obj.deathTime}
          <div class="prop-line"><span class="label">Died at:</span>tick #{fmtNum(obj.deathTime)}</div>
        {/if}
        {#if typeof obj.creepTicksToLive === 'number'}
          <div class="prop-line"><span class="label">TTL left:</span>{fmtNum(obj.creepTicksToLive)}</div>
        {/if}
        {#if obj.creepSaying}
          <div class="say-box selectable">&ldquo;{obj.creepSaying}&rdquo;</div>
        {/if}
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}
        <StoreView {store} title="Store" showEmpty />

      <!-- RUIN -->
      {:else if obj.type === 'ruin'}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        {@const sType = obj.structure?.type}
        {@const sOwner = obj.structure?.user}
        {#if sOwner}
          <OwnerRow username={resolveUsername(state, sOwner)} userId={sOwner} />
        {/if}
        {#if sType}
          <div class="prop-line"><span class="label">Structure:</span>{STRUCTURE_NAMES[sType] || sType}</div>
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if obj.destroyTime}
          <div class="prop-line"><span class="label">Destroyed:</span>tick #{fmtNum(obj.destroyTime)}</div>
        {/if}
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}
        <StoreView {store} title="Store" showEmpty />

      <!-- PORTAL -->
      {:else if obj.type === 'portal'}
        {@const dest = obj.destination}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if dest}
          {#if dest.shard}
            <div class="prop-line"><span class="label">Dest shard:</span>{dest.shard}</div>
          {/if}
          {#if dest.room}
            <div class="prop-line">
              <span class="label">Destination:</span>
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
          <div class="prop-line"><span class="label">Unstable:</span><span class="warn">{fmtDate(obj.unstableDate)}</span></div>
        {/if}
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}

      <!-- POWER BANK -->
      {:else if obj.type === 'powerBank'}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if typeof obj.hits === 'number' && obj.hitsMax > 0}
          <div class="prop-line"><span class="label">Hits:</span>{fmtNum(obj.hits)} / {fmtNum(obj.hitsMax)}</div>
        {/if}
        <div class="prop-line">
          <span class="label">Power:</span>
          <span class="res-dot" style="background:{resourceColor('power')}"></span>
          {fmtNum(obj.power ?? 0)}
        </div>
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}

      <!-- KEEPER LAIR -->
      {:else if obj.type === 'keeperLair'}
        {@const spawnIn = ticksLeft(obj.nextSpawnTime, gameTime)}
        <OwnerRow username={resolveUsername(state, obj.user || '3')} userId={obj.user || '3'} />
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if spawnIn !== null}
          <div class="prop-line"><span class="label">Next spawn:</span>{fmtNum(spawnIn)}</div>
        {/if}

      <!-- INVADER CORE -->
      {:else if obj.type === 'invaderCore'}
        {@const deployIn = ticksLeft(obj.deployTime, gameTime)}
        {@const decay = ticksLeft(obj.decayTime, gameTime)}
        <OwnerRow username={resolveUsername(state, obj.user || '2')} userId={obj.user || '2'} />
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if typeof obj.level === 'number'}
          <div class="prop-line"><span class="label">Level:</span>{obj.level}</div>
        {/if}
        {#if typeof obj.hits === 'number' && obj.hitsMax > 0}
          <div class="prop-line"><span class="label">Hits:</span>{fmtNum(obj.hits)} / {fmtNum(obj.hitsMax)}</div>
        {/if}
        {#if deployIn && deployIn > 0}
          <div class="prop-line"><span class="label">Deploys in:</span><span class="warn">{fmtNum(deployIn)}</span></div>
        {/if}
        {#if obj.spawning}
          {@const rem = ticksLeft(obj.spawning.spawnTime, gameTime)}
          <div class="prop-line">
            <span class="label">Spawning:</span>
            <span class="amber">{obj.spawning.name || 'Invader'}{rem !== null ? ` (${rem})` : ''}</span>
          </div>
        {/if}
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}
        <StoreView {store} title="Store" />

      <!-- NUKE -->
      {:else if obj.type === 'nuke'}
        {@const landIn = ticksLeft(obj.landTime, gameTime)}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if obj.launchRoomName}
          <div class="prop-line">
            <span class="label">Launch room:</span>
            <button type="button" class="link-btn" onclick={() => jumpToRoom(obj.launchRoomName)}>
              {obj.launchRoomName}
            </button>
          </div>
        {/if}
        {#if landIn !== null}
          <div class="prop-line"><span class="label">Lands in:</span><span class="damaged">{fmtNum(landIn)}</span></div>
        {/if}

      <!-- DROPPED RESOURCE -->
      {:else if obj.type === 'energy'}
        {@const resType = obj.resourceType || 'energy'}
        {@const amt = obj.amount ?? obj.energy ?? 0}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        <div class="prop-line">
          <span class="label">Resource:</span>
          <span class="res-dot" style="background:{resourceColor(resType)}"></span>
          {resType}
        </div>
        <div class="prop-line"><span class="label">Amount:</span>{fmtNum(amt)}</div>

      <!-- STANDARD STRUCTURES -->
      {:else}
        {@const cd = cooldownTicks(obj, gameTime)}
        {@const decay = ticksLeft(obj.nextDecayTime ?? obj.decayTime, gameTime)}
        {@const actions = formatActionLog(obj)}
        {#if obj.user}
          <OwnerRow username={resolveUsername(state, obj.user)} userId={obj.user} />
        {/if}
        {#if obj.name}
          <div class="prop-line"><span class="label">Name:</span><span class="selectable">{obj.name}</span></div>
        {/if}
        <div class="prop-line"><span class="label">Position:</span>{obj.x}, {obj.y}</div>
        {#if obj.off}
          <div class="prop-line warn">Disabled (RCL too low)</div>
        {/if}
        {#if typeof obj.hits === 'number' && typeof obj.hitsMax === 'number' && obj.hitsMax > 0}
          <div class="prop-line"><span class="label">Hits:</span>{fmtNum(obj.hits)} / {fmtNum(obj.hitsMax)}</div>
        {/if}
        {#if obj.type === 'factory' && typeof obj.level === 'number'}
          <div class="prop-line"><span class="label">Level:</span>{obj.level}</div>
        {/if}
        {#if obj.type === 'lab' && obj.mineralType}
          <div class="prop-line">
            <span class="label">Mineral:</span>
            <span class="res-dot" style="background:{resourceColor(obj.mineralType)}"></span>
            {obj.mineralType}
          </div>
        {/if}
        {#if obj.type === 'observer' && obj.observeRoom}
          <div class="prop-line">
            <span class="label">Observing:</span>
            <button type="button" class="link-btn" onclick={() => jumpToRoom(obj.observeRoom)}>
              {obj.observeRoom}
            </button>
          </div>
        {/if}
        {#if obj.type === 'terminal' && obj.send}
          <div class="prop-line">
            <span class="label">Sending:</span>
            {fmtNum(obj.send.amount)} {obj.send.resourceType} → {obj.send.targetRoomName}
          </div>
        {/if}
        {#if cd > 0}
          <div class="prop-line"><span class="label">Cooldown:</span><span class="warn">{fmtNum(cd)}</span></div>
        {/if}
        {#if decay !== null}
          <div class="prop-line"><span class="label">Decay in:</span>{fmtNum(decay)}</div>
        {/if}
        {#if STORAGE_STRUCT_TYPES.has(obj.type) || store.hasData}
          <StoreView {store} title="Store" />
        {/if}
        {#if actions.length > 0}
          <div class="body">
            <div class="body-header"><span class="label">Action</span></div>
            {#each actions as act}
              <div class="sub-line">{act}</div>
            {/each}
          </div>
        {/if}
      {/if}

      <!-- Active Power / Special Effects -->
      {#if effects.length > 0}
        <div class="body">
          <div class="body-header"><span class="label">Effects</span><span class="pull-right">{effects.length}</span></div>
          {#each effects as eff}
            {@const left = ticksLeft(eff.endTime, gameTime)}
            <div class="sub-row">
              <span>#{eff.id}{#if eff.level !== undefined} Lv {eff.level}{/if}</span>
              {#if left !== null}
                <span class="amber">{fmtNum(left)}</span>
              {/if}
            </div>
          {/each}
        </div>
      {/if}

      <!-- Own structure controls: Notify when attacked + Destroy -->
      {#if isOwnStructure}
        <label class="notify-check">
          <input
            type="checkbox"
            checked={obj.notifyWhenAttacked !== false}
            onchange={(e) => setNotifyWhenAttacked(obj._id, (e.currentTarget as HTMLInputElement).checked)}
          />
          <span>Notify me when attacked</span>
        </label>
        <div class="actions">
          <button
            type="button"
            class="aside-btn warn-btn"
            onclick={() => destroyStructure(room, obj._id, controllerUser)}
          >
            Destroy this structure
          </button>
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
  .res-dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    vertical-align: middle;
    margin-right: 3px;
  }
  .mineral-pill {
    display: inline-block;
    padding: 0 5px;
    border-radius: 8px;
    border: 1px solid;
    font-size: 10px;
    font-weight: 700;
    line-height: 15px;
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
    flex-wrap: wrap;
    gap: 5px;
    align-items: center;
  }
  .swatch {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    border: 1px solid rgba(0, 0, 0, 0.45);
    padding: 0;
    cursor: pointer;
    transition: transform 0.12s, box-shadow 0.12s;
  }
  .swatch:hover {
    transform: scale(1.2);
  }
  .swatch.active {
    transform: scale(1.22);
    box-shadow: 0 0 0 1px #111, 0 0 0 3px #fff;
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
</style>
