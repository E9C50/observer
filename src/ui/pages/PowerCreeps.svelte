<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { gplLevel, fmtNum, fmtRound } from '../../lib/game/format';
  import {
    OPERATOR_POWERS,
    POWER_MAP,
    fmtPowerEffect,
    powerSpecsLine,
    powersAreValid,
    type PowerMeta,
  } from '../../lib/game/powers';
  import ResourceBadge from '../aside/ResourceBadge.svelte';
  import PageBar from './PageBar.svelte';
  import { badgeUrl, jumpToRoom } from './helpers';

  interface PowerCreepPower {
    level: number;
    cooldown?: number;
  }

  interface PowerCreep {
    _id: string;
    name: string;
    className: string;
    level: number;
    hits?: number;
    hitsMax?: number;
    store?: Record<string, number>;
    storeCapacity?: number;
    spawnCooldownTime?: number | null;
    deleteTime?: number;
    shard?: string;
    room?: string;
    x?: number;
    y?: number;
    ticksToLive?: number;
    powers?: Record<string, PowerCreepPower>;
  }

  const TIER_GROUPS: { tier: 0 | 10 | 20; title: string; powers: PowerMeta[] }[] = [
    { tier: 0, title: 'Core Powers (Unlock Lv 0)', powers: OPERATOR_POWERS.filter((p) => p.tier === 0) },
    { tier: 10, title: 'Advanced Powers (Unlock Lv 10)', powers: OPERATOR_POWERS.filter((p) => p.tier === 10) },
    { tier: 20, title: 'Master Powers (Unlock Lv 20)', powers: OPERATOR_POWERS.filter((p) => p.tier === 20) },
  ];

  const RING_R = 23;
  const RING_C = 2 * Math.PI * RING_R;

  let creeps = $state<PowerCreep[]>([]);
  let loading = $state(true);
  let error = $state('');
  let now = $state(Date.now());
  let clockTimer: ReturnType<typeof setInterval> | null = null;
  let badgeFailed = $state(false);

  // Create form
  let createOpen = $state(false);
  let createName = $state('');
  let creating = $state(false);
  let createErr = $state('');

  // Upgrade tree editor (one expanded creep at a time)
  let expandedId = $state<string | null>(null);
  let draftPowers = $state<Record<number, number>>({});
  let upgrading = $state(false);
  let upgradeErr = $state('');

  // Inline rename
  let renamingId = $state<string | null>(null);
  let renameValue = $state('');
  let renaming = $state(false);
  let renameErr = $state('');

  // Delete confirmation modal
  let deleteTarget = $state<PowerCreep | null>(null);
  let deleting = $state(false);
  let deleteErr = $state('');

  // Experimentation confirmation modal
  let expConfirmOpen = $state(false);
  let expStarting = $state(false);
  let expErr = $state('');

  let gpl = $derived(gplLevel(session.user?.power || 0));
  let myBadge = $derived(session.user?.username ? badgeUrl(session.user.username) : '');
  let sumLevels = $derived(creeps.reduce((s, c) => s + (Number(c.level) || 0), 0));
  let usedLevels = $derived(creeps.length + sumLevels);
  let freeLevels = $derived(Math.max(0, gpl.level - usedLevels));
  let spawnedCount = $derived(creeps.filter((c) => isSpawned(c)).length);

  let expEndTime = $derived(Number(session.user?.powerExperimentationTime) || 0);
  let expActive = $derived(expEndTime > now);
  let expCredits = $derived(Number(session.user?.powerExperimentations) || 0);

  function isSpawned(pc: PowerCreep): boolean {
    return pc.spawnCooldownTime === null || Boolean(pc.shard) || Boolean(pc.room);
  }

  function storeUsed(pc: PowerCreep): number {
    if (!pc.store) return 0;
    let total = 0;
    for (const v of Object.values(pc.store)) total += Number(v) || 0;
    return total;
  }

  function operatorIcon(pc: PowerCreep): string {
    const cls = pc.className || 'operator';
    const tier = Math.min(4, Math.ceil((Number(pc.level) || 0) / 6));
    return `/renderer/${cls}-lvl${tier}.svg`;
  }

  function ringOffset(pct: number): number {
    return RING_C * (1 - Math.max(0, Math.min(100, pct)) / 100);
  }

  function fmtCountdown(targetMs: number): string {
    const diff = Math.max(0, targetMs - now);
    const totalSec = Math.floor(diff / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function learnedPowers(pc: PowerCreep): { meta: PowerMeta; level: number }[] {
    if (!pc.powers) return [];
    const out: { meta: PowerMeta; level: number }[] = [];
    for (const [k, v] of Object.entries(pc.powers)) {
      const lvl = Number(v?.level) || 0;
      if (lvl <= 0) continue;
      const meta = POWER_MAP.get(Number(k));
      if (meta) out.push({ meta, level: lvl });
    }
    out.sort((a, b) => b.level - a.level || a.meta.id - b.meta.id);
    return out;
  }

  function initDraft(pc: PowerCreep) {
    const map: Record<number, number> = {};
    for (const p of OPERATOR_POWERS) {
      map[p.id] = Number(pc.powers?.[String(p.id)]?.level) || 0;
    }
    draftPowers = map;
    upgradeErr = '';
  }

  function toggleExpand(pc: PowerCreep) {
    if (expandedId === pc._id) {
      expandedId = null;
      return;
    }
    expandedId = pc._id;
    initDraft(pc);
  }

  let expandedCreep = $derived(creeps.find((c) => c._id === expandedId) ?? null);
  let draftLevel = $derived.by(() => {
    let sum = 0;
    for (const v of Object.values(draftPowers)) sum += v;
    return sum;
  });
  let draftAdded = $derived(expandedCreep ? draftLevel - (Number(expandedCreep.level) || 0) : 0);

  function canIncrement(pc: PowerCreep, p: PowerMeta): { ok: boolean; reason: string } {
    const cur = draftPowers[p.id] || 0;
    if (cur >= 5) return { ok: false, reason: 'Already at max power level (5)' };
    if (draftLevel >= 25) return { ok: false, reason: 'Power Creep max level (25) reached' };
    if (draftAdded >= freeLevels) return { ok: false, reason: 'No free Power Levels remaining' };
    const reqLevel = p.levels[cur];
    if (draftLevel < reqLevel) return { ok: false, reason: `Requires Power Creep Level ${reqLevel}` };
    const next = { ...draftPowers, [p.id]: cur + 1 };
    if (!powersAreValid(next)) return { ok: false, reason: `Requires Power Creep Level ${reqLevel}` };
    return { ok: true, reason: `Upgrade ${p.name} to Lv ${cur + 1}` };
  }

  function canDecrement(pc: PowerCreep, p: PowerMeta): { ok: boolean; reason: string } {
    const persisted = Number(pc.powers?.[String(p.id)]?.level) || 0;
    const cur = draftPowers[p.id] || 0;
    if (cur <= persisted) return { ok: false, reason: 'Committed levels cannot be downgraded' };
    const next = { ...draftPowers, [p.id]: cur - 1 };
    if (!powersAreValid(next)) return { ok: false, reason: 'Required to keep a higher-tier draft power valid' };
    return { ok: true, reason: `Undo ${p.name} Lv ${cur}` };
  }

  function stepPower(pc: PowerCreep, p: PowerMeta, delta: 1 | -1) {
    if (delta === 1) {
      const check = canIncrement(pc, p);
      if (!check.ok) return;
      draftPowers = { ...draftPowers, [p.id]: (draftPowers[p.id] || 0) + 1 };
    } else {
      const check = canDecrement(pc, p);
      if (!check.ok) return;
      draftPowers = { ...draftPowers, [p.id]: (draftPowers[p.id] || 0) - 1 };
    }
    upgradeErr = '';
  }

  function setPowerTarget(pc: PowerCreep, p: PowerMeta, targetLvl: number) {
    const cur = draftPowers[p.id] || 0;
    if (targetLvl === cur) return;
    if (targetLvl > cur) {
      let next = { ...draftPowers };
      let added = draftAdded;
      let lvl = draftLevel;
      for (let t = cur + 1; t <= targetLvl; t++) {
        if (lvl >= 25 || added >= freeLevels) break;
        const cand = { ...next, [p.id]: t };
        if (!powersAreValid(cand)) break;
        next = cand;
        added++;
        lvl++;
      }
      draftPowers = next;
    } else {
      const persisted = Number(pc.powers?.[String(p.id)]?.level) || 0;
      const clamped = Math.max(persisted, targetLvl);
      const cand = { ...draftPowers, [p.id]: clamped };
      if (powersAreValid(cand)) {
        draftPowers = cand;
      }
    }
    upgradeErr = '';
  }

  async function loadAll() {
    if (!session.api) return;
    loading = true;
    error = '';
    try {
      const [listRes, meRes] = await Promise.all([
        session.api.powerCreepsList(),
        session.api.me().catch(() => null),
      ]);
      if (meRes) session.user = meRes;
      const list: PowerCreep[] = Array.isArray(listRes?.list) ? listRes.list : [];
      list.sort((a, b) => (b.level || 0) - (a.level || 0) || a.name.localeCompare(b.name));
      creeps = list;
      if (expandedId) {
        const updated = list.find((c) => c._id === expandedId);
        if (updated) initDraft(updated);
        else expandedId = null;
      }
    } catch (e: any) {
      error = e?.message || 'Power Creeps endpoint unavailable on this server';
    } finally {
      loading = false;
    }
  }

  async function submitCreate(e: Event) {
    e.preventDefault();
    if (!session.api || creating) return;
    const name = createName.trim();
    if (!name) {
      createErr = 'Please enter a name.';
      return;
    }
    if (creeps.some((c) => c.name === name)) {
      createErr = 'A Power Creep with that name already exists.';
      return;
    }
    creating = true;
    createErr = '';
    try {
      await session.api.powerCreepsCreate(name, 'operator');
      createName = '';
      createOpen = false;
      ui.showToast(`Created Operator "${name}"`);
      await loadAll();
    } catch (err: any) {
      createErr = err?.message || 'Failed to create Power Creep';
    } finally {
      creating = false;
    }
  }

  async function commitUpgrade(pc: PowerCreep) {
    if (!session.api || upgrading || draftAdded <= 0) return;
    upgrading = true;
    upgradeErr = '';
    try {
      const payload: Record<number, number> = {};
      for (const [k, v] of Object.entries(draftPowers)) {
        if (v > 0) payload[Number(k)] = v;
      }
      await session.api.powerCreepsUpgrade(pc._id, payload);
      ui.showToast(`Upgraded ${pc.name} to Level ${draftLevel}`);
      await loadAll();
    } catch (err: any) {
      upgradeErr = err?.message || 'Upgrade failed';
    } finally {
      upgrading = false;
    }
  }

  function startRename(pc: PowerCreep) {
    renamingId = pc._id;
    renameValue = pc.name;
    renameErr = '';
  }

  async function commitRename(e: Event, pc: PowerCreep) {
    e.preventDefault();
    if (!session.api || renaming) return;
    const name = renameValue.trim();
    if (!name || name === pc.name) {
      renamingId = null;
      return;
    }
    renaming = true;
    renameErr = '';
    try {
      await session.api.powerCreepsRename(pc._id, name);
      renamingId = null;
      ui.showToast(`Renamed to "${name}"`);
      await loadAll();
    } catch (err: any) {
      renameErr = err?.message || 'Rename failed';
    } finally {
      renaming = false;
    }
  }

  async function confirmDelete() {
    if (!session.api || !deleteTarget || deleting) return;
    deleting = true;
    deleteErr = '';
    try {
      await session.api.powerCreepsDelete(deleteTarget._id);
      const name = deleteTarget.name;
      if (expandedId === deleteTarget._id) expandedId = null;
      deleteTarget = null;
      ui.showToast(expActive ? `Deleted "${name}"` : `Scheduled "${name}" for deletion (24h)`);
      await loadAll();
    } catch (err: any) {
      deleteErr = err?.message || 'Delete failed';
    } finally {
      deleting = false;
    }
  }

  async function cancelDelete(pc: PowerCreep) {
    if (!session.api) return;
    try {
      await session.api.powerCreepsCancelDelete(pc._id);
      ui.showToast(`Cancelled deletion of "${pc.name}"`);
      await loadAll();
    } catch (err: any) {
      ui.showToast(err?.message || 'Failed to cancel deletion', 'error');
    }
  }

  async function activateExperimentation() {
    if (!session.api || expStarting) return;
    expStarting = true;
    expErr = '';
    try {
      await session.api.powerCreepsExperimentation();
      expConfirmOpen = false;
      ui.showToast('24h Power Experimentation mode activated');
      await loadAll();
    } catch (err: any) {
      expErr = err?.message || 'Failed to activate experimentation mode';
    } finally {
      expStarting = false;
    }
  }

  onMount(() => {
    loadAll();
    clockTimer = setInterval(() => {
      now = Date.now();
    }, 1000);
  });

  onDestroy(() => {
    if (clockTimer) clearInterval(clockTimer);
  });
</script>

<div class="page-scroll">
  <section class="power-creeps">
    <PageBar
      title="Power Creeps"
      subtitle="GPL {gpl.level} · {fmtNum(session.user?.power ?? 0)} power · {freeLevels} free {freeLevels === 1 ? 'level' : 'levels'}"
      maxWidth="960px"
    >
      {#snippet leading()}
        <div class="jumbo-gpl" title="Global Power Level {gpl.level} ({gpl.progressPct.toFixed(1)}%)">
          <svg viewBox="0 0 56 56" aria-hidden="true">
            <circle cx="28" cy="28" r={RING_R} class="ring-track" />
            <circle
              cx="28"
              cy="28"
              r={RING_R}
              class="ring-fill"
              stroke-dasharray={RING_C}
              stroke-dashoffset={ringOffset(gpl.progressPct)}
            />
          </svg>
          <div class="ring-text">
            <div class="ring-num">{gpl.level}</div>
            <div class="ring-lbl">GPL</div>
          </div>
        </div>
      {/snippet}

      {#snippet actions()}
        <button type="button" class="md-btn" onclick={loadAll} disabled={loading}>
          {loading ? 'Loading…' : '↻ Refresh'}
        </button>
        <button
          type="button"
          class="md-btn primary"
          onclick={() => {
            createOpen = !createOpen;
            createErr = '';
          }}
        >
          {createOpen ? 'Close' : '+ Create Power Creep'}
        </button>
      {/snippet}
    </PageBar>

    <div class="pc-body">
      <!-- Official Summary Strip -->
      <div class="pc-block summary-grid">
        <div class="sum-cell">
          <div class="sum-lbl">Global Power Level</div>
          <div class="sum-val crimson">GPL {gpl.level}</div>
          <div class="sum-sub" title="{fmtNum(gpl.progress)} / {fmtNum(gpl.total)}">
            {fmtRound(gpl.progress)} / {fmtRound(gpl.total)} ({gpl.progressPct.toFixed(1)}%)
          </div>
        </div>

        <div class="sum-cell">
          <div class="sum-lbl">Free Power Levels</div>
          <div class="sum-val" class:teal={freeLevels > 0} class:muted={freeLevels === 0}>
            {freeLevels}
          </div>
          <div class="sum-sub">
            Used: {usedLevels} ({creeps.length} PC + {sumLevels} lv)
          </div>
        </div>

        <div class="sum-cell">
          <div class="sum-lbl">Power Creeps</div>
          <div class="sum-val">{creeps.length}</div>
          <div class="sum-sub">{spawnedCount} spawned · {creeps.length - spawnedCount} unspawned</div>
        </div>

        <div class="sum-cell">
          <div class="sum-lbl">Experimentation Mode</div>
          {#if expActive}
            <div class="sum-val amber">Active</div>
            <div class="sum-sub">Instant free delete · {fmtCountdown(expEndTime)} left</div>
          {:else}
            <div class="sum-val muted">{expCredits} available</div>
            <div class="sum-sub">
              {#if expCredits > 0}
                <button
                  type="button"
                  class="link-inline"
                  onclick={() => {
                    expErr = '';
                    expConfirmOpen = true;
                  }}
                >
                  Activate 24h free reset →
                </button>
              {:else}
                Standard 24h delete cooldown
              {/if}
            </div>
          {/if}
        </div>
      </div>

      <!-- Create Power Creep Drawer -->
      {#if createOpen}
        <form class="pc-block create-card" onsubmit={submitCreate}>
          <div class="create-head">
            <h2>Create New Power Creep</h2>
            <span class="cost-pill" class:insufficient={freeLevels <= 0}>
              Cost: 1 Free Power Level ({freeLevels} available)
            </span>
          </div>

          <div class="create-row">
            <div class="class-preview">
              <div class="pc-avatar sm">
                <img class="pc-sil" src="/renderer/operator-lvl0.svg" alt="Operator" />
                {#if myBadge && !badgeFailed}
                  <img class="pc-user-badge" src={myBadge} alt="" onerror={() => (badgeFailed = true)} />
                {/if}
              </div>
              <div>
                <div class="class-name">Operator</div>
                <div class="class-desc">
                  Economy, logistics &amp; defense specialist · Lv 0–25 · up to 26K hits &amp; 2.6K carry
                </div>
              </div>
            </div>

            <div class="create-inputs">
              <input
                type="text"
                class="off-input"
                maxlength="50"
                placeholder="Power Creep name (e.g. Op1)…"
                bind:value={createName}
                disabled={creating || freeLevels <= 0}
              />
              <button
                type="submit"
                class="md-btn primary"
                disabled={creating || freeLevels <= 0 || !createName.trim()}
              >
                {creating ? 'Creating…' : 'Create Operator'}
              </button>
              <button type="button" class="md-btn" onclick={() => (createOpen = false)}>Cancel</button>
            </div>
          </div>

          {#if freeLevels <= 0}
            <div class="inline-note">
              You need at least 1 Free Power Level (increase GPL by processing Power in a Power Spawn) to create a new Power Creep.
            </div>
          {/if}
          {#if createErr}
            <div class="inline-err">{createErr}</div>
          {/if}
        </form>
      {/if}

      <!-- Error / Loading / Empty / List -->
      {#if error}
        <div class="pc-block state-box err">{error}</div>
      {:else if loading && creeps.length === 0}
        <div class="pc-block state-box">Loading Power Creeps…</div>
      {:else if creeps.length === 0}
        <div class="pc-block state-box">
          <div class="empty-title">No Power Creeps yet</div>
          <div class="empty-sub">
            Process Power in your Power Spawns to raise your Global Power Level (GPL), then create and upgrade Operator Power Creeps here.
          </div>
          {#if freeLevels > 0 && !createOpen}
            <button type="button" class="md-btn primary" style="margin-top: 12px" onclick={() => (createOpen = true)}>
              + Create your first Power Creep
            </button>
          {/if}
        </div>
      {:else}
        <div class="pc-list">
          {#each creeps as pc (pc._id)}
            {@const spawned = isSpawned(pc)}
            {@const learned = learnedPowers(pc)}
            {@const isExpanded = expandedId === pc._id}
            {@const maxHits = pc.hitsMax ?? 1000 * ((pc.level || 0) + 1)}
            {@const maxStore = pc.storeCapacity ?? 100 * ((pc.level || 0) + 1)}
            {@const usedStore = storeUsed(pc)}
            <article class="pc-block pc-card" class:expanded={isExpanded} class:deleting={Boolean(pc.deleteTime)}>
              <div class="pc-main">
                <!-- Crimson Operator Silhouette + Player Badge -->
                <div class="pc-avatar">
                  <img class="pc-sil" src={operatorIcon(pc)} alt="{pc.className} level {pc.level}" />
                  {#if myBadge && !badgeFailed}
                    <img class="pc-user-badge" src={myBadge} alt="" onerror={() => (badgeFailed = true)} />
                  {/if}
                  <span class="lv-tag">Lv {pc.level}</span>
                </div>

                <!-- Metadata & Learned Powers -->
                <div class="pc-info">
                  <div class="pc-title-row">
                    {#if renamingId === pc._id}
                      <form class="rename-form" onsubmit={(e) => commitRename(e, pc)}>
                        <input
                          type="text"
                          class="off-input sm"
                          maxlength="50"
                          bind:value={renameValue}
                          disabled={renaming}
                        />
                        <button type="submit" class="md-btn sm primary" disabled={renaming}>
                          {renaming ? '…' : 'Save'}
                        </button>
                        <button type="button" class="md-btn sm" onclick={() => (renamingId = null)}>Cancel</button>
                        {#if renameErr}<span class="rename-err">{renameErr}</span>{/if}
                      </form>
                    {:else}
                      <h3 class="pc-name">{pc.name}</h3>
                      <span class="class-tag">{pc.className || 'operator'}</span>
                    {/if}

                    {#if spawned}
                      {#if pc.room}
                        <button
                          type="button"
                          class="status-pill spawned clickable"
                          title="Jump to {pc.room}"
                          onclick={() => jumpToRoom(pc.room!, pc.shard)}
                        >
                          Spawned · {pc.room}{#if pc.shard} ({pc.shard}){/if}
                        </button>
                      {:else}
                        <span class="status-pill spawned">
                          Spawned{#if pc.shard} · {pc.shard}{/if}
                        </span>
                      {/if}
                      {#if pc.ticksToLive !== undefined}
                        <span class="ttl-pill">TTL {fmtNum(pc.ticksToLive)}</span>
                      {/if}
                    {:else if pc.deleteTime}
                      <span class="status-pill deleting">Deleting in {fmtCountdown(pc.deleteTime)}</span>
                    {:else if pc.spawnCooldownTime && pc.spawnCooldownTime > now}
                      <span class="status-pill cooldown">Cooldown · {fmtCountdown(pc.spawnCooldownTime)}</span>
                    {:else}
                      <span class="status-pill idle">Unspawned</span>
                    {/if}
                  </div>

                  <div class="pc-stats">
                    <span>Level <b>{pc.level}</b> / 25</span>
                    <span title="{pc.hits !== undefined ? fmtNum(pc.hits) + ' / ' : ''}{fmtNum(maxHits)}">
                      Hits:
                      <b>
                        {#if pc.hits !== undefined}{fmtRound(pc.hits)} / {/if}{fmtRound(maxHits)}
                      </b>
                    </span>
                    <span title="{fmtNum(usedStore)} / {fmtNum(maxStore)}">
                      Carry: <b>{fmtRound(usedStore)} / {fmtRound(maxStore)}</b>
                    </span>
                    {#if pc.store?.ops}
                      <span class="ops-chip">
                        <b>{fmtNum(pc.store.ops)}</b>
                        <ResourceBadge resource="ops" />
                      </span>
                    {/if}
                  </div>

                  <!-- Learned Powers Summary Strip -->
                  {#if learned.length > 0}
                    <div class="learned-strip">
                      {#each learned as item (item.meta.id)}
                        <div
                          class="power-chip"
                          title="{item.meta.name} (Lv {item.level}/5) — {item.meta.desc} [{powerSpecsLine(item.meta)}]"
                        >
                          {#if item.meta.icon}
                            <img src={item.meta.icon} alt="" class="p-ico" />
                          {:else}
                            <svg class="p-ico" viewBox="0 0 32 32" aria-hidden="true">
                              <circle cx="16" cy="16" r="11.5" fill="none" stroke="#cc3d3e" stroke-width="1.4" stroke-dasharray="56 16" />
                              <path d="M16 9l2.2 2.2 3-.6.6 3L24 16l-2.2 2.2-.6 3-3-.6L16 23l-2.2-2.2-3 .6-.6-3L8 16l2.2-2.2.6-3 3 .6z" fill="#cc3d3e" />
                              <circle cx="16" cy="16" r="3.2" fill="#f4e383" />
                            </svg>
                          {/if}
                          <span class="p-chip-name">{item.meta.name}</span>
                          <span class="p-chip-lv">{item.level}</span>
                        </div>
                      {/each}
                    </div>
                  {:else}
                    <div class="no-powers">No powers learned yet — click "Powers / Upgrade" to assign levels.</div>
                  {/if}
                </div>

                <!-- Right Actions -->
                <div class="pc-actions">
                  <button
                    type="button"
                    class="md-btn"
                    class:primary={isExpanded || (freeLevels > 0 && pc.level < 25)}
                    onclick={() => toggleExpand(pc)}
                  >
                    {isExpanded ? 'Hide Tree' : freeLevels > 0 && pc.level < 25 ? 'Upgrade' : 'Powers'}
                  </button>

                  {#if !spawned}
                    <button
                      type="button"
                      class="md-btn"
                      disabled={Boolean(pc.deleteTime)}
                      onclick={() => startRename(pc)}
                    >
                      Rename
                    </button>
                    {#if pc.deleteTime}
                      <button type="button" class="md-btn warn" onclick={() => cancelDelete(pc)}>
                        Cancel Delete
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="md-btn danger-ghost"
                        onclick={() => {
                          deleteErr = '';
                          deleteTarget = pc;
                        }}
                      >
                        Delete
                      </button>
                    {/if}
                  {/if}
                </div>
              </div>

              <!-- Expandable Official Operator Power Upgrade Tree -->
              {#if isExpanded}
                <div class="upgrade-tree">
                  <div class="tree-banner">
                    <div class="tree-banner-left">
                      <span class="tree-title">Operator Power Tree</span>
                      <span class="tree-meta">
                        Level: <b>{pc.level}</b>
                        {#if draftAdded > 0}
                          → <b class="teal">{draftLevel}</b>
                        {/if}
                        / 25 · Free levels:
                        <b class:teal={freeLevels - draftAdded > 0}>{freeLevels - draftAdded}</b>
                      </span>
                    </div>
                    <div class="tree-banner-actions">
                      {#if draftAdded > 0}
                        <button type="button" class="md-btn sm" onclick={() => initDraft(pc)} disabled={upgrading}>
                          Reset Draft
                        </button>
                        <button
                          type="button"
                          class="md-btn sm primary"
                          onclick={() => commitUpgrade(pc)}
                          disabled={upgrading}
                        >
                          {upgrading ? 'Upgrading…' : `Apply Upgrade (+${draftAdded} lv)`}
                        </button>
                      {/if}
                    </div>
                  </div>

                  {#if upgradeErr}
                    <div class="inline-err" style="margin-bottom: 10px">{upgradeErr}</div>
                  {/if}

                  {#each TIER_GROUPS as grp (grp.tier)}
                    <div class="tier-group">
                      <div class="tier-head">{grp.title}</div>
                      <div class="powers-grid">
                        {#each grp.powers as p (p.id)}
                          {@const baseLvl = Number(pc.powers?.[String(p.id)]?.level) || 0}
                          {@const curLvl = draftPowers[p.id] || 0}
                          {@const inc = canIncrement(pc, p)}
                          {@const dec = canDecrement(pc, p)}
                          <div class="power-row" class:learned={curLvl > 0} class:pending={curLvl > baseLvl}>
                            <div class="pr-top">
                              <div class="pr-icon-wrap">
                                {#if p.icon}
                                  <img src={p.icon} alt="" class="pr-icon" />
                                {:else}
                                  <svg class="pr-icon" viewBox="0 0 32 32" aria-hidden="true">
                                    <circle cx="16" cy="16" r="11.5" fill="none" stroke="#cc3d3e" stroke-width="1.4" stroke-dasharray="56 16" />
                                    <path d="M16 9l2.2 2.2 3-.6.6 3L24 16l-2.2 2.2-.6 3-3-.6L16 23l-2.2-2.2-3 .6-.6-3L8 16l2.2-2.2.6-3 3 .6z" fill="#cc3d3e" />
                                    <circle cx="16" cy="16" r="3.2" fill="#f4e383" />
                                  </svg>
                                {/if}
                              </div>
                              <div class="pr-meta">
                                <div class="pr-name-row">
                                  <span class="pr-name">{p.name}</span>
                                  <span class="pr-lv" class:has={curLvl > 0} class:draft={curLvl > baseLvl}>
                                    Lv {curLvl}/5
                                  </span>
                                </div>
                                <div class="pr-desc">{p.desc}</div>
                                <div class="pr-specs">{powerSpecsLine(p)}</div>
                              </div>
                            </div>

                            <div class="pr-bottom">
                              <div class="pips">
                                {#each [1, 2, 3, 4, 5] as lvl, idx}
                                  {@const req = p.levels[idx]}
                                  {@const committed = lvl <= baseLvl}
                                  {@const drafted = lvl > baseLvl && lvl <= curLvl}
                                  <button
                                    type="button"
                                    class="pip"
                                    class:committed
                                    class:drafted
                                    title="Lv {lvl} (Req PC Lv {req}) · {fmtPowerEffect(p, idx)} {p.effectLabel}"
                                    onclick={() => setPowerTarget(pc, p, lvl)}
                                  >
                                    <span class="pip-val">{fmtPowerEffect(p, idx)}</span>
                                    <span class="pip-req">L{req}</span>
                                  </button>
                                {/each}
                              </div>

                              <div class="step-btns">
                                <button
                                  type="button"
                                  class="step-btn"
                                  disabled={!dec.ok || upgrading}
                                  title={dec.reason}
                                  onclick={() => stepPower(pc, p, -1)}
                                >
                                  −
                                </button>
                                <button
                                  type="button"
                                  class="step-btn plus"
                                  disabled={!inc.ok || upgrading}
                                  title={inc.reason}
                                  onclick={() => stepPower(pc, p, 1)}
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        {/each}
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </article>
          {/each}
        </div>
      {/if}
    </div>
  </section>
</div>

<!-- Delete Power Creep Confirmation Modal -->
{#if deleteTarget}
  <div class="modal-backdrop" role="presentation" onclick={() => !deleting && (deleteTarget = null)}>
    <div
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Delete Power Creep"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === 'Escape' && !deleting && (deleteTarget = null)}
    >
      <h3>Delete Power Creep "{deleteTarget.name}"?</h3>
      <p>
        {#if expActive}
          Power Experimentation mode is active — this Power Creep will be deleted <b>immediately</b> and all
          <b>{(deleteTarget.level || 0) + 1}</b> Power Levels will be refunded.
        {:else}
          This will start a <b>24-hour</b> deletion countdown (you can cancel anytime before it completes). Once
          deleted, all <b>{(deleteTarget.level || 0) + 1}</b> Power Levels are refunded to your GPL pool.
        {/if}
      </p>
      {#if deleteErr}
        <div class="inline-err" style="margin-bottom: 10px">{deleteErr}</div>
      {/if}
      <div class="modal-actions">
        <button type="button" class="md-btn" disabled={deleting} onclick={() => (deleteTarget = null)}>Cancel</button>
        <button type="button" class="md-btn danger" disabled={deleting} onclick={confirmDelete}>
          {deleting ? 'Deleting…' : expActive ? 'Delete Immediately' : 'Schedule Deletion (24h)'}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Experimentation Confirmation Modal -->
{#if expConfirmOpen}
  <div class="modal-backdrop" role="presentation" onclick={() => !expStarting && (expConfirmOpen = false)}>
    <div
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Activate Power Experimentation"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === 'Escape' && !expStarting && (expConfirmOpen = false)}
    >
      <h3>Activate Power Experimentation Mode?</h3>
      <p>
        This consumes <b>1</b> Power Experimentation credit ({expCredits} remaining) and enables <b>instant</b> Power
        Creep deletion with immediate GPL level refunds for the next <b>24 hours</b>.
      </p>
      {#if expErr}
        <div class="inline-err" style="margin-bottom: 10px">{expErr}</div>
      {/if}
      <div class="modal-actions">
        <button type="button" class="md-btn" disabled={expStarting} onclick={() => (expConfirmOpen = false)}>Cancel</button>
        <button type="button" class="md-btn primary" disabled={expStarting} onclick={activateExperimentation}>
          {expStarting ? 'Activating…' : 'Activate 24h Mode'}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .page-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 48px;
  }
  .power-creeps {
    width: 100%;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }

  /* Jumbotron GPL Ring */
  .jumbo-gpl {
    position: relative;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: #252525;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
  }
  .jumbo-gpl svg {
    position: absolute;
    inset: 0;
    width: 56px;
    height: 56px;
    transform: rotate(-90deg);
  }
  .ring-track {
    fill: none;
    stroke: #3a3a3a;
    stroke-width: 4.5;
  }
  .ring-fill {
    fill: none;
    stroke: #c54444;
    stroke-width: 4.5;
    stroke-linecap: round;
    transition: stroke-dashoffset 0.35s ease;
  }
  .ring-text {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    line-height: 1;
  }
  .ring-num {
    font-size: 18px;
    font-weight: 700;
    color: #ff9a9a;
  }
  .ring-lbl {
    font-size: 9px;
    color: #aaa;
    margin-top: 2px;
    letter-spacing: 0.4px;
  }

  .pc-body {
    max-width: 960px;
    margin: 20px auto 0 auto;
    padding: 0 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .pc-block {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.25);
    padding: 16px 18px;
  }

  /* Summary Strip */
  .summary-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 14px;
  }
  @media (max-width: 780px) {
    .summary-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .sum-cell {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding-right: 10px;
    border-right: 1px solid #303030;
  }
  .sum-cell:last-child {
    border-right: none;
    padding-right: 0;
  }
  .sum-lbl {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: #888;
  }
  .sum-val {
    font-size: 20px;
    font-weight: 600;
    color: #eee;
    font-variant-numeric: tabular-nums;
  }
  .sum-val.crimson {
    color: #ff9a9a;
  }
  .sum-val.teal {
    color: #a7ffeb;
  }
  .sum-val.amber {
    color: #ffd180;
  }
  .sum-val.muted {
    color: #777;
  }
  .sum-sub {
    font-size: 11px;
    color: #888;
  }

  /* Create Drawer */
  .create-card {
    border-left: 3px solid #c54444;
  }
  .create-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
    flex-wrap: wrap;
  }
  .create-head h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 400;
    color: #ffd180;
  }
  .cost-pill {
    font-size: 12px;
    padding: 3px 9px;
    border-radius: 2px;
    background: rgba(77, 182, 172, 0.14);
    color: #a7ffeb;
  }
  .cost-pill.insufficient {
    background: rgba(197, 68, 68, 0.18);
    color: #ff9a9a;
  }
  .create-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .class-preview {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .class-name {
    font-size: 15px;
    font-weight: 500;
    color: #eee;
  }
  .class-desc {
    font-size: 12px;
    color: #999;
    margin-top: 2px;
  }
  .create-inputs {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  /* Operator Silhouette Avatar + Composited User Badge */
  .pc-avatar {
    position: relative;
    width: 66px;
    height: 66px;
    border-radius: 4px;
    background: radial-gradient(circle at 50% 56%, rgba(197, 68, 68, 0.22), #181818 72%);
    border: 1px solid rgba(197, 68, 68, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .pc-avatar.sm {
    width: 52px;
    height: 52px;
  }
  .pc-sil {
    width: 86%;
    height: 86%;
    object-fit: contain;
    /* Tint white operator wings to official crimson #cc3d3e */
    filter: sepia(1) hue-rotate(-50deg) saturate(4.5) brightness(0.82);
  }
  .pc-user-badge {
    position: absolute;
    width: 36%;
    height: 36%;
    top: 58.5%;
    left: 50%;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    box-shadow: 0 0 0 1.5px #1d1d1d;
    pointer-events: none;
  }
  .lv-tag {
    position: absolute;
    bottom: -6px;
    right: -6px;
    background: #c54444;
    color: #fff;
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 2px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
  }

  /* Power Creep Cards */
  .pc-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .pc-card {
    border: 1px solid #2e2e2e;
    transition: border-color 0.15s;
  }
  .pc-card.expanded {
    border-color: rgba(197, 68, 68, 0.55);
  }
  .pc-card.deleting {
    border-color: rgba(229, 115, 115, 0.5);
  }
  .pc-main {
    display: flex;
    align-items: flex-start;
    gap: 16px;
  }
  .pc-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .pc-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .pc-name {
    margin: 0;
    font-size: 17px;
    font-weight: 500;
    color: #fff;
  }
  .class-tag {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: #ff9a9a;
    background: rgba(197, 68, 68, 0.16);
    border: 1px solid rgba(197, 68, 68, 0.32);
    padding: 1px 6px;
    border-radius: 2px;
  }
  .status-pill {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 2px;
    border: none;
    font-family: inherit;
  }
  .status-pill.spawned {
    background: rgba(77, 182, 172, 0.16);
    color: #a7ffeb;
  }
  .status-pill.spawned.clickable {
    cursor: pointer;
  }
  .status-pill.spawned.clickable:hover {
    background: rgba(77, 182, 172, 0.28);
    text-decoration: underline;
  }
  .status-pill.deleting {
    background: rgba(229, 115, 115, 0.2);
    color: #ff8a80;
  }
  .status-pill.cooldown {
    background: rgba(255, 183, 77, 0.16);
    color: #ffd180;
  }
  .status-pill.idle {
    background: #2d2d2d;
    color: #999;
  }
  .ttl-pill {
    font-size: 11px;
    color: #999;
    font-variant-numeric: tabular-nums;
  }

  .pc-stats {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
    font-size: 12px;
    color: #999;
    font-variant-numeric: tabular-nums;
  }
  .pc-stats b {
    color: #ddd;
    font-weight: 500;
  }
  .ops-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .learned-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 2px;
  }
  .power-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px 2px 4px;
    background: #2b2b2b;
    border: 1px solid #3a3a3a;
    border-radius: 3px;
    font-size: 11px;
    color: #ddd;
  }
  .p-ico {
    width: 18px;
    height: 18px;
    display: block;
    flex-shrink: 0;
  }
  .p-chip-name {
    white-space: nowrap;
  }
  .p-chip-lv {
    background: rgba(197, 68, 68, 0.28);
    color: #ff9a9a;
    font-weight: 700;
    font-size: 10px;
    padding: 0 4px;
    border-radius: 2px;
  }
  .no-powers {
    font-size: 12px;
    color: #777;
    font-style: italic;
  }

  .pc-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
    min-width: 104px;
  }

  .rename-form {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .rename-err {
    font-size: 11px;
    color: #ff8a80;
  }

  /* Power Upgrade Tree */
  .upgrade-tree {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid #333;
  }
  .tree-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    background: #1b1b1b;
    border: 1px solid #333;
    padding: 10px 14px;
    margin-bottom: 14px;
  }
  .tree-banner-left {
    display: flex;
    align-items: baseline;
    gap: 14px;
    flex-wrap: wrap;
  }
  .tree-title {
    font-size: 14px;
    font-weight: 500;
    color: #ffd180;
  }
  .tree-meta {
    font-size: 12px;
    color: #aaa;
    font-variant-numeric: tabular-nums;
  }
  .tree-meta b {
    color: #eee;
  }
  .tree-meta .teal {
    color: #a7ffeb;
  }
  .tree-banner-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .tier-group {
    margin-bottom: 14px;
  }
  .tier-group:last-child {
    margin-bottom: 0;
  }
  .tier-head {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #888;
    margin-bottom: 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid #2e2e2e;
  }
  .powers-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  @media (max-width: 780px) {
    .powers-grid {
      grid-template-columns: 1fr;
    }
  }
  .power-row {
    background: #1c1c1c;
    border: 1px solid #2d2d2d;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .power-row.learned {
    background: #252020;
    border-color: rgba(197, 68, 68, 0.36);
  }
  .power-row.pending {
    border-color: rgba(77, 182, 172, 0.6);
  }
  .pr-top {
    display: flex;
    align-items: flex-start;
    gap: 10px;
  }
  .pr-icon-wrap {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: #141414;
    border: 1px solid #333;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .pr-icon {
    width: 26px;
    height: 26px;
    display: block;
  }
  .pr-meta {
    flex: 1;
    min-width: 0;
  }
  .pr-name-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .pr-name {
    font-size: 13px;
    font-weight: 500;
    color: #eee;
  }
  .pr-lv {
    font-size: 11px;
    color: #666;
    font-variant-numeric: tabular-nums;
  }
  .pr-lv.has {
    color: #ff9a9a;
    font-weight: 600;
  }
  .pr-lv.draft {
    color: #a7ffeb;
  }
  .pr-desc {
    font-size: 11px;
    color: #999;
    margin-top: 2px;
    line-height: 1.35;
  }
  .pr-specs {
    font-size: 10px;
    color: #777;
    margin-top: 2px;
  }

  .pr-bottom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .pips {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
  }
  .pip {
    background: #262626;
    border: 1px solid #343434;
    border-radius: 2px;
    padding: 3px 2px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    line-height: 1.15;
    transition: border-color 0.12s, background 0.12s;
  }
  .pip:hover {
    border-color: #666;
  }
  .pip.committed {
    background: rgba(197, 68, 68, 0.25);
    border-color: #c54444;
  }
  .pip.drafted {
    background: rgba(77, 182, 172, 0.22);
    border-color: #4db6ac;
  }
  .pip-val {
    font-size: 10px;
    font-weight: 600;
    color: #ccc;
    font-variant-numeric: tabular-nums;
  }
  .pip.committed .pip-val {
    color: #ffd180;
  }
  .pip.drafted .pip-val {
    color: #a7ffeb;
  }
  .pip-req {
    font-size: 9px;
    color: #6e6e6e;
  }

  .step-btns {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }
  .step-btn {
    width: 24px;
    height: 24px;
    border: 1px solid #444;
    border-radius: 2px;
    background: #2b2b2b;
    color: #ddd;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .step-btn.plus:not(:disabled) {
    border-color: #4db6ac;
    color: #a7ffeb;
  }
  .step-btn:hover:not(:disabled) {
    background: #3a3a3a;
  }
  .step-btn:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }

  /* Official Inputs & Buttons */
  .off-input {
    height: 32px;
    min-width: 210px;
    background: #181818;
    border: 1px solid #444;
    border-radius: 2px;
    padding: 0 10px;
    color: #eee;
    font-size: 13px;
  }
  .off-input.sm {
    height: 28px;
    min-width: 150px;
    font-size: 12px;
  }
  .off-input:focus {
    outline: none;
    border-color: #3f51b5;
  }
  .md-btn {
    padding: 7px 14px;
    border: 1px solid #444;
    border-radius: 2px;
    background: #2f2f2f;
    color: #ddd;
    font-size: 12px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    cursor: pointer;
    white-space: nowrap;
  }
  .md-btn.sm {
    padding: 4px 10px;
    font-size: 11px;
  }
  .md-btn:hover:not(:disabled) {
    background: #3b3b3b;
  }
  .md-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .md-btn.primary {
    background: #3f51b5;
    border-color: #3f51b5;
    color: #fff;
  }
  .md-btn.primary:hover:not(:disabled) {
    background: #4e61cc;
  }
  .md-btn.warn {
    border-color: rgba(255, 183, 77, 0.5);
    color: #ffd180;
    background: rgba(255, 183, 77, 0.1);
  }
  .md-btn.danger-ghost {
    border-color: rgba(197, 68, 68, 0.45);
    color: #ff9a9a;
    background: transparent;
  }
  .md-btn.danger-ghost:hover:not(:disabled) {
    background: rgba(197, 68, 68, 0.16);
  }
  .md-btn.danger {
    background: #b71c1c;
    border-color: #b71c1c;
    color: #fff;
  }
  .md-btn.danger:hover:not(:disabled) {
    background: #d32f2f;
  }
  .link-inline {
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    font: inherit;
    cursor: pointer;
  }
  .link-inline:hover {
    text-decoration: underline;
    color: #6ab0f3;
  }

  .inline-note {
    margin-top: 10px;
    font-size: 12px;
    color: #999;
  }
  .inline-err {
    margin-top: 8px;
    font-size: 12px;
    color: #ff8a80;
  }
  .state-box {
    text-align: center;
    padding: 36px 20px;
    color: #888;
    font-size: 13px;
  }
  .state-box.err {
    color: #ff8a80;
  }
  .empty-title {
    font-size: 16px;
    color: #eee;
    margin-bottom: 6px;
  }
  .empty-sub {
    max-width: 480px;
    margin: 0 auto;
    line-height: 1.5;
  }

  /* Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.68);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 200;
    padding: 20px;
  }
  .modal {
    width: 100%;
    max-width: 440px;
    background: #242424;
    border: 1px solid #3d3d3d;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6);
    padding: 20px 22px;
  }
  .modal h3 {
    margin: 0 0 10px 0;
    font-size: 17px;
    font-weight: 500;
    color: #ffd180;
  }
  .modal p {
    margin: 0 0 16px 0;
    font-size: 13px;
    color: #bbb;
    line-height: 1.55;
  }
  .modal b {
    color: #fff;
  }
  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
</style>
