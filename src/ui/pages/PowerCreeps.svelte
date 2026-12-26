<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { gplLevel, fmtNum, fmtRound } from '../../lib/game/format';
  import { OPERATOR_POWERS, POWER_MAP, powersAreValid, type PowerMeta } from '../../lib/game/powers';
  import {
    pcPresets,
    computePresetPlan,
    isPowerAvailableInSim,
    powersToSteps,
    removePowerFromSteps,
    stepsToPowers,
    summarizeUpgradeSteps,
    type PowerCreepPreset,
  } from '../../lib/game/pcPresets.svelte';
  import { t, type PagesKey } from '../../lib/i18n/index.svelte';
  import { badgeUrl, jumpToRoom } from './helpers';

  const POWER_DESC_KEYS: Record<number, PagesKey> = {
    1: 'pages.power.desc.1',
    2: 'pages.power.desc.2',
    3: 'pages.power.desc.3',
    4: 'pages.power.desc.4',
    5: 'pages.power.desc.5',
    6: 'pages.power.desc.6',
    7: 'pages.power.desc.7',
    8: 'pages.power.desc.8',
    9: 'pages.power.desc.9',
    10: 'pages.power.desc.10',
    11: 'pages.power.desc.11',
    12: 'pages.power.desc.12',
    13: 'pages.power.desc.13',
    14: 'pages.power.desc.14',
    15: 'pages.power.desc.15',
    16: 'pages.power.desc.16',
    17: 'pages.power.desc.17',
    18: 'pages.power.desc.18',
    19: 'pages.power.desc.19',
  };

  function classLabel(cls?: string): string {
    const c = (cls || 'operator').toLowerCase();
    if (c === 'operator') return t('pages.power.classOperator');
    if (c === 'commander') return t('pages.power.classCommander');
    if (c === 'executor') return t('pages.power.classExecutor');
    return cls || '';
  }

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

  type ViewMode = 'list' | 'create-type' | 'tool' | 'presets' | 'preset-editor';

  let mode = $state<ViewMode>('list');
  let creeps = $state<PowerCreep[]>([]);
  let loading = $state(true);
  let refreshing = $state(false);
  let error = $state('');
  let now = $state(Date.now());
  let clockTimer: ReturnType<typeof setInterval> | null = null;
  let badgeFailed = $state(false);

  // Official expand/collapse toggle in app-power-level-tool
  let expanded = $state(true);

  // List inline actions (official inline _confirm bars)
  let confirmDeleteId = $state<string | null>(null);
  let deletingId = $state<string | null>(null);

  let renamingId = $state<string | null>(null);
  let renameValue = $state('');
  let confirmRenameId = $state<string | null>(null);
  let pendingRenameValue = $state('');
  let renamingBusy = $state(false);

  // Create class selection (app-power-creep-types)
  let createName = $state('');
  let hoveredClass = $state<'operator' | 'commander' | 'executor' | null>(null);

  // Create / Upgrade tool (app-power-creep-tool)
  let isNewCreep = $state(false);
  let toolCreep = $state<PowerCreep | null>(null);
  let draftPowers = $state<Record<number, number>>({});
  let undoStack = $state<number[]>([]);
  let confirmSaveOpen = $state(false);
  let confirmResetOpen = $state(false);
  let savingTool = $state(false);
  let toolError = $state('');

  // Hovered power tooltip
  let hoveredPowerKey = $state<string | null>(null);

  // Experimentation modal
  let expConfirmOpen = $state(false);
  let expStarting = $state(false);
  let expErr = $state('');

  // Skill Presets & Unlimited-GPL Simulator state
  let selectedPresetId = $state<string>('');
  let presetReturnMode = $state<'list' | 'tool'>('list');
  let editingPresetId = $state<string | null>(null);
  let simName = $state('');
  let simDesc = $state('');
  let simSteps = $state<number[]>([]);
  let simPreviewLevel = $state<number | null>(null);
  let simConfirmReset = $state(false);
  let confirmDeletePresetId = $state<string | null>(null);

  // List-card inline preset binding & quick-upgrade confirmation
  let bindPickerCreepId = $state<string | null>(null);
  let quickConfirmCreepId = $state<string | null>(null);
  let quickConfirmSteps = $state<number[]>([]);
  let quickConfirmPresetName = $state('');
  let quickUpgradingId = $state<string | null>(null);
  /** Mobile tap-to-inspect selected power (replaces hover tooltip & right-click -1 on touchscreens) */
  let mobileSelectedPower = $state<PowerMeta | null>(null);

  $effect(() => {
    void mode;
    mobileSelectedPower = null;
  });

  let gpl = $derived(gplLevel(session.user?.power || 0));
  let myBadge = $derived(session.user?.username ? badgeUrl(session.user.username) : '');
  let sumLevels = $derived(creeps.reduce((s, c) => s + (Number(c.level) || 0), 0));
  let usedLevels = $derived(creeps.length + sumLevels);
  let freeLevels = $derived(Math.max(0, gpl.level - usedLevels));

  let expEndTime = $derived(Number(session.user?.powerExperimentationTime) || 0);
  let expActive = $derived(expEndTime > now);
  let expCredits = $derived(Number(session.user?.powerExperimentations) || 0);

  // Create name validation
  let createNameTrim = $derived(createName.trim());
  let createNameError = $derived.by(() => {
    if (!createNameTrim) return '';
    if (createNameTrim.length > 50) return t('pages.power.errNameTooLong');
    if (creeps.some((c) => c.name.toLowerCase() === createNameTrim.toLowerCase())) {
      return t('pages.power.errNameExists');
    }
    return '';
  });
  let canSelectCreateClass = $derived(Boolean(createNameTrim) && !createNameError && freeLevels > 0);

  // Tool live calculations
  let baseLevel = $derived(isNewCreep ? 0 : (Number(toolCreep?.level) || 0));
  let draftLevel = $derived.by(() => {
    let sum = 0;
    for (const v of Object.values(draftPowers)) sum += v;
    return sum;
  });
  let draftAdded = $derived(draftLevel - baseLevel);
  let totalGplCost = $derived((isNewCreep ? 1 : 0) + draftAdded);
  let remainingFreeInTool = $derived(Math.max(0, freeLevels - totalGplCost));
  let canSaveTool = $derived(isNewCreep ? freeLevels >= totalGplCost : draftAdded > 0);

  // Active preset & quick-upgrade plan inside Upgrade/Create tool
  let activeToolPreset = $derived(pcPresets.getPreset(selectedPresetId));
  let toolPresetPlan = $derived.by(() =>
    activeToolPreset ? computePresetPlan(draftPowers, activeToolPreset, remainingFreeInTool) : null,
  );
  let toolNextPowerMeta = $derived(
    toolPresetPlan?.nextStepId ? (POWER_MAP.get(toolPresetPlan.nextStepId) ?? null) : null,
  );

  // Unlimited-GPL Simulator derived state
  let simFullPowers = $derived(stepsToPowers(simSteps));
  let simTotalLevel = $derived(simSteps.length);
  let simActiveLevel = $derived(
    simPreviewLevel === null ? simTotalLevel : Math.max(0, Math.min(simPreviewLevel, simTotalLevel)),
  );
  let simIsPreviewing = $derived(simPreviewLevel !== null && simPreviewLevel < simTotalLevel);
  let simShownPowers = $derived(
    simIsPreviewing ? stepsToPowers(simSteps.slice(0, simActiveLevel)) : simFullPowers,
  );
  let simStepEntries = $derived.by(() => {
    const counts: Record<number, number> = {};
    return simSteps.map((id, idx) => {
      const lvl = (counts[id] || 0) + 1;
      counts[id] = lvl;
      return { stepIndex: idx + 1, powerId: id, level: lvl, meta: POWER_MAP.get(id)! };
    });
  });
  let creepIdSet = $derived(new Set(creeps.map((c) => c._id)));

  function isSpawned(pc: PowerCreep): boolean {
    return Boolean(pc.room) || Boolean(pc.shard);
  }

  function creepLevel(pc: PowerCreep): number {
    if (typeof pc.level === 'number' && !Number.isNaN(pc.level)) return pc.level;
    if (!pc.powers) return 0;
    return Object.values(pc.powers).reduce((s, p) => s + (Number(p?.level) || 0), 0);
  }

  function requestDelete(pc: PowerCreep) {
    if (isSpawned(pc)) {
      ui.showToast(t('pages.power.toastCannotDeleteSpawned'), 'error');
      return;
    }
    confirmRenameId = null;
    quickConfirmCreepId = null;
    bindPickerCreepId = null;
    confirmDeleteId = confirmDeleteId === pc._id ? null : pc._id;
  }

  function fmtCountdown(targetMs: number): string {
    const diff = Math.max(0, targetMs - now);
    const totalSec = Math.floor(diff / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return t('pages.power.timeHms', { h, m, s });
    if (m > 0) return t('pages.power.timeMs', { m, s });
    return t('pages.power.timeS', { s });
  }

  function powerConstShort(p: PowerMeta): string {
    return p.constName.replace(/^PWR_/, '');
  }

  function learnedPowers(pc: PowerCreep): { meta: PowerMeta; level: number }[] {
    if (!pc.powers) return [];
    const out: { meta: PowerMeta; level: number }[] = [];
    for (const p of OPERATOR_POWERS) {
      const lvl = Number(pc.powers[String(p.id)]?.level) || 0;
      if (lvl > 0) out.push({ meta: p, level: lvl });
    }
    return out;
  }

  function formatEffectValue(p: PowerMeta, v: number): string {
    if (p.id === 2 || p.id === 3 || p.id === 8 || p.id === 10) {
      return `${Math.round(v * 100)}%`;
    }
    if (p.id === 6) return `${Math.round(v * 100)}%`;
    if (v >= 1000) return fmtRound(v);
    return String(v);
  }

  function powerValuesList(p: PowerMeta): string[] | null {
    if (p.effect) return p.effect.map((v) => formatEffectValue(p, v));
    if (Array.isArray(p.duration)) return p.duration.map((d) => `${d}`);
    if (Array.isArray(p.ops)) return p.ops.map((o) => `${o}`);
    return null;
  }

  function powerDescriptionParts(p: PowerMeta): { before: string; after: string; vals: string[] | null } {
    const vals = powerValuesList(p);
    const key = POWER_DESC_KEYS[p.id];
    if (key) {
      const [before, after = ''] = t(key).split('{vals}');
      return { before, after, vals };
    }
    return { before: p.desc, after: '', vals: null };
  }

  function nextRequiredLevel(p: PowerMeta, curLvl: number): number {
    if (curLvl >= 5) return p.levels[4];
    return p.levels[curLvl];
  }

  function isPowerAvailableInTool(p: PowerMeta): boolean {
    const cur = draftPowers[p.id] || 0;
    if (cur >= 5) return false;
    if (draftLevel >= 25) return false;
    if (remainingFreeInTool <= 0) return false;
    const req = p.levels[cur];
    if (draftLevel < req) return false;
    const next = { ...draftPowers, [p.id]: cur + 1 };
    return powersAreValid(next);
  }

  function clickPowerInTool(p: PowerMeta) {
    if (!isPowerAvailableInTool(p) || savingTool) return;
    draftPowers = { ...draftPowers, [p.id]: (draftPowers[p.id] || 0) + 1 };
    undoStack = [...undoStack, p.id];
    toolError = '';
  }

  function undoLastStep() {
    if (undoStack.length === 0 || savingTool) return;
    const lastId = undoStack[undoStack.length - 1];
    const nextStack = undoStack.slice(0, -1);
    const cur = draftPowers[lastId] || 0;
    if (cur > 0) {
      draftPowers = { ...draftPowers, [lastId]: cur - 1 };
    }
    undoStack = nextStack;
    toolError = '';
  }

  function resetToolDraft() {
    confirmResetOpen = false;
    undoStack = [];
    toolError = '';
    const map: Record<number, number> = {};
    for (const p of OPERATOR_POWERS) {
      map[p.id] = isNewCreep ? 0 : (Number(toolCreep?.powers?.[String(p.id)]?.level) || 0);
    }
    draftPowers = map;
  }

  function creepPowersMap(pc: PowerCreep): Record<number, number> {
    const map: Record<number, number> = {};
    for (const p of OPERATOR_POWERS) {
      const lvl = Number(pc.powers?.[String(p.id)]?.level) || 0;
      if (lvl > 0) map[p.id] = lvl;
    }
    return map;
  }

  function presetLearnedPowers(preset: PowerCreepPreset): { meta: PowerMeta; level: number }[] {
    const out: { meta: PowerMeta; level: number }[] = [];
    for (const p of OPERATOR_POWERS) {
      const lvl = preset.powers[p.id] || 0;
      if (lvl > 0) out.push({ meta: p, level: lvl });
    }
    return out;
  }

  function selectToolPreset(presetId: string) {
    selectedPresetId = presetId;
    if (!isNewCreep && toolCreep) {
      pcPresets.bindCreep(toolCreep._id, presetId || null);
    }
  }

  function applyPresetStepsInTool(count: number) {
    if (!toolPresetPlan || savingTool || count <= 0) return;
    const toApply = toolPresetPlan.availableSteps.slice(0, count);
    if (toApply.length === 0) return;
    const next = { ...draftPowers };
    for (const id of toApply) {
      next[id] = (next[id] || 0) + 1;
    }
    draftPowers = next;
    undoStack = [...undoStack, ...toApply];
    toolError = '';
  }

  function saveCurrentToolAsPreset() {
    if (!toolCreep) return;
    const steps = powersToSteps(draftPowers, undoStack);
    if (steps.length === 0) {
      ui.showToast(t('pages.power.presetToastNeedLevels'), 'error');
      return;
    }
    const name = `${toolCreep.name} (Lv.${steps.length})`;
    const created = pcPresets.createPreset({ name, steps });
    selectedPresetId = created.id;
    if (!isNewCreep) pcPresets.bindCreep(toolCreep._id, created.id);
    ui.showToast(t('pages.power.presetToastSavedFromCreep', { name: created.name }));
  }

  function openPresetsHub(from: 'list' | 'tool' = 'list') {
    presetReturnMode = from;
    confirmDeletePresetId = null;
    mode = 'presets';
  }

  function openPresetEditor(preset: PowerCreepPreset | null, from: 'list' | 'tool' = presetReturnMode) {
    presetReturnMode = from;
    simConfirmReset = false;
    simPreviewLevel = null;
    if (preset) {
      editingPresetId = preset.id;
      simName = preset.name;
      simDesc = preset.description || '';
      simSteps = [...preset.steps];
    } else {
      editingPresetId = null;
      simName = `Preset #${pcPresets.presets.length + 1}`;
      simDesc = '';
      simSteps = [];
    }
    mode = 'preset-editor';
  }

  function clickPowerInSim(p: PowerMeta) {
    if (simIsPreviewing) return;
    if (!isPowerAvailableInSim(simFullPowers, p.id)) return;
    simSteps = [...simSteps, p.id];
  }

  function rightClickPowerInSim(p: PowerMeta) {
    if (simIsPreviewing) return;
    if ((simFullPowers[p.id] || 0) <= 0) return;
    const next = removePowerFromSteps(simSteps, p.id);
    if (next === null) {
      ui.showToast(t('pages.power.presetToastCannotRemove', { power: powerConstShort(p) }), 'error');
      return;
    }
    simSteps = next;
  }

  function undoSimStep() {
    if (simSteps.length === 0) return;
    simPreviewLevel = null;
    simSteps = simSteps.slice(0, -1);
  }

  function resetSimDraft() {
    simConfirmReset = false;
    simPreviewLevel = null;
    simSteps = [];
  }

  function importCreepIntoSim(creepId: string) {
    const pc = creeps.find((c) => c._id === creepId);
    if (!pc) return;
    const steps = powersToSteps(creepPowersMap(pc));
    simSteps = steps;
    simPreviewLevel = null;
    if (!editingPresetId && (!simName.trim() || simName.startsWith('Preset #'))) {
      simName = `${pc.name} Build`;
    }
    ui.showToast(t('pages.power.presetToastImported', { name: pc.name, lvl: steps.length }));
  }

  function saveSimPreset(applyToTool = false) {
    const trimmed = simName.trim();
    if (!trimmed) {
      ui.showToast(t('pages.power.presetToastNeedName'), 'error');
      return;
    }
    if (simSteps.length === 0) {
      ui.showToast(t('pages.power.presetToastNeedLevels'), 'error');
      return;
    }
    let saved: PowerCreepPreset | null = null;
    if (editingPresetId) {
      saved = pcPresets.updatePreset(editingPresetId, {
        name: trimmed,
        description: simDesc,
        steps: [...simSteps],
      });
    }
    if (!saved) {
      saved = pcPresets.createPreset({
        name: trimmed,
        description: simDesc,
        steps: [...simSteps],
      });
    }
    ui.showToast(t('pages.power.presetToastSaved', { name: saved.name, lvl: saved.steps.length }));
    if (applyToTool && presetReturnMode === 'tool' && toolCreep) {
      selectedPresetId = saved.id;
      if (!isNewCreep) pcPresets.bindCreep(toolCreep._id, saved.id);
      mode = 'tool';
    } else {
      mode = 'presets';
    }
  }

  function duplicatePresetItem(preset: PowerCreepPreset) {
    const copy = pcPresets.duplicatePreset(preset.id, t('pages.power.presetCopySuffix'));
    if (copy) ui.showToast(t('pages.power.presetToastDuplicated', { name: copy.name }));
  }

  function executeDeletePreset(preset: PowerCreepPreset) {
    pcPresets.deletePreset(preset.id);
    if (selectedPresetId === preset.id) selectedPresetId = '';
    confirmDeletePresetId = null;
    ui.showToast(t('pages.power.presetToastDeleted', { name: preset.name }));
  }

  function bindPresetFromList(pc: PowerCreep, presetId: string) {
    bindPickerCreepId = null;
    quickConfirmCreepId = null;
    if (!presetId) {
      pcPresets.bindCreep(pc._id, null);
      ui.showToast(t('pages.power.presetToastUnbound', { creep: pc.name }));
      return;
    }
    const preset = pcPresets.getPreset(presetId);
    if (!preset) return;
    pcPresets.bindCreep(pc._id, preset.id);
    ui.showToast(t('pages.power.presetToastBound', { creep: pc.name, preset: preset.name }));
  }

  function requestQuickUpgrade(pc: PowerCreep, preset: PowerCreepPreset, steps: number[]) {
    if (steps.length === 0) return;
    confirmDeleteId = null;
    confirmRenameId = null;
    bindPickerCreepId = null;
    quickConfirmCreepId = pc._id;
    quickConfirmSteps = [...steps];
    quickConfirmPresetName = preset.name;
  }

  async function executeQuickUpgrade(pc: PowerCreep) {
    if (!session.api || quickUpgradingId || quickConfirmSteps.length === 0) return;
    quickUpgradingId = pc._id;
    try {
      const next = creepPowersMap(pc);
      for (const id of quickConfirmSteps) {
        next[id] = (next[id] || 0) + 1;
      }
      const newLvl = Object.values(next).reduce((s, v) => s + v, 0);
      await session.api.powerCreepsUpgrade(pc._id, next);
      quickConfirmCreepId = null;
      quickConfirmSteps = [];
      ui.showToast(t('pages.power.toastUpgraded', { name: pc.name, lvl: newLvl }));
      await loadAll(true);
    } catch (e: any) {
      ui.showToast(e?.message || t('pages.power.errOpFailed'), 'error');
    } finally {
      quickUpgradingId = null;
    }
  }

  function openCreateFlow() {
    createName = '';
    hoveredClass = null;
    mode = 'create-type';
  }

  function selectOperatorForCreate() {
    if (!canSelectCreateClass) return;
    isNewCreep = true;
    toolCreep = {
      _id: '__new__',
      name: createNameTrim,
      className: 'operator',
      level: 0,
      powers: {},
    };
    const map: Record<number, number> = {};
    for (const p of OPERATOR_POWERS) map[p.id] = 0;
    draftPowers = map;
    undoStack = [];
    selectedPresetId = '';
    confirmSaveOpen = false;
    confirmResetOpen = false;
    toolError = '';
    mode = 'tool';
  }

  function openUpgradeTool(pc: PowerCreep) {
    isNewCreep = false;
    toolCreep = pc;
    const map: Record<number, number> = {};
    for (const p of OPERATOR_POWERS) {
      map[p.id] = Number(pc.powers?.[String(p.id)]?.level) || 0;
    }
    draftPowers = map;
    undoStack = [];
    selectedPresetId = pcPresets.getBoundPresetId(pc._id);
    confirmSaveOpen = false;
    confirmResetOpen = false;
    toolError = '';
    mode = 'tool';
  }

  function backToList() {
    confirmSaveOpen = false;
    confirmResetOpen = false;
    toolError = '';
    mode = 'list';
  }

  async function commitToolSave() {
    if (!session.api || !toolCreep || savingTool || !canSaveTool) return;
    savingTool = true;
    toolError = '';
    try {
      const payload: Record<number, number> = {};
      for (const [k, v] of Object.entries(draftPowers)) {
        if (v > 0) payload[Number(k)] = v;
      }

      if (isNewCreep) {
        const name = toolCreep.name;
        await session.api.powerCreepsCreate(name, 'operator');
        const needLookup = Object.keys(payload).length > 0 || Boolean(selectedPresetId);
        if (needLookup) {
          const listRes = await session.api.powerCreepsList();
          const created = (listRes?.list || []).find((c: any) => c.name === name);
          if (created?._id) {
            if (Object.keys(payload).length > 0) {
              await session.api.powerCreepsUpgrade(created._id, payload);
            }
            if (selectedPresetId) {
              pcPresets.bindCreep(created._id, selectedPresetId);
            }
          }
        }
        ui.showToast(t('pages.power.toastCreated', { name, lvl: draftLevel }));
      } else {
        await session.api.powerCreepsUpgrade(toolCreep._id, payload);
        ui.showToast(t('pages.power.toastUpgraded', { name: toolCreep.name, lvl: draftLevel }));
      }

      confirmSaveOpen = false;
      mode = 'list';
      await loadAll();
    } catch (e: any) {
      toolError = e?.message || t('pages.power.errOpFailed');
      confirmSaveOpen = false;
    } finally {
      savingTool = false;
    }
  }

  async function loadAll(spin = false) {
    if (!session.api) return;
    if (spin) refreshing = true;
    else loading = true;
    error = '';
    try {
      const [listRes, meRes] = await Promise.all([
        session.api.powerCreepsList(),
        session.api.me().catch(() => null),
      ]);
      if (meRes) session.applyMe(meRes);
      const list: PowerCreep[] = Array.isArray(listRes?.list) ? listRes.list : [];
      list.sort((a, b) => (b.level || 0) - (a.level || 0) || a.name.localeCompare(b.name));
      creeps = list;
    } catch (e: any) {
      error = e?.message || t('pages.power.errUnavailable');
    } finally {
      loading = false;
      refreshing = false;
    }
  }

  function startInlineRename(pc: PowerCreep) {
    renamingId = pc._id;
    renameValue = pc.name;
    confirmRenameId = null;
    confirmDeleteId = null;
    quickConfirmCreepId = null;
    bindPickerCreepId = null;
  }

  function requestConfirmRename(pc: PowerCreep, e?: Event) {
    e?.preventDefault();
    const trimmed = renameValue.trim();
    renamingId = null;
    if (!trimmed || trimmed === pc.name) return;
    if (creeps.some((c) => c._id !== pc._id && c.name.toLowerCase() === trimmed.toLowerCase())) {
      ui.showToast(t('pages.power.toastNameExists'), 'error');
      return;
    }
    pendingRenameValue = trimmed;
    confirmRenameId = pc._id;
  }

  async function executeRename(pc: PowerCreep) {
    if (!session.api || renamingBusy) return;
    renamingBusy = true;
    try {
      await session.api.powerCreepsRename(pc._id, pendingRenameValue);
      confirmRenameId = null;
      ui.showToast(t('pages.power.toastRenamed', { name: pendingRenameValue }));
      await loadAll(true);
    } catch (e: any) {
      ui.showToast(e?.message || t('pages.power.errRename'), 'error');
    } finally {
      renamingBusy = false;
    }
  }

  async function executeDelete(pc: PowerCreep) {
    if (!session.api || deletingId) return;
    deletingId = pc._id;
    try {
      await session.api.powerCreepsDelete(pc._id);
      confirmDeleteId = null;
      ui.showToast(
        expActive
          ? t('pages.power.toastDeleted', { name: pc.name })
          : t('pages.power.toastDeleteScheduled', { name: pc.name }),
      );
      await loadAll(true);
    } catch (e: any) {
      ui.showToast(e?.message || t('pages.power.errDelete'), 'error');
    } finally {
      deletingId = null;
    }
  }

  async function cancelDelete(pc: PowerCreep) {
    if (!session.api) return;
    try {
      await session.api.powerCreepsCancelDelete(pc._id);
      ui.showToast(t('pages.power.toastDeleteCancelled', { name: pc.name }));
      await loadAll(true);
    } catch (e: any) {
      ui.showToast(e?.message || t('pages.power.errCancelDelete'), 'error');
    }
  }

  async function activateExperimentation() {
    if (!session.api || expStarting) return;
    expStarting = true;
    expErr = '';
    try {
      await session.api.powerCreepsExperimentation();
      expConfirmOpen = false;
      ui.showToast(t('pages.power.toastExpActivated'));
      await loadAll(true);
    } catch (e: any) {
      expErr = e?.message || t('pages.power.errExpFailed');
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

<!-- Official Operator / Commander / Executor vector silhouettes from app2/main.js -->
{#snippet operatorSvg(lvl: number | null, showBadge = false)}
  <span class="cls-svg operator">
    {#if showBadge && myBadge && !badgeFailed}
      <img class="cls-badge" src={myBadge} alt="" onerror={() => (badgeFailed = true)} />
    {/if}
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28.32 29.97" aria-hidden="true">
      <g>
        <polygon points="7.7 0 7.7 1.98 10.48 7.76 13.08 7.76 13.08 8.21 15.24 8.21 15.24 7.76 17.83 7.76 20.62 1.98 20.62 0 7.7 0" />
        <polygon points="8.04 25.05 10.84 27.24 11.52 29.72 7.59 27.45 8.04 25.05" />
        <polygon points="20.27 25.05 17.48 27.24 16.8 29.72 20.73 27.45 20.27 25.05" />
        <polygon points="15.77 27.27 14.68 27.27 13.64 27.27 12.55 27.27 13.22 29.97 14.16 29.37 15.1 29.97 15.77 27.27" />
        <path d="M28.32,14.28,21.24,2H20.6L19.74,3.8h.9l6.48,9.84-4.66,5.08-.93,2.35a8,8,0,0,1-14.9-.36h0l-.75-2L1.19,13.64,7.68,3.8h.9L7.72,2H7.08L0,14.28l7.32,8.64A8.42,8.42,0,0,0,21,22.85Z" />
        <polygon points="6.4 26.06 0 17.74 0 15.79 6.86 23.66 6.4 26.06" />
        <polygon points="21.92 26.06 28.32 17.74 28.32 15.79 21.46 23.66 21.92 26.06" />
        <circle cx="14.14" cy="17.949" r="8.017" class="core-ring" />
        {#if lvl !== null}
          <text x="14.14" y="18.35" dominant-baseline="middle" text-anchor="middle" class="lvl-txt">{lvl}</text>
        {/if}
      </g>
    </svg>
  </span>
{/snippet}

{#snippet commanderSvg(showBadge = false)}
  <span class="cls-svg commander">
    {#if showBadge && myBadge && !badgeFailed}
      <img class="cls-badge" src={myBadge} alt="" onerror={() => (badgeFailed = true)} />
    {/if}
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34.53 33.3" aria-hidden="true">
      <g>
        <polygon points="17.27 0.18 18.64 5.12 24.01 5.08 19.3 7.66 21.43 13.01 17.27 8.77 13.09 13.01 15.23 7.66 10.52 5.08 15.89 5.12 17.27 0.18" />
        <path d="M4.93,16H0s4.11-1.23,4.11-2.47c0-3.39,3.7-4.93,3.7-4.93a10,10,0,0,0-2.47,4.11C5.19,13.49,4.93,16,4.93,16Z" />
        <path d="M15.21,30.42c-1.26-1.34-6.58-3.29-6.58-3.29l-2.06.41V24.66S4.39,19.6,3.7,18.91,0,17.68,0,17.68H4.93s1,5.54,3.29,7.81a14.68,14.68,0,0,0,8.22,3.7V33.3A11.81,11.81,0,0,0,15.21,30.42Z" />
        <path d="M29.6,16h4.93s-4.11-1.23-4.11-2.47c0-3.39-3.7-4.93-3.7-4.93a10,10,0,0,1,2.47,4.11C29.34,13.49,29.6,16,29.6,16Z" />
        <path d="M19.32,30.42c1.26-1.34,6.58-3.29,6.58-3.29l2.06.41V24.66s2.19-5.07,2.88-5.75,3.7-1.23,3.7-1.23H29.6s-1,5.54-3.29,7.81a14.68,14.68,0,0,1-8.22,3.7V33.3A11.81,11.81,0,0,1,19.32,30.42Z" />
        <path d="M28.91,17.37h-.82a10.64,10.64,0,0,1-2.43,6.19c-.3.37-1.81.22-1.81.22s0,1.49-.38,1.78A10.63,10.63,0,0,1,18,27.42v.82A11.51,11.51,0,0,0,28.91,17.37Z" />
        <path d="M25.47,9.81a10.64,10.64,0,0,1,2.62,6.41h.82a11.47,11.47,0,0,0-3.36-7.53l-.25-.24L23.84,9.87C24.27,10.22,25.1,9.39,25.47,9.81Z" />
        <path d="M10.76,23.77s-1.5.15-1.81-.22a10.64,10.64,0,0,1-2.43-6.19H5.7A11.51,11.51,0,0,0,16.58,28.24v-.82a10.63,10.63,0,0,1-5.44-1.86C10.72,25.27,10.76,23.77,10.76,23.77Z" />
        <path d="M9.15,9.81c.37-.42,1.2.42,1.63.06L9.31,8.45l-.25.24A11.47,11.47,0,0,0,5.7,16.22h.82A10.64,10.64,0,0,1,9.15,9.81Z" />
        <path d="M20.14,8.71s3.75-1.09,5.34-.9a23.28,23.28,0,0,1,7,2.47s-2.77-3.55-4.11-4.11c-.76-.31-2.88.41-3.7.41C22.61,6.58,20.14,8.71,20.14,8.71Z" />
        <path d="M14,8.71s-3.75-1.09-5.34-.9a23.28,23.28,0,0,0-7,2.47S4.41,6.72,5.75,6.17c.76-.31,2.88.41,3.7.41C11.51,6.58,14,8.71,14,8.71Z" />
        <circle cx="17.24" cy="16.649" r="8.017" class="core-ring" />
      </g>
    </svg>
  </span>
{/snippet}

{#snippet executorSvg(showBadge = false)}
  <span class="cls-svg executor">
    {#if showBadge && myBadge && !badgeFailed}
      <img class="cls-badge" src={myBadge} alt="" onerror={() => (badgeFailed = true)} />
    {/if}
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20.25 27.57" aria-hidden="true">
      <g>
        <path d="M12.1,17.88s3.48.74,4.11-2.61C17.11,10.54,11.94,0,11.94,0s4.31,9.45,3.48,14.26A5,5,0,0,1,12.1,17.88Z" />
        <path d="M8.15,17.88S4.67,18.63,4,15.27C3.14,10.54,8.31,0,8.31,0S4,9.45,4.84,14.26A5,5,0,0,0,8.15,17.88Z" />
        <path d="M7.35,24.8c0-1.28,1.5-6,2.77-6s2.77,4.73,2.77,6a3.18,3.18,0,0,1-2.77,2.77A3.18,3.18,0,0,1,7.35,24.8Z" />
        <path d="M16.37,17c-1.56,2.55-5.17,1.36-5.17,1.36A11.79,11.79,0,0,1,13,20.64,33.39,33.39,0,0,1,14,24.8s1.43-2.16,2.28-3.66C16.46,20.76,17,18.31,16.37,17Z" />
        <path d="M3.88,17c1.56,2.55,5.17,1.36,5.17,1.36A11.79,11.79,0,0,0,7.2,20.64a33.39,33.39,0,0,0-.92,4.16S4.85,22.64,4,21.14C3.79,20.76,3.21,18.31,3.88,17Z" />
        <polygon points="18.05 15.67 20.25 13.76 18.05 12.37 18.05 15.67" />
        <path d="M18.08,12.42c-.29-2.72-3-6.62-3-6.62s2,4.82,2,8A5.83,5.83,0,0,1,16.37,17a6,6,0,0,1-.12,4.17,10.73,10.73,0,0,0,.5-1,24.15,24.15,0,0,0,1.39-5.08A17.29,17.29,0,0,0,18.08,12.42Z" />
        <polygon points="2.2 15.67 0 13.76 2.2 12.37 2.2 15.67" />
        <path d="M2.17,12.42c.29-2.72,3-6.62,3-6.62s-2,4.82-2,8A5.83,5.83,0,0,0,3.88,17,6,6,0,0,0,4,21.14a10.73,10.73,0,0,1-.5-1,24.15,24.15,0,0,1-1.39-5.08A17.29,17.29,0,0,1,2.17,12.42Z" />
        <circle cx="10.14" cy="12.536" r="4.734" class="core-ring" />
      </g>
    </svg>
  </span>
{/snippet}

<!-- Official app-power circular tile with 5-segment crimson ring, preset target arcs & app-power-info hover card -->
{#snippet powerTileInner(
  p: PowerMeta,
  lvl: number,
  readonly: boolean,
  available: boolean,
  compact: boolean,
  showTip: boolean,
  targetLvl = 0,
  isNextStep = false,
  creepTotalLvl = 0,
)}
  {@const reqLvl = nextRequiredLevel(p, lvl)}
  {@const desc = powerDescriptionParts(p)}
  {@const lockedByLevel = creepTotalLvl < reqLvl}
  <div class="pwr-icon-box" class:next-glow={isNextStep && !compact}>
    {#if isNextStep && !compact}
      <span class="pwr-next-tag">{t('pages.power.presetNextBadge')}</span>
    {/if}
    {#if !readonly && !available && lvl < 5}
      <img class="pwr-lock" src="/powers/lock.svg" alt={t('pages.power.locked')} />
    {/if}
    <img class="pwr-img" src={p.icon} alt={powerConstShort(p)} />
    <!-- Exact official 5-segment crimson progress arc SVG + translucent cyan preset target arcs -->
    <svg class="pwr-ring" xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 51 51" aria-hidden="true">
      <path class:lit={lvl >= 1} class:preset-target={lvl < 1 && targetLvl >= 1} d="M27.28.5a24,24,0,0,1,19,13.83" />
      <path class:lit={lvl >= 2} class:preset-target={lvl < 2 && targetLvl >= 2} d="M48,19.57A24,24,0,0,1,40.79,42" />
      <path class:lit={lvl >= 3} class:preset-target={lvl < 3 && targetLvl >= 3} d="M36.34,45.22a24,24,0,0,1-23.67,0" />
      <path class:lit={lvl >= 4} class:preset-target={lvl < 4 && targetLvl >= 4} d="M8.27,42A24,24,0,0,1,.94,19.75" />
      <path class:lit={lvl >= 5} class:preset-target={lvl < 5 && targetLvl >= 5} d="M2.68,14.33A24,24,0,0,1,21.72.5" />
    </svg>

    {#if !readonly && lvl < 5}
      {#if available}
        <div class="pwr-plus" aria-hidden="true">+</div>
      {:else if lockedByLevel}
        <div class="pwr-req">
          <div class="req-num">{reqLvl}</div>
          <div class="req-lbl">{t('pages.power.requiredLevel')}</div>
        </div>
      {/if}
    {/if}
  </div>

  <div class="pwr-glow" aria-hidden="true"></div>

  {#if !compact}
    <div class="pwr-name">{powerConstShort(p)}</div>
    <div class="pwr-lvl">
      {#if targetLvl > 0}
        {#if lvl === 0}
          <span class="lvl-target">{t('pages.power.presetTargetShort', { lvl: targetLvl })}</span>
        {:else if lvl < targetLvl}
          {t('pages.power.lvlLower', { lvl })} <span class="lvl-arrow">→ {targetLvl}</span>
        {:else if lvl === targetLvl}
          {t('pages.power.lvlLower', { lvl })} <span class="lvl-done">✓</span>
        {:else}
          {t('pages.power.lvlLower', { lvl })} <span class="lvl-over">({t('pages.power.presetDivergentShort', { lvl: targetLvl })})</span>
        {/if}
      {:else if lvl > 0}
        {t('pages.power.lvlLower', { lvl })}
      {/if}
    </div>
  {/if}

  <!-- Exact official app-power-info hover popover -->
  {#if showTip}
    <div class="power-info-pop">
      <div class="pi-head">
        <span class="pi-name">{powerConstShort(p)}</span>
        <span class="pi-lvl">{t('pages.power.lvlLower', { lvl })}</span>
        {#if targetLvl > 0}
          <span class="pi-target">{t('pages.power.presetTargetShort', { lvl: targetLvl })}</span>
        {/if}
        {#if !readonly && !available && lvl < 5}
          <img class="pi-lock" src="/powers/lock.svg" alt="" />
        {/if}
      </div>
      <div class="pi-desc">
        {desc.before}{#if desc.vals}{#each desc.vals as v, idx}<b class:cur={lvl === idx + 1}>{v}</b>{#if idx < desc.vals.length - 1}<span class="sl">/</span>{/if}{/each}{/if}{desc.after}
      </div>
      <div class="pi-specs">
        {#if p.ops !== undefined}<span>{t('pages.power.specOps')} <em>{Array.isArray(p.ops) ? p.ops.join('/') : p.ops}</em></span>{/if}
        {#if p.energy !== undefined}<span>{t('pages.power.specEnergy')} <em>{p.energy}</em></span>{/if}
        {#if p.cooldown > 0}<span>{t('pages.power.specCooldown')} <em>{p.cooldown}</em></span>{/if}
        {#if p.range !== undefined}<span>{t('pages.power.specRange')} <em>{p.range}</em></span>{/if}
        {#if p.duration !== undefined && !Array.isArray(p.duration)}<span>{t('pages.power.specDuration')} <em>{p.duration}</em></span>{/if}
      </div>
      {#if !readonly && lvl < 5}
        <div class="pi-req">
          {t('pages.power.requiredCreepLevel')}
          {#each p.levels as r, idx}
            <b class:next={lvl === idx}>{r}</b>{#if idx < 4}<span class="sl">/</span>{/if}
          {/each}
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet powerTile(
  p: PowerMeta,
  lvl: number,
  readonly: boolean,
  available: boolean,
  keyId: string,
  compact: boolean,
  targetLvl = 0,
  isNextStep = false,
  onSelect: ((p: PowerMeta) => void) | null = null,
  onDecrement: ((p: PowerMeta) => void) | null = null,
  creepTotalLvl = 0,
)}
  {@const showTip = !ui.isMobile && hoveredPowerKey === keyId}
  {#if readonly}
    <div
      class="app-power readonly"
      class:selected={lvl > 0}
      class:has-target={targetLvl > 0}
      class:maxed={lvl >= 5}
      class:compact
      role="presentation"
      onmouseenter={() => !ui.isMobile && (hoveredPowerKey = keyId)}
      onmouseleave={() => hoveredPowerKey === keyId && (hoveredPowerKey = null)}
      onclick={() => ui.isMobile && (mobileSelectedPower = p)}
    >
      {@render powerTileInner(p, lvl, true, false, compact, showTip, targetLvl, isNextStep, creepTotalLvl)}
    </div>
  {:else}
    <button
      type="button"
      class="app-power interactive"
      class:selected={lvl > 0}
      class:has-target={targetLvl > 0}
      class:available={available}
      class:maxed={lvl >= 5}
      class:compact
      class:mobile-picked={ui.isMobile && mobileSelectedPower?.id === p.id}
      onmouseenter={() => !ui.isMobile && (hoveredPowerKey = keyId)}
      onmouseleave={() => hoveredPowerKey === keyId && (hoveredPowerKey = null)}
      onclick={() => {
        if (ui.isMobile) {
          mobileSelectedPower = p;
          return;
        }
        if (onSelect) onSelect(p);
        else clickPowerInTool(p);
      }}
      oncontextmenu={(e) => {
        if (onDecrement) {
          e.preventDefault();
          onDecrement(p);
        }
      }}
    >
      {@render powerTileInner(p, lvl, false, available, compact, showTip, targetLvl, isNextStep, creepTotalLvl)}
    </button>
  {/if}
{/snippet}

<div class="power-base">
  <div class="power-shell">
    {#if error}
      <div class="power-header">
        <button type="button" class="back-link" onclick={() => (ui.page = 'overview')}>{t('pages.backToOverview')}</button>
        <h2>{t('pages.power.title')}</h2>
      </div>
      <div class="err-box">{error}</div>
    {:else if loading && creeps.length === 0}
      <div class="power-header">
        <button type="button" class="back-link" onclick={() => (ui.page = 'overview')}>{t('pages.backToOverview')}</button>
        <h2>{t('pages.power.title')}</h2>
      </div>
      <div class="loading-msg">{t('pages.power.loading')}</div>
    {:else if mode === 'create-type'}
      <!-- Official app-power-creep-types (Create creep -> Name + 3 class cards) -->
      <section class="create-type-section">
        <header class="power-header">
          <button type="button" class="back-link" onclick={backToList}>{t('pages.power.backToList')}</button>
          <h2 class="upper">{t('pages.power.createCreep')}</h2>
        </header>

        <div class="create-form-box">
          <div class="name-field-wrap">
            <input
              type="text"
              class="creep-name-input"
              maxlength="50"
              placeholder={t('pages.power.namePlaceholder')}
              bind:value={createName}
            />
            {#if createNameError}
              <div class="field-err">{createNameError}</div>
            {:else if freeLevels <= 0}
              <div class="field-err">{t('pages.power.errNeedGpl')}</div>
            {/if}
          </div>

          <fieldset class="class-fieldset" class:dimmed={!canSelectCreateClass}>
            <legend>{t('pages.power.selectClass')}</legend>

            <div class="class-cards">
              <button
                type="button"
                class="btn-creep btn-operator"
                disabled={!canSelectCreateClass}
                onmouseenter={() => (hoveredClass = 'operator')}
                onmouseleave={() => hoveredClass === 'operator' && (hoveredClass = null)}
                onclick={selectOperatorForCreate}
              >
                {@render operatorSvg(null, true)}
                <span>{t('pages.power.classOperator')}</span>
              </button>

              <button
                type="button"
                class="btn-creep btn-commander"
                disabled
                onmouseenter={() => (hoveredClass = 'commander')}
                onmouseleave={() => hoveredClass === 'commander' && (hoveredClass = null)}
              >
                {@render commanderSvg(true)}
                <span>{t('pages.power.classCommander')}</span>
              </button>

              <button
                type="button"
                class="btn-creep btn-executor"
                disabled
                onmouseenter={() => (hoveredClass = 'executor')}
                onmouseleave={() => hoveredClass === 'executor' && (hoveredClass = null)}
              >
                {@render executorSvg(true)}
                <span>{t('pages.power.classExecutor')}</span>
              </button>
            </div>

            <div class="class-hints">
              {#if hoveredClass === 'commander'}
                <p>
                  {t('pages.power.hintCommander')}
                  <br /><strong class="white">{t('pages.power.underDev')}</strong>
                </p>
              {:else if hoveredClass === 'executor'}
                <p>
                  {t('pages.power.hintExecutor')}
                  <br /><strong class="white">{t('pages.power.underDev')}</strong>
                </p>
              {:else}
                <p>{t('pages.power.hintOperator')}</p>
              {/if}
            </div>
          </fieldset>
        </div>
      </section>
    {:else if mode === 'tool' && toolCreep}
      <!-- Official app-power-creep-tool (Full-page Create / Upgrade Power Creep tool) -->
      <section class="creep-tool-section">
        <header class="power-header">
          <button type="button" class="back-link" onclick={backToList}>{t('pages.power.backToList')}</button>
          <h2>{isNewCreep ? t('pages.power.createCreep') : t('pages.power.upgradeCreep')}</h2>
        </header>

        <!-- Official floating pill app-power-level-tool -->
        <div class="level-tool-pill">
          <div class="lt-left">
            <div class="lt-actions-left">
              <button
                type="button"
                class="ico-undo"
                title={t('pages.power.undoTip')}
                disabled={undoStack.length === 0 || savingTool}
                onclick={undoLastStep}
              >
                ↶
              </button>
              <button
                type="button"
                class="text-link"
                disabled={undoStack.length === 0 || savingTool}
                onclick={() => (confirmResetOpen = true)}
              >
                {t('pages.power.reset')}
              </button>
            </div>
            <span class="lt-sep"></span>
            <p class="lt-gpl">
              {t('pages.power.gplLabel')}
              <b class:warn={remainingFreeInTool === 0}>{remainingFreeInTool}</b>/<span>{gpl.level}</span>
            </p>
          </div>

          <div class="lt-right">
            <button
              type="button"
              class="btn-save"
              disabled={!canSaveTool || savingTool}
              onclick={() => (confirmSaveOpen = true)}
            >
              {savingTool ? t('pages.saving') : t('pages.save')}
            </button>
          </div>
        </div>

        {#if toolError}
          <div class="tool-err">{toolError}</div>
        {/if}

        <!-- Active Creep Summary Bar -->
        <div class="tool-creep-bar">
          <div class="tc-left">
            <div class="tc-icon-lg">{@render operatorSvg(draftLevel, false)}</div>
            <div class="tc-name">{toolCreep.name}</div>
            <span class="ct-level">{t('pages.power.lvlShort', { lvl: draftLevel })}</span>
            <span class="tc-class">{classLabel(toolCreep.className)}</span>
            {#if draftAdded > 0}
              <span class="tc-delta">{t('pages.power.lvlDelta', { base: baseLevel, draft: draftLevel, added: draftAdded })}</span>
            {/if}
          </div>
          <div class="tc-right">
            <span class="creep-char" title={t('pages.power.maxHits')}>♥ {fmtNum((draftLevel + 1) * 1000)}</span>
            <span class="creep-char" title={t('pages.power.carryCapacity')}>⬡ {fmtNum((draftLevel + 1) * 100)}</span>
          </div>
        </div>

        <!-- Reset confirmation bar -->
        {#if confirmResetOpen}
          <div class="inline-confirm">
            <span>{t('pages.power.confirmReset')}</span>
            <div class="ic-btns">
              <button type="button" class="btn-primary-sm" onclick={resetToolDraft}>{t('pages.yes')}</button>
              <button type="button" class="btn-ghost-sm" onclick={() => (confirmResetOpen = false)}>{t('pages.no')}</button>
            </div>
          </div>
        {/if}

        <!-- Skill Preset Assistant Bar inside Upgrade / Create Tool -->
        <div class="preset-bar">
          <div class="pb-row">
            <div class="pb-left">
              <span class="pb-label">{t('pages.power.presetSelectLabel')}</span>
              <select
                class="preset-select"
                value={selectedPresetId}
                onchange={(e) => selectToolPreset((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">{t('pages.power.presetNone')}</option>
                {#each pcPresets.presets as pr (pr.id)}
                  <option value={pr.id}>{pr.name} ({t('pages.power.lvlShort', { lvl: pr.steps.length })})</option>
                {/each}
              </select>

              <button
                type="button"
                class="pb-chip-btn"
                onclick={() => openPresetEditor(null, 'tool')}
              >
                {t('pages.power.presetNew')}
              </button>

              {#if activeToolPreset}
                <button
                  type="button"
                  class="pb-chip-btn ghost"
                  onclick={() => openPresetEditor(activeToolPreset, 'tool')}
                >
                  {t('pages.edit')}
                </button>
              {/if}

              <button
                type="button"
                class="pb-chip-btn ghost"
                onclick={() => openPresetsHub('tool')}
              >
                {t('pages.power.presetsBtn', { count: pcPresets.presets.length })}
              </button>

              {#if draftLevel > 0}
                <button
                  type="button"
                  class="pb-chip-btn ghost"
                  onclick={saveCurrentToolAsPreset}
                >
                  {t('pages.power.presetSaveCurrent')}
                </button>
              {/if}
            </div>

            {#if activeToolPreset && toolPresetPlan}
              <div class="pb-right">
                {#if toolPresetPlan.isComplete}
                  <span class="pb-status done">✓ {t('pages.power.presetDone')}</span>
                {:else}
                  <span class="pb-status">
                    {t('pages.power.presetProgress', {
                      matched: toolPresetPlan.matchedLevels,
                      total: toolPresetPlan.presetLevel,
                    })}
                  </span>

                  <button
                    type="button"
                    class="pb-act-btn"
                    disabled={toolPresetPlan.availableSteps.length === 0 || savingTool}
                    title={toolNextPowerMeta
                      ? t('pages.power.presetStepOneTip', {
                          power: powerConstShort(toolNextPowerMeta),
                          lvl: (draftPowers[toolNextPowerMeta.id] || 0) + 1,
                        })
                      : t('pages.power.presetNoFreeGpl')}
                    onclick={() => applyPresetStepsInTool(1)}
                  >
                    {t('pages.power.presetStepOne')}
                  </button>

                  {#if toolPresetPlan.availableSteps.length > 1}
                    <button
                      type="button"
                      class="pb-act-btn primary"
                      disabled={savingTool}
                      title={t('pages.power.presetApplyAllTip', { count: toolPresetPlan.availableSteps.length })}
                      onclick={() => applyPresetStepsInTool(toolPresetPlan.availableSteps.length)}
                    >
                      {t('pages.power.presetApplyAll', { count: toolPresetPlan.availableSteps.length })}
                    </button>
                  {/if}
                {/if}
              </div>
            {/if}
          </div>

          {#if activeToolPreset && toolPresetPlan && (!toolPresetPlan.isComplete || toolPresetPlan.excessLevels > 0)}
            <div class="pb-roadmap">
              {#if toolPresetPlan.fullRemainingSteps.length > 0}
                {@const previewSteps = (() => {
                  const cnt: Record<number, number> = { ...draftPowers };
                  return toolPresetPlan.fullRemainingSteps.slice(0, 8).map((id, idx) => {
                    cnt[id] = (cnt[id] || 0) + 1;
                    return {
                      id,
                      meta: POWER_MAP.get(id)!,
                      lvl: cnt[id],
                      ready: idx < toolPresetPlan.availableSteps.length,
                    };
                  });
                })()}
                <span class="pbr-lbl">{t('pages.power.presetNextLabel')}</span>
                <div class="pbr-chips">
                  {#each previewSteps as step, idx (`${step.id}-${step.lvl}-${idx}`)}
                    <span class="pbr-chip" class:ready={step.ready}>
                      <img src={step.meta.icon} alt="" />
                      <span>{powerConstShort(step.meta)}</span>
                      <b>{step.lvl}</b>
                    </span>
                  {/each}
                  {#if toolPresetPlan.fullRemainingSteps.length > 8}
                    <span class="pbr-more">+{toolPresetPlan.fullRemainingSteps.length - 8}</span>
                  {/if}
                </div>
              {/if}

              {#if toolPresetPlan.excessLevels > 0}
                <div class="pbr-warn">
                  ⚠ {t('pages.power.presetDivergentWarn', { excess: toolPresetPlan.excessLevels })}
                  {#if toolPresetPlan.cappedByMaxLevel}
                    · {t('pages.power.presetCappedWarn')}
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </div>

        <!-- Official centered wrap grid of all 19 circular Operator Powers -->
        <div class="tool-powers-grid" class:blurred={confirmSaveOpen}>
          {#each OPERATOR_POWERS as p (p.id)}
            {@const curLvl = draftPowers[p.id] || 0}
            {@const avail = isPowerAvailableInTool(p)}
            {@const tgtLvl = activeToolPreset ? (activeToolPreset.powers[p.id] || 0) : 0}
            {@const isNext = Boolean(toolPresetPlan && toolPresetPlan.nextStepId === p.id && avail)}
            {@render powerTile(p, curLvl, false, avail, `tool:${p.id}`, false, tgtLvl, isNext, null, null, draftLevel)}
          {/each}
        </div>

        <!-- Official Save Confirmation Overlay (._confirm.--save) -->
        {#if confirmSaveOpen}
          {@const savePromptParts = t('pages.power.savePrompt').split('{cost}')}
          <div class="save-overlay">
            <div class="save-box">
              <div class="save-icon">{@render operatorSvg(draftLevel, true)}</div>
              <div class="save-name">{toolCreep.name}</div>
              <div class="save-lvl">
                {#if !isNewCreep}
                  <span>{t('pages.power.lvlShort', { lvl: baseLevel })}</span><b> → </b>
                {/if}
                <span>{t('pages.power.lvlShort', { lvl: draftLevel })}</span>
              </div>
              <div class="save-warn">{t('pages.power.saveWarn')}</div>
              <div class="save-prompt">{savePromptParts[0]}<b>{totalGplCost} GPL</b>{savePromptParts[1] ?? ''}</div>
              <div class="save-btns">
                <button type="button" class="btn-primary-sm" disabled={savingTool} onclick={commitToolSave}>
                  {savingTool ? t('pages.saving') : t('pages.yes')}
                </button>
                <button type="button" class="btn-ghost-sm" disabled={savingTool} onclick={() => (confirmSaveOpen = false)}>
                  {t('pages.no')}
                </button>
              </div>
            </div>
          </div>
        {/if}
      </section>
    {:else if mode === 'presets'}
      <!-- Power Creep Skill Presets Hub -->
      <section class="creeps-list-section">
        <header class="power-header">
          <button
            type="button"
            class="back-link"
            onclick={() => (mode = presetReturnMode === 'tool' && toolCreep ? 'tool' : 'list')}
          >
            {presetReturnMode === 'tool' && toolCreep
              ? t('pages.power.presetBackToTool', { name: toolCreep.name })
              : t('pages.power.backToList')}
          </button>
          <h2>{t('pages.power.presetsTitle')}</h2>
          <p class="presets-subtitle">{t('pages.power.presetsSubtitle')}</p>
        </header>

        <div class="level-tool-pill">
          <div class="lt-left">
            <span class="sim-pill-badge">{t('pages.power.presetSimBadge')}</span>
            <span class="lt-sep"></span>
            <p class="lt-gpl">
              {t('pages.power.presetsBtn', { count: pcPresets.presets.length })}
            </p>
          </div>
          <div class="lt-right">
            <button
              type="button"
              class="btn-save"
              onclick={() => openPresetEditor(null, presetReturnMode)}
            >
              {t('pages.power.presetNew')}
            </button>
          </div>
        </div>

        {#if pcPresets.presets.length === 0}
          <div class="presets-empty">
            <p>{t('pages.power.presetEmpty')}</p>
            <button
              type="button"
              class="btn-create-hero"
              onclick={() => openPresetEditor(null, presetReturnMode)}
            >
              {t('pages.power.presetNew')}
            </button>
          </div>
        {:else}
          <div class="creeps-stack">
            {#each pcPresets.presets as pr (pr.id)}
              {@const prLvl = pr.steps.length}
              {@const learned = presetLearnedPowers(pr)}
              {@const boundCount = pcPresets.boundCreepsFor(pr.id, creepIdSet)}
              <article class="creep-row-card">
                {#if confirmDeletePresetId === pr.id}
                  <div class="card-confirm">
                    <div class="cc-text">
                      <b>{t('pages.power.presetConfirmDelete', { name: pr.name })}</b>
                    </div>
                    <div class="ic-btns">
                      <button type="button" class="btn-primary-sm" onclick={() => executeDeletePreset(pr)}>
                        {t('pages.yes')}
                      </button>
                      <button type="button" class="btn-ghost-sm" onclick={() => (confirmDeletePresetId = null)}>
                        {t('pages.no')}
                      </button>
                    </div>
                  </div>
                {/if}

                <div class="creep-top">
                  <div class="ct-left">
                    <div class="ct-icon">{@render operatorSvg(prLvl, false)}</div>
                    <div class="preset-title-col">
                      <div class="preset-title-row">
                        <h6 class="ct-name">{pr.name}</h6>
                        <span class="ct-level">{t('pages.power.lvlShort', { lvl: prLvl })}</span>
                        <span class="preset-gpl-tag">{t('pages.power.presetReqGpl', { gpl: prLvl + 1 })}</span>
                        {#if boundCount > 0}
                          <span class="preset-bound-tag">{t('pages.power.presetBoundCount', { count: boundCount })}</span>
                        {/if}
                      </div>
                      {#if pr.description}
                        <div class="preset-desc">{pr.description}</div>
                      {/if}
                    </div>
                  </div>

                  <div class="ct-right">
                    <span class="creep-char" title={t('pages.power.maxHits')}>♥ {fmtNum((prLvl + 1) * 1000)}</span>
                    <span class="creep-char" title={t('pages.power.carryCapacity')}>⬡ {fmtNum((prLvl + 1) * 100)}</span>
                    <div class="ct-actions">
                      {#if presetReturnMode === 'tool' && toolCreep}
                        <button
                          type="button"
                          class="btn-quick-pill"
                          onclick={() => {
                            selectToolPreset(pr.id);
                            mode = 'tool';
                          }}
                        >
                          {t('pages.power.presetSaveAndApply')}
                        </button>
                      {/if}
                      <button
                        type="button"
                        class="btn-upgrade-pill wide"
                        onclick={() => openPresetEditor(pr, presetReturnMode)}
                      >
                        {t('pages.power.presetSimulateEdit')}
                      </button>
                      <button
                        type="button"
                        class="btn-ghost-pill"
                        onclick={() => duplicatePresetItem(pr)}
                      >
                        {t('pages.power.presetDuplicate')}
                      </button>
                      <button
                        type="button"
                        class="btn-delete-pill"
                        onclick={() => (confirmDeletePresetId = pr.id)}
                      >
                        {t('pages.delete')}
                      </button>
                    </div>
                  </div>
                </div>

                {#if learned.length > 0}
                  <div class="creep-powers-row">
                    {#each learned as item (item.meta.id)}
                      {@render powerTile(item.meta, item.level, true, false, `preset:${pr.id}:${item.meta.id}`, false)}
                    {/each}
                  </div>
                {/if}
              </article>
            {/each}
          </div>
        {/if}
      </section>
    {:else if mode === 'preset-editor'}
      <!-- Unlimited-GPL Preset Simulator -->
      <section class="creep-tool-section">
        <header class="power-header">
          <div class="header-back-row">
            <button type="button" class="back-link" onclick={() => (mode = 'presets')}>
              {t('pages.power.presetBackToPresets')}
            </button>
            {#if presetReturnMode === 'tool' && toolCreep}
              <span class="back-dot">·</span>
              <button type="button" class="back-link" onclick={() => (mode = 'tool')}>
                {t('pages.power.presetBackToTool', { name: toolCreep.name })}
              </button>
            {/if}
          </div>
          <h2>{editingPresetId ? t('pages.power.presetEditTitle') : t('pages.power.presetCreateTitle')}</h2>
        </header>

        <!-- Simulator Floating Pill Toolbar (No GPL Limit) -->
        <div class="level-tool-pill">
          <div class="lt-left">
            <div class="lt-actions-left">
              <button
                type="button"
                class="ico-undo"
                title={t('pages.power.undoTip')}
                disabled={simSteps.length === 0}
                onclick={undoSimStep}
              >
                ↶
              </button>
              <button
                type="button"
                class="text-link"
                disabled={simSteps.length === 0}
                onclick={() => (simConfirmReset = true)}
              >
                {t('pages.power.reset')}
              </button>
            </div>
            <span class="lt-sep"></span>
            <span class="sim-pill-badge">{t('pages.power.presetSimBadge')}</span>
            <span class="lt-sep"></span>
            <p class="lt-gpl">
              {t('pages.power.presetSimLevel')}
              <b>{simActiveLevel}</b>/<span>25</span>
              <span class="sim-req-gpl">({t('pages.power.presetReqGpl', { gpl: simTotalLevel + 1 })})</span>
            </p>
          </div>

          <div class="lt-right">
            {#if creeps.length > 0}
              <select
                class="preset-select compact"
                value=""
                onchange={(e) => {
                  const val = (e.currentTarget as HTMLSelectElement).value;
                  if (val) importCreepIntoSim(val);
                  (e.currentTarget as HTMLSelectElement).value = '';
                }}
              >
                <option value="">{t('pages.power.presetImportFromPc')}</option>
                {#each creeps as pc (pc._id)}
                  <option value={pc._id}>{pc.name} ({t('pages.power.lvlShort', { lvl: creepLevel(pc) })})</option>
                {/each}
              </select>
            {/if}

            <button
              type="button"
              class="btn-save"
              disabled={simSteps.length === 0}
              onclick={() => saveSimPreset(false)}
            >
              {t('pages.power.presetSave')}
            </button>

            {#if presetReturnMode === 'tool' && toolCreep}
              <button
                type="button"
                class="btn-save accent"
                disabled={simSteps.length === 0}
                onclick={() => saveSimPreset(true)}
              >
                {t('pages.power.presetSaveAndApply')}
              </button>
            {/if}
          </div>
        </div>

        <!-- Preset Name / Notes + Live Stats Bar -->
        <div class="tool-creep-bar sim-meta-bar">
          <div class="tc-left sim-inputs">
            <div class="tc-icon-lg">{@render operatorSvg(simActiveLevel, false)}</div>
            <div class="sim-name-stack">
              <div class="sim-name-row">
                <input
                  type="text"
                  class="sim-name-input"
                  maxlength="50"
                  placeholder={t('pages.power.presetNamePlaceholder')}
                  bind:value={simName}
                />
                <span class="ct-level">{t('pages.power.lvlShort', { lvl: simActiveLevel })}</span>
                <span class="tc-class">{t('pages.power.classOperator')}</span>
              </div>
              <input
                type="text"
                class="sim-desc-input"
                maxlength="120"
                placeholder={t('pages.power.presetDescPlaceholder')}
                bind:value={simDesc}
              />
            </div>
          </div>
          <div class="tc-right">
            <span class="creep-char" title={t('pages.power.maxHits')}>♥ {fmtNum((simActiveLevel + 1) * 1000)}</span>
            <span class="creep-char" title={t('pages.power.carryCapacity')}>⬡ {fmtNum((simActiveLevel + 1) * 100)}</span>
          </div>
        </div>

        {#if simConfirmReset}
          <div class="inline-confirm">
            <span>{t('pages.power.confirmReset')}</span>
            <div class="ic-btns">
              <button type="button" class="btn-primary-sm" onclick={resetSimDraft}>{t('pages.yes')}</button>
              <button type="button" class="btn-ghost-sm" onclick={() => (simConfirmReset = false)}>{t('pages.no')}</button>
            </div>
          </div>
        {/if}

        <!-- Interactive Level Scrubber & Recorded Upgrade Sequence Strip -->
        <div class="sim-timeline-box">
          <div class="sim-tl-head">
            <span class="sim-tl-title">{t('pages.power.presetOrderTitle', { count: simTotalLevel })}</span>
            {#if simTotalLevel > 0}
              <div class="sim-scrubber">
                <span class="sim-scrub-lbl">{t('pages.power.presetPreviewAt', { lvl: simActiveLevel, total: simTotalLevel })}</span>
                <input
                  type="range"
                  min="0"
                  max={simTotalLevel}
                  value={simActiveLevel}
                  oninput={(e) => {
                    const v = Number((e.currentTarget as HTMLInputElement).value);
                    simPreviewLevel = v >= simTotalLevel ? null : v;
                  }}
                />
              </div>
            {/if}
          </div>

          {#if simIsPreviewing}
            <div class="sim-preview-banner">
              <span>{t('pages.power.presetPreviewBanner', { lvl: simActiveLevel, total: simTotalLevel })}</span>
              <button type="button" class="pb-act-btn primary" onclick={() => (simPreviewLevel = null)}>
                {t('pages.power.presetResumeEdit')}
              </button>
            </div>
          {/if}

          {#if simStepEntries.length === 0}
            <div class="sim-order-empty">{t('pages.power.presetOrderEmpty')}</div>
          {:else}
            <div class="sim-steps-strip">
              {#each simStepEntries as entry (entry.stepIndex)}
                <button
                  type="button"
                  class="sim-step-chip"
                  class:active={entry.stepIndex <= simActiveLevel}
                  class:current={entry.stepIndex === simActiveLevel && simIsPreviewing}
                  title={`Lv.${entry.stepIndex}: ${powerConstShort(entry.meta)} Lv.${entry.level}`}
                  onclick={() => (simPreviewLevel = entry.stepIndex >= simTotalLevel ? null : entry.stepIndex)}
                >
                  <span class="sc-num">{entry.stepIndex}</span>
                  <img src={entry.meta.icon} alt="" />
                  <span class="sc-lvl">{entry.level}</span>
                </button>
              {/each}
            </div>
          {/if}

          <div class="sim-hint-line">{t('pages.power.presetSimHint')}</div>
        </div>

        <!-- Official 19-Power Circular Grid in Unlimited-GPL Simulation Mode -->
        {#if ui.isMobile}
          <div class="mobile-skill-hint">{t('mobile.tapSkillHint')}</div>
        {/if}
        <div class="tool-powers-grid">
          {#each OPERATOR_POWERS as p (p.id)}
            {@const curLvl = simShownPowers[p.id] || 0}
            {@const avail = !simIsPreviewing && isPowerAvailableInSim(simFullPowers, p.id)}
            {@const tgtLvl = simIsPreviewing ? (simFullPowers[p.id] || 0) : 0}
            {@render powerTile(
              p,
              curLvl,
              simIsPreviewing,
              avail,
              `sim:${p.id}`,
              false,
              tgtLvl,
              false,
              clickPowerInSim,
              rightClickPowerInSim,
              simActiveLevel,
            )}
          {/each}
        </div>
      </section>
    {:else if creeps.length === 0}
      <!-- Official Empty State (--nocreeps with 3 rotated silhouettes & gradient button) -->
      <section class="nocreeps-section">
        <button type="button" class="back-link top-back" onclick={() => (ui.page = 'overview')}>← {t('pages.backToOverview')}</button>
        <div class="nocreeps-trio" aria-hidden="true">
          <div class="trio-op">{@render operatorSvg(null, false)}</div>
          <div class="trio-ex">{@render executorSvg(false)}</div>
          <div class="trio-cm">{@render commanderSvg(false)}</div>
        </div>
        <h1>{t('pages.power.titleCap')}</h1>
        <p class="nocreeps-p">
          {t('pages.power.emptyLine1')}<br />
          {t('pages.power.emptyLine2')}<br />
          <span class="gpl-stat">{t('pages.power.availableGpl')} <b>{freeLevels}</b> / {gpl.level}</span>
        </p>
        <div class="nocreeps-cta">
          <button type="button" class="btn-create-hero" onclick={openCreateFlow}>{t('pages.power.createCreep')}</button>
          <button type="button" class="btn-sim-hero" onclick={() => openPresetsHub('list')}>
            {t('pages.power.presetsOpenSim')}
          </button>
        </div>
      </section>
    {:else}
      <!-- Official Power Creeps List View (app-power-creeps) -->
      <section class="creeps-list-section">
        <header class="power-header">
          <button type="button" class="back-link" onclick={() => (ui.page = 'overview')}>{t('pages.backToOverview')}</button>
          <h2>{t('pages.power.title')}</h2>
        </header>

        <!-- Official floating pill toolbar (app-power-level-tool) -->
        <div class="level-tool-pill">
          <div class="lt-left">
            <p class="lt-gpl">
              {t('pages.power.gplLabel')}
              <b class:warn={freeLevels === 0}>{freeLevels}</b>/<span>{gpl.level}</span>
            </p>
            <span class="lt-sep"></span>
            <div class="lt-exp">
              {#if expActive}
                <span>{t('pages.power.expActive')} <b class="white">{fmtCountdown(expEndTime)}</b></span>
              {:else}
                <button
                  type="button"
                  class="text-link"
                  disabled={expCredits <= 0}
                  onclick={() => {
                    expErr = '';
                    expConfirmOpen = true;
                  }}
                >
                  {expCredits === 1
                    ? t('pages.power.expLeftOne', { count: 1 })
                    : t('pages.power.expLeftMany', { count: expCredits })}
                </button>
              {/if}
            </div>
          </div>

          <div class="lt-right">
            <button
              type="button"
              class="ico-refresh"
              class:spinning={refreshing}
              title={t('pages.refresh')}
              onclick={() => loadAll(true)}
            >
              ↻
            </button>
            <span class="lt-sep"></span>
            <button
              type="button"
              class="toggle-exp-btn"
              title={expanded ? t('pages.power.collapsePowers') : t('pages.power.expandPowers')}
              onclick={() => (expanded = !expanded)}
            >
              {expanded ? t('pages.power.collapse') : t('pages.power.expand')}
            </button>
            <span class="lt-sep"></span>
            <button
              type="button"
              class="toggle-exp-btn preset-hub-btn"
              onclick={() => openPresetsHub('list')}
            >
              {t('pages.power.presetsBtn', { count: pcPresets.presets.length })}
            </button>
            <span class="lt-sep"></span>
            <button type="button" class="text-link primary-link" onclick={openCreateFlow}>
              {t('pages.power.createNewCreep')}
            </button>
          </div>
        </div>

        <!-- Creep Cards (._creep) -->
        <div class="creeps-stack">
          {#each creeps as pc (pc._id)}
            {@const lvl = creepLevel(pc)}
            {@const spawned = isSpawned(pc)}
            {@const learned = learnedPowers(pc)}
            {@const maxHits = pc.hitsMax ?? (lvl + 1) * 1000}
            {@const maxStore = pc.storeCapacity ?? (lvl + 1) * 100}
            {@const isDeleteConfirm = confirmDeleteId === pc._id}
            {@const isRenameConfirm = confirmRenameId === pc._id}
            {@const isQuickConfirm = quickConfirmCreepId === pc._id}
            {@const isScheduledDelete = Boolean(pc.deleteTime && pc.deleteTime > now)}
            {@const boundPreset = pcPresets.getBoundPreset(pc._id)}
            {@const pcPowers = creepPowersMap(pc)}
            {@const boundPlan = boundPreset ? computePresetPlan(pcPowers, boundPreset, freeLevels) : null}
            {@const boundNextMeta = boundPlan?.nextStepId ? (POWER_MAP.get(boundPlan.nextStepId) ?? null) : null}
            <article class="creep-row-card" class:collapsed={!expanded} class:no-powers={learned.length === 0}>
              <!-- Official inline confirmation overlays -->
              {#if isDeleteConfirm}
                <div class="card-confirm">
                  <div class="cc-text">
                    <b>{t('pages.power.confirmDeleteTitle', { name: pc.name })}</b>
                    {#if expActive}
                      <span>{t('pages.power.confirmDeleteExp')}</span>
                    {:else}
                      <span>{t('pages.power.confirmDeleteNormal', { gpl: (pc.level || 0) + 1 })}</span>
                    {/if}
                  </div>
                  <div class="ic-btns">
                    <button
                      type="button"
                      class="btn-primary-sm"
                      disabled={deletingId === pc._id}
                      onclick={() => executeDelete(pc)}
                    >
                      {deletingId === pc._id ? '…' : t('pages.yes')}
                    </button>
                    <button type="button" class="btn-ghost-sm" onclick={() => (confirmDeleteId = null)}>{t('pages.no')}</button>
                  </div>
                </div>
              {:else if isRenameConfirm}
                <div class="card-confirm">
                  <div class="cc-text">
                    <b>{t('pages.power.confirmRename', { name: pc.name, newName: pendingRenameValue })}</b>
                  </div>
                  <div class="ic-btns">
                    <button type="button" class="btn-primary-sm" disabled={renamingBusy} onclick={() => executeRename(pc)}>
                      {renamingBusy ? '…' : t('pages.yes')}
                    </button>
                    <button type="button" class="btn-ghost-sm" onclick={() => (confirmRenameId = null)}>{t('pages.no')}</button>
                  </div>
                </div>
              {:else if isQuickConfirm}
                {@const summary = summarizeUpgradeSteps(pcPowers, quickConfirmSteps)}
                <div class="card-confirm quick-up-confirm">
                  <div class="cc-text">
                    <b>
                      {t('pages.power.presetConfirmQuickTitle', {
                        name: pc.name,
                        preset: quickConfirmPresetName,
                        count: quickConfirmSteps.length,
                      })}
                    </b>
                    <span class="qc-summary">
                      {#each summary as item, idx (item.powerId)}
                        {@const meta = POWER_MAP.get(item.powerId)}
                        {#if meta}
                          {#if idx > 0} · {/if}
                          {powerConstShort(meta)} {item.from}→{item.to}
                        {/if}
                      {/each}
                    </span>
                  </div>
                  <div class="ic-btns">
                    <button
                      type="button"
                      class="btn-primary-sm"
                      disabled={quickUpgradingId === pc._id}
                      onclick={() => executeQuickUpgrade(pc)}
                    >
                      {quickUpgradingId === pc._id
                        ? '…'
                        : t('pages.power.presetConfirmQuickBtn', { count: quickConfirmSteps.length })}
                    </button>
                    <button
                      type="button"
                      class="btn-ghost-sm"
                      disabled={quickUpgradingId === pc._id}
                      onclick={() => (quickConfirmCreepId = null)}
                    >
                      {t('pages.cancel')}
                    </button>
                  </div>
                </div>
              {:else if isScheduledDelete}
                <div class="card-confirm cancel-del">
                  <div class="cc-text">
                    <span>{t('pages.power.scheduledDelete')}</span>
                    <b class="del-timer">{fmtCountdown(pc.deleteTime!)}</b>
                  </div>
                  <button type="button" class="text-link primary-link" onclick={() => cancelDelete(pc)}>
                    {t('pages.power.cancelDeletion')}
                  </button>
                </div>
              {/if}

              <!-- Top Row (app-power-creep) -->
              <div class="creep-top">
                <div class="ct-left">
                  <div class="ct-icon">{@render operatorSvg(lvl, false)}</div>

                  {#if renamingId === pc._id}
                    <form class="inline-rename-form" onsubmit={(e) => requestConfirmRename(pc, e)}>
                      <input
                        type="text"
                        class="inline-name-input"
                        maxlength="50"
                        bind:value={renameValue}
                        onblur={() => requestConfirmRename(pc)}
                      />
                    </form>
                  {:else}
                    <h6 class="ct-name">{pc.name}</h6>
                  {/if}

                  <span class="ct-level" title={t('pages.power.levelTooltip', { lvl, gpl: lvl + 1 })}>{t('pages.power.lvlShort', { lvl })}</span>

                  {#if !spawned && !pc.deleteTime}
                    <button
                      type="button"
                      class="ico-edit"
                      title={t('pages.power.renameTip')}
                      onclick={() => startInlineRename(pc)}
                    >
                      ✎
                    </button>
                  {/if}

                  <div class="ct-status">
                    {#if spawned && pc.room}
                      <span>{t('pages.power.statusIn')}</span>
                      <button type="button" class="text-link primary-link" onclick={() => jumpToRoom(pc.room!, pc.shard)}>
                        {pc.room}
                      </button>
                      {#if pc.shard}<span>| {pc.shard}</span>{/if}
                    {:else if spawned}
                      <span>{t('pages.power.statusSpawned')}{#if pc.shard} | {pc.shard}{/if}</span>
                    {:else if pc.spawnCooldownTime && pc.spawnCooldownTime > now}
                      <span>{t('pages.power.statusCooldown')} <b>{t('pages.power.statusCooldownLeft', { time: fmtCountdown(pc.spawnCooldownTime) })}</b></span>
                    {:else}
                      <span>{t('pages.power.statusNotSpawned')}</span>
                    {/if}
                  </div>
                </div>

                <div class="ct-right">
                  <span class="creep-char" title={t('pages.power.hits')}>♥ {fmtNum(maxHits)}</span>
                  <span class="creep-char" title={t('pages.power.carry')}>⬡ {fmtNum(maxStore)}</span>

                  <div class="ct-actions">
                    {#if !boundPreset && !isScheduledDelete}
                      <button
                        type="button"
                        class="btn-ghost-pill"
                        onclick={() => (bindPickerCreepId = bindPickerCreepId === pc._id ? null : pc._id)}
                      >
                        {t('pages.power.presetBindBtn')}
                      </button>
                    {/if}
                    <button type="button" class="btn-upgrade-pill" onclick={() => openUpgradeTool(pc)}>
                      {t('pages.power.upgrade')}
                    </button>
                    {#if !isScheduledDelete}
                      <button
                        type="button"
                        class="btn-delete-pill"
                        class:spawned-locked={spawned}
                        title={spawned ? t('pages.power.deleteSpawnedTip') : t('pages.power.deleteTip')}
                        onclick={() => requestDelete(pc)}
                      >
                        {t('pages.delete')}
                      </button>
                    {/if}
                  </div>
                </div>
              </div>

              <!-- Bound Preset Progress & Quick-Upgrade Strip (or Inline Bind Picker) -->
              {#if boundPreset && boundPlan}
                <div class="creep-preset-strip">
                  <div class="cps-left">
                    <span class="cps-tag">{boundPreset.name}</span>
                    {#if boundPlan.isComplete}
                      <span class="cps-done">✓ {t('pages.power.presetDone')}</span>
                    {:else}
                      <span class="cps-prog">
                        {t('pages.power.presetProgress', {
                          matched: boundPlan.matchedLevels,
                          total: boundPlan.presetLevel,
                        })}
                      </span>
                      {#if boundNextMeta}
                        <span class="cps-next">
                          {t('pages.power.presetNextLabel')}
                          <img src={boundNextMeta.icon} alt="" />
                          <b>{powerConstShort(boundNextMeta)} {t('pages.power.lvlShort', { lvl: (pcPowers[boundNextMeta.id] || 0) + 1 })}</b>
                        </span>
                      {/if}
                    {/if}
                    {#if boundPlan.excessLevels > 0}
                      <span class="cps-warn" title={t('pages.power.presetDivergentWarn', { excess: boundPlan.excessLevels })}>
                        ⚠ +{boundPlan.excessLevels}
                      </span>
                    {/if}
                  </div>

                  <div class="cps-right">
                    {#if !boundPlan.isComplete && !isScheduledDelete}
                      {#if boundPlan.availableSteps.length > 0}
                        <button
                          type="button"
                          class="btn-quick-pill"
                          onclick={() => requestQuickUpgrade(pc, boundPreset, boundPlan.availableSteps.slice(0, 1))}
                        >
                          {t('pages.power.presetQuickOne')}
                        </button>
                        {#if boundPlan.availableSteps.length > 1}
                          <button
                            type="button"
                            class="btn-quick-pill primary"
                            onclick={() => requestQuickUpgrade(pc, boundPreset, boundPlan.availableSteps)}
                          >
                            {t('pages.power.presetQuickUp', { count: boundPlan.availableSteps.length })}
                          </button>
                        {/if}
                      {:else if freeLevels === 0}
                        <span class="cps-muted">{t('pages.power.presetNoFreeGpl')}</span>
                      {/if}
                    {/if}

                    <select
                      class="preset-select mini"
                      value={boundPreset.id}
                      onchange={(e) => bindPresetFromList(pc, (e.currentTarget as HTMLSelectElement).value)}
                    >
                      <option value="">{t('pages.power.presetUnbind')}</option>
                      {#each pcPresets.presets as pr (pr.id)}
                        <option value={pr.id}>{pr.name} ({t('pages.power.lvlShort', { lvl: pr.steps.length })})</option>
                      {/each}
                    </select>
                  </div>
                </div>
              {:else if bindPickerCreepId === pc._id}
                <div class="creep-preset-strip picker">
                  <div class="cps-left">
                    <span class="pb-label">{t('pages.power.presetSelectLabel')}</span>
                    <select
                      class="preset-select compact"
                      value=""
                      onchange={(e) => bindPresetFromList(pc, (e.currentTarget as HTMLSelectElement).value)}
                    >
                      <option value="">{t('pages.power.presetNone')}</option>
                      {#each pcPresets.presets as pr (pr.id)}
                        <option value={pr.id}>{pr.name} ({t('pages.power.lvlShort', { lvl: pr.steps.length })})</option>
                      {/each}
                    </select>
                  </div>
                  <div class="cps-right">
                    <button type="button" class="pb-chip-btn" onclick={() => openPresetEditor(null, 'list')}>
                      {t('pages.power.presetNew')}
                    </button>
                    <button type="button" class="text-link" onclick={() => (bindPickerCreepId = null)}>
                      {t('pages.cancel')}
                    </button>
                  </div>
                </div>
              {/if}

              <!-- Bottom Row: Learned Powers Strip (._powers) -->
              {#if learned.length > 0}
                <div class="creep-powers-row" class:compact={!expanded}>
                  {#each learned as item (item.meta.id)}
                    {@render powerTile(item.meta, item.level, true, false, `list:${pc._id}:${item.meta.id}`, !expanded)}
                  {/each}
                </div>
              {/if}
            </article>
          {/each}
        </div>
      </section>
    {/if}
  </div>

  <!-- Mobile Sticky Bottom Power Inspector & +/- Action Bar (replaces hover & right-click on touchscreens) -->
  {#if ui.isMobile && mobileSelectedPower}
    {@const mp = mobileSelectedPower}
    {@const isSim = mode === 'preset-editor'}
    {@const isTool = mode === 'tool'}
    {@const curLvl = isSim ? (simShownPowers[mp.id] || 0) : isTool ? (draftPowers[mp.id] || 0) : 0}
    {@const canUp = isSim
      ? !simIsPreviewing && isPowerAvailableInSim(simFullPowers, mp.id)
      : isTool
        ? isPowerAvailableInTool(mp) && !savingTool
        : false}
    {@const canDown = isSim && !simIsPreviewing && (simFullPowers[mp.id] || 0) > 0}
    {@const descParts = powerDescriptionParts(mp)}
    <div class="mobile-power-bar fade-in">
      <div class="mpb-head">
        <img class="mpb-ico" src={mp.icon} alt="" />
        <div class="mpb-meta">
          <div class="mpb-name">
            <span>{powerConstShort(mp)}</span>
            {#if isSim || isTool}
              <span class="mpb-lvl">Lv.{curLvl} / 5</span>
            {/if}
          </div>
          <div class="mpb-desc">
            {descParts.before}{#if descParts.vals}{descParts.vals.join(' / ')}{/if}{descParts.after}
          </div>
        </div>
        <button type="button" class="mpb-x" onclick={() => (mobileSelectedPower = null)} aria-label={t('common.close')}>✕</button>
      </div>
      {#if isSim || isTool}
        <div class="mpb-actions">
          {#if isSim}
            <button
              type="button"
              class="mpb-act minus"
              disabled={!canDown}
              onclick={() => rightClickPowerInSim(mp)}
            >
              − {t('mobile.levelDown')}
            </button>
          {/if}
          <button
            type="button"
            class="mpb-act plus"
            disabled={!canUp}
            onclick={() => (isSim ? clickPowerInSim(mp) : clickPowerInTool(mp))}
          >
            + {t('mobile.levelUp')}
          </button>
        </div>
      {/if}
    </div>
  {/if}
</div>

<!-- Experimentation Confirmation Modal -->
{#if expConfirmOpen}
  <div class="modal-backdrop" role="presentation" onclick={() => !expStarting && (expConfirmOpen = false)}>
    <div
      class="modal-box"
      role="dialog"
      aria-modal="true"
      aria-label={t('pages.power.expModalAria')}
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === 'Escape' && !expStarting && (expConfirmOpen = false)}
    >
      <h3>{t('pages.power.expModalTitle')}</h3>
      <p>{t('pages.power.expModalBody', { remaining: expCredits })}</p>
      {#if expErr}<div class="tool-err">{expErr}</div>{/if}
      <div class="modal-btns">
        <button type="button" class="btn-ghost-sm" disabled={expStarting} onclick={() => (expConfirmOpen = false)}>{t('pages.cancel')}</button>
        <button type="button" class="btn-primary-sm" disabled={expStarting} onclick={activateExperimentation}>
          {expStarting ? t('pages.power.activating') : t('pages.power.activate')}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Exact official app-power-base background & dark sci-fi palette */
  .power-base {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    background: #18191d url('/powers/bg2.png') top center / cover no-repeat;
    color: #c8c8c8;
    font-family: Roboto, 'Open Sans', sans-serif;
  }
  .power-shell {
    width: 900px;
    max-width: 100%;
    margin: 0 auto;
    padding: 36px 20px 64px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  /* Centered official headers */
  .power-header {
    text-align: center;
    margin: 4px 0 26px;
  }
  .power-header h2 {
    margin: 4px 0 0;
    font-size: 28px;
    font-weight: 300;
    color: #fff;
    letter-spacing: 0.4px;
  }
  .power-header h2.upper {
    text-transform: uppercase;
    font-size: 20px;
    font-weight: 500;
    letter-spacing: 1px;
  }
  .back-link {
    background: none;
    border: none;
    padding: 0;
    color: #6c82ff;
    opacity: 0.6;
    font-size: 13px;
    cursor: pointer;
  }
  .back-link:hover {
    opacity: 1;
    text-decoration: underline;
  }

  /* Official floating dark pill toolbar (app-power-level-tool) */
  .creeps-list-section,
  .creep-tool-section,
  .create-type-section {
    width: 100%;
    position: relative;
  }
  .level-tool-pill {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 40px;
    width: 100%;
    padding: 6px 18px;
    margin-bottom: 10px;
    border-radius: 25px;
    background-color: #1d2027;
    box-shadow: 0 3px 5px -3px rgba(0, 0, 0, 0.5);
    opacity: 0.96;
    font-size: 12px;
    flex-wrap: wrap;
  }
  .lt-left,
  .lt-right,
  .lt-actions-left {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .lt-sep {
    display: inline-block;
    width: 1px;
    height: 14px;
    background-color: rgba(174, 176, 190, 0.12);
  }
  .lt-gpl {
    margin: 0;
    color: rgba(234, 237, 255, 0.5);
  }
  .lt-gpl b {
    margin: 0 3px;
    color: #fff;
    font-weight: 600;
  }
  .lt-gpl b.warn {
    color: #ec3a3c;
  }
  .lt-gpl span {
    margin-left: 3px;
    font-size: 11px;
  }
  .lt-exp {
    color: rgba(234, 237, 255, 0.5);
  }
  .white {
    color: #fff;
  }
  .text-link {
    background: none;
    border: none;
    padding: 0;
    color: #6c82ff;
    font-size: 12px;
    cursor: pointer;
  }
  .text-link:hover:not(:disabled) {
    color: #8fa1ff;
    text-decoration: underline;
  }
  .text-link:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .primary-link {
    font-weight: 500;
  }
  .ico-refresh,
  .ico-undo {
    background: none;
    border: none;
    color: #5973ff;
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    opacity: 0.72;
    padding: 2px 4px;
  }
  .ico-refresh:hover,
  .ico-undo:hover:not(:disabled) {
    opacity: 1;
  }
  .ico-undo:disabled {
    opacity: 0.25;
    cursor: not-allowed;
  }
  .ico-refresh.spinning {
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .toggle-exp-btn {
    background: none;
    border: 1px solid rgba(174, 176, 190, 0.16);
    border-radius: 10px;
    padding: 2px 10px;
    color: rgba(234, 237, 255, 0.65);
    font-size: 11px;
    cursor: pointer;
  }
  .toggle-exp-btn:hover {
    color: #fff;
    border-color: rgba(108, 130, 255, 0.5);
  }
  .btn-save {
    height: 26px;
    padding: 0 18px;
    border: none;
    border-radius: 13px;
    background: #5973ff;
    color: #fff;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .btn-save:hover:not(:disabled) {
    background: #6c82ff;
    box-shadow: 0 0 14px rgba(89, 115, 255, 0.45);
  }
  .btn-save:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  /* Official Class Vector Silhouettes */
  .cls-svg {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: #cc3d3e;
  }
  .cls-svg svg {
    width: 100%;
    height: 100%;
    display: block;
    fill: currentColor;
  }
  .cls-svg .core-ring {
    fill: #1b1d24;
    stroke: currentColor;
    stroke-width: 1.5;
  }
  .cls-svg .lvl-txt {
    fill: #fff;
    font-size: 10px;
    font-weight: 700;
    font-family: Roboto, sans-serif;
  }
  .cls-badge {
    position: absolute;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    top: 52%;
    left: 50%;
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  /* Empty State (--nocreeps) */
  .nocreeps-section {
    position: relative;
    width: 100%;
    text-align: center;
    padding-top: 20px;
  }
  .top-back {
    display: inline-block;
    margin-bottom: 18px;
  }
  .nocreeps-trio {
    position: relative;
    height: 220px;
    width: 280px;
    margin: 0 auto 12px;
  }
  .trio-op,
  .trio-cm,
  .trio-ex {
    position: absolute;
    opacity: 0.48;
    filter: grayscale(100%);
  }
  .trio-ex {
    width: 68px;
    top: 0;
    left: calc(50% - 34px);
  }
  .trio-op {
    width: 78px;
    top: 122px;
    left: 20px;
    transform: rotate(-135deg);
  }
  .trio-cm {
    width: 92px;
    top: 120px;
    right: 16px;
    transform: rotate(135deg);
  }
  .nocreeps-section h1 {
    margin: 0;
    font-size: 32px;
    font-weight: 300;
    color: #fff;
  }
  .nocreeps-p {
    margin: 12px 0 0;
    color: rgba(174, 176, 190, 0.8);
    font-size: 14px;
    line-height: 1.65;
  }
  .gpl-stat {
    display: inline-block;
    margin-top: 6px;
    font-size: 12px;
    color: rgba(174, 176, 190, 0.6);
  }
  .gpl-stat b {
    color: #fff;
  }
  .nocreeps-cta {
    margin: 26px 0;
  }
  .btn-create-hero {
    height: 38px;
    width: 152px;
    border: none;
    border-radius: 2px;
    background: linear-gradient(186.7deg, #542fbf 0%, #2957d3 100%);
    box-shadow: 0 0 20px 0 rgba(89, 115, 255, 0.2);
    color: #fff;
    font-size: 15px;
    font-weight: 500;
    letter-spacing: 0.38px;
    cursor: pointer;
    transition: box-shadow 0.2s;
  }
  .btn-create-hero:hover {
    box-shadow: 0 0 24px 0 rgba(74, 95, 210, 0.7);
  }

  /* Create Class Selection (app-power-creep-types) */
  .create-form-box {
    max-width: 640px;
    margin: 12px auto 0;
    text-align: center;
  }
  .name-field-wrap {
    margin-bottom: 24px;
  }
  .creep-name-input {
    width: 240px;
    background: transparent;
    border: none;
    border-bottom: 1px solid rgba(255, 255, 255, 0.28);
    padding: 8px 6px;
    text-align: center;
    color: #fff;
    font-size: 16px;
    transition: border-color 0.15s;
  }
  .creep-name-input:focus {
    outline: none;
    border-bottom-color: #ec3a3c;
  }
  .creep-name-input::placeholder {
    color: rgba(255, 255, 255, 0.32);
  }
  .field-err {
    margin-top: 8px;
    font-size: 12px;
    color: #ec3a3c;
  }
  .class-fieldset {
    border: none;
    padding: 10px 0;
    margin: 0;
  }
  .class-fieldset legend {
    width: 100%;
    text-align: center;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.6);
    margin-bottom: 14px;
  }
  .class-fieldset.dimmed legend {
    opacity: 0.35;
  }
  .class-cards {
    display: flex;
    justify-content: center;
    gap: 16px;
    flex-wrap: wrap;
  }
  /* Exact official 180x85 crimson-outlined class selection buttons */
  .btn-creep {
    width: 180px;
    height: 85px;
    border-radius: 5px;
    border: 1px solid rgba(236, 58, 60, 0.35);
    background: transparent;
    color: #ec3a3c;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 1px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 7px;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, opacity 0.15s;
  }
  .btn-creep:hover:not(:disabled) {
    background: rgba(236, 58, 60, 0.09);
    border-color: rgba(236, 58, 60, 0.7);
  }
  .btn-creep:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }
  .btn-operator .cls-svg { width: 29px; height: 31px; }
  .btn-commander .cls-svg { width: 35px; height: 36px; }
  .btn-executor .cls-svg { width: 24px; height: 26px; }
  .class-hints {
    margin: 22px auto 0;
    max-width: 500px;
    min-height: 44px;
    font-size: 13px;
    color: rgba(200, 200, 200, 0.65);
    line-height: 1.5;
  }
  .class-hints p {
    margin: 0;
  }

  /* Creep Cards List (._creep) */
  .creeps-stack {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .creep-row-card {
    position: relative;
    width: 100%;
    border-radius: 3px;
    background-color: rgba(29, 32, 39, 0.96);
    box-shadow: 0 3px 5px -3px rgba(0, 0, 0, 0.5);
  }
  .creep-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 18px;
  }
  .ct-left,
  .ct-right {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .ct-icon {
    width: 30px;
    height: 32px;
    flex-shrink: 0;
  }
  .ct-name {
    margin: 0;
    font-size: 14px;
    font-weight: 500;
    color: #d8d8d8;
    white-space: nowrap;
  }
  .ct-level {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 10px;
    background: rgba(204, 61, 62, 0.16);
    border: 1px solid rgba(204, 61, 62, 0.42);
    color: #ff9a9b;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .inline-name-input {
    width: 160px;
    background: #14161b;
    border: 1px solid #5973ff;
    border-radius: 2px;
    color: #fff;
    padding: 3px 7px;
    font-size: 13px;
  }
  .ico-edit {
    background: none;
    border: none;
    color: #6c82ff;
    opacity: 0.5;
    cursor: pointer;
    font-size: 13px;
    padding: 2px 4px;
  }
  .ico-edit:hover {
    opacity: 1;
  }
  .ct-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: rgba(200, 200, 200, 0.5);
    white-space: nowrap;
  }
  .ct-status b {
    color: #ffd180;
    font-weight: 500;
  }
  .creep-char {
    font-size: 11.5px;
    color: #c8c8c8;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .ct-actions {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-left: 8px;
  }
  /* Exact official pill outline Upgrade button */
  .btn-upgrade-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 22px;
    width: 64px;
    background: transparent;
    border: 1px solid rgba(89, 115, 255, 0.4);
    border-radius: 11px;
    color: #5973ff;
    font-size: 11px;
    cursor: pointer;
    transition: all 0.2s;
  }
  .btn-upgrade-pill:hover {
    color: #6c82ff;
    border-color: rgba(108, 130, 255, 0.7);
    text-shadow: 0 0 18px #6c82ff;
  }
  .btn-delete-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 22px;
    padding: 0 10px;
    background: transparent;
    border: 1px solid rgba(236, 58, 60, 0.35);
    border-radius: 11px;
    color: #d96b6d;
    font-size: 11px;
    cursor: pointer;
    transition: all 0.2s;
  }
  .btn-delete-pill:hover {
    color: #fff;
    background: rgba(236, 58, 60, 0.25);
    border-color: rgba(236, 58, 60, 0.75);
  }
  .btn-delete-pill.spawned-locked {
    opacity: 0.45;
    border-color: rgba(255, 255, 255, 0.14);
    color: #888;
  }
  .btn-delete-pill.spawned-locked:hover {
    opacity: 0.8;
    background: rgba(255, 255, 255, 0.05);
    color: #ccc;
    border-color: rgba(255, 255, 255, 0.28);
  }

  /* Inline confirmation overlays (official ._confirm) */
  .card-confirm {
    position: absolute;
    inset: 0;
    z-index: 20;
    background: rgba(24, 26, 33, 0.96);
    border: 1px solid rgba(236, 58, 60, 0.3);
    border-radius: 3px;
    padding: 12px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .card-confirm.cancel-del {
    border-color: rgba(255, 183, 77, 0.35);
  }
  .cc-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 13px;
    color: #ddd;
  }
  .cc-text span {
    font-size: 12px;
    color: rgba(200, 200, 200, 0.65);
  }
  .del-timer {
    font-size: 16px;
    color: #ec3a3c;
    font-variant-numeric: tabular-nums;
  }
  .inline-confirm {
    margin: 8px 0 14px;
    padding: 10px 18px;
    border-radius: 3px;
    background: rgba(29, 32, 39, 0.95);
    border: 1px solid rgba(89, 115, 255, 0.35);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
  }
  .ic-btns {
    display: flex;
    gap: 10px;
    flex-shrink: 0;
  }
  .btn-primary-sm {
    min-width: 68px;
    height: 30px;
    padding: 0 14px;
    border: none;
    border-radius: 3px;
    background: #5973ff;
    color: #fff;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .btn-primary-sm:hover:not(:disabled) {
    background: #6c82ff;
  }
  .btn-ghost-sm {
    min-width: 68px;
    height: 30px;
    padding: 0 14px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 3px;
    background: transparent;
    color: #ccc;
    font-size: 12px;
    cursor: pointer;
  }
  .btn-ghost-sm:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }

  /* Learned Powers Row in List */
  .creep-powers-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    padding: 6px 14px 12px;
    border-top: 1px solid rgba(255, 255, 255, 0.04);
  }
  .creep-powers-row.compact {
    justify-content: flex-start;
    padding: 2px 14px 6px;
    gap: 2px;
  }

  /* Tool Creep Header & Powers Grid */
  .tool-creep-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 18px;
    margin-bottom: 12px;
  }
  .tc-left,
  .tc-right {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .tc-icon-lg {
    width: 44px;
    height: 46px;
  }
  .tc-name {
    font-size: 16px;
    font-weight: 600;
    color: #fff;
  }
  .tc-class {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: #ec3a3c;
  }
  .tc-delta {
    font-size: 12px;
    color: #82e09b;
    font-weight: 500;
  }
  .tool-powers-grid {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    padding: 8px 6px 16px;
    transition: opacity 0.2s, filter 0.2s;
  }
  .tool-powers-grid.blurred {
    opacity: 0.15;
    pointer-events: none;
  }

  /* Exact official app-power circular tile (135px wide + 5-segment crimson ring) */
  .app-power {
    position: relative;
    width: 135px;
    min-width: 135px;
    margin: 0 0 22px;
    padding: 0;
    border: none;
    background: transparent;
    font: inherit;
    display: flex;
    flex-direction: column;
    align-items: center;
    cursor: pointer;
    user-select: none;
  }
  .app-power.readonly {
    cursor: default;
    margin-bottom: 10px;
  }
  .app-power.compact {
    width: 42px;
    min-width: 42px;
    margin: 0 2px;
  }
  .pwr-icon-box {
    position: relative;
    width: 60px;
    height: 60px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .app-power.compact .pwr-icon-box {
    transform: scale(0.62);
    margin: -9px 0;
  }
  .pwr-img {
    width: 48px;
    height: 48px;
    object-fit: contain;
    opacity: 0.5;
    filter: grayscale(100%);
    transition: opacity 0.2s, filter 0.2s;
  }
  .app-power.selected .pwr-img {
    opacity: 1;
    filter: none;
  }
  .pwr-lock {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 14px;
    height: 14px;
    opacity: 0.65;
    z-index: 3;
  }
  .pwr-ring {
    position: absolute;
    inset: 0;
    width: 60px;
    height: 60px;
    opacity: 0;
    pointer-events: none;
  }
  .app-power.selected .pwr-ring {
    opacity: 0.9;
  }
  .pwr-ring path {
    fill: none;
    stroke: #ec3a3c;
    stroke-width: 2.2px;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.2;
  }
  .pwr-ring path.lit {
    opacity: 1;
  }

  /* Hover states matching official power.component.less */
  .pwr-glow {
    position: absolute;
    top: 30px;
    left: 50%;
    width: 0;
    height: 0;
    opacity: 0;
    box-shadow: 0 0 85px 12px #ec3a3c;
    transition: opacity 0.25s;
    pointer-events: none;
  }
  .app-power:not(.readonly):hover .pwr-glow {
    opacity: 0.95;
  }
  .pwr-plus {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: rgba(24, 25, 29, 0.55);
    color: #fff;
    font-size: 26px;
    font-weight: 300;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transition: opacity 0.2s;
    z-index: 4;
  }
  .app-power:not(.readonly).available:hover .pwr-plus {
    opacity: 1;
  }
  .pwr-req {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: rgba(24, 25, 29, 0.78);
    color: #ec3a3c;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transition: opacity 0.2s;
    z-index: 4;
    text-align: center;
    padding: 4px;
  }
  .app-power:not(.readonly):not(.available):hover .pwr-req {
    opacity: 1;
  }
  .req-num {
    font-size: 18px;
    font-weight: 700;
    line-height: 1.1;
  }
  .req-lbl {
    font-size: 9px;
    line-height: 1.1;
  }

  .pwr-name {
    margin-top: 6px;
    font-size: 11px;
    font-weight: 600;
    color: #c8c8c8;
    opacity: 0.6;
    text-align: center;
    letter-spacing: 0.2px;
  }
  .app-power.selected .pwr-name,
  .app-power:hover .pwr-name {
    opacity: 1;
  }
  .pwr-lvl {
    margin-top: 2px;
    min-height: 15px;
    font-size: 11.5px;
    color: #ce9292;
    opacity: 0.8;
  }

  /* Official app-power-info floating popover */
  .power-info-pop {
    position: absolute;
    top: calc(100% + 4px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 80;
    width: 280px;
    padding: 12px 14px;
    background: #14161b;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 4px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.75);
    text-align: left;
    pointer-events: none;
  }
  .pi-head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    font-weight: 700;
    margin-bottom: 5px;
  }
  .pi-name { color: #eee; }
  .pi-lvl { color: #ec3a3c; }
  .pi-lock { width: 12px; height: 12px; opacity: 0.6; }
  .pi-desc {
    font-size: 12px;
    color: #c8c8c8;
    line-height: 1.45;
  }
  .pi-desc b {
    color: rgba(200, 200, 200, 0.38);
    font-weight: 500;
  }
  .pi-desc b.cur {
    color: #ec3a3c;
    font-weight: 700;
  }
  .pi-desc .sl,
  .pi-req .sl {
    color: rgba(200, 200, 200, 0.35);
  }
  .pi-specs {
    margin-top: 6px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 11px;
    color: rgba(200, 200, 200, 0.55);
  }
  .pi-specs em {
    font-style: normal;
    color: #ddd;
  }
  .pi-req {
    margin-top: 6px;
    padding-top: 5px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 11px;
    color: rgba(200, 200, 200, 0.55);
  }
  .pi-req b {
    margin-left: 3px;
    color: rgba(200, 200, 200, 0.38);
    font-weight: 500;
  }
  .pi-req b.next {
    color: #ec3a3c;
    font-weight: 700;
  }

  /* Official Save Confirmation Overlay */
  .save-overlay {
    position: absolute;
    inset: 120px 0 0 0;
    z-index: 40;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .save-box {
    max-width: 420px;
    width: 100%;
    padding: 26px 28px;
    background: rgba(24, 25, 29, 0.96);
    border: 1px solid rgba(236, 58, 60, 0.25);
    border-radius: 6px;
    box-shadow: 0 12px 44px rgba(0, 0, 0, 0.75);
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  .save-icon {
    width: 64px;
    height: 68px;
    margin-bottom: 4px;
  }
  .save-name {
    font-size: 19px;
    font-weight: 600;
    color: #e0e0e0;
  }
  .save-lvl {
    font-size: 13px;
    color: #aeb0be;
  }
  .save-warn {
    font-size: 12.5px;
    font-weight: 600;
    color: #ddd;
    margin-top: 4px;
  }
  .save-prompt {
    font-size: 12.5px;
    color: #aaa;
  }
  .save-prompt b {
    color: #fff;
  }
  .save-btns {
    display: flex;
    gap: 16px;
    margin-top: 12px;
  }

  .tool-err,
  .err-box {
    width: 100%;
    padding: 10px 14px;
    margin-bottom: 12px;
    border-radius: 3px;
    background: rgba(236, 58, 60, 0.14);
    border-left: 3px solid #ec3a3c;
    color: #ff9e9e;
    font-size: 13px;
    text-align: left;
  }
  .loading-msg {
    padding: 40px 0;
    color: rgba(255, 255, 255, 0.45);
    font-size: 14px;
  }

  /* Experimentation modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 200;
    background: rgba(0, 0, 0, 0.7);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .modal-box {
    max-width: 420px;
    width: 100%;
    background: #1d2027;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    padding: 22px 24px;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.7);
  }
  .modal-box h3 {
    margin: 0 0 10px;
    font-size: 17px;
    font-weight: 500;
    color: #fff;
  }
  .modal-box p {
    margin: 0 0 18px;
    font-size: 13px;
    line-height: 1.55;
    color: #bbb;
  }
  .modal-btns {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }

  /* ================= Power Creep Skill Presets & Simulator ================= */
  .nocreeps-cta {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .btn-sim-hero {
    height: 38px;
    padding: 0 18px;
    border-radius: 2px;
    border: 1px solid rgba(92, 168, 255, 0.45);
    background: rgba(89, 115, 255, 0.12);
    color: #9ec5ff;
    font-size: 13.5px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }
  .btn-sim-hero:hover {
    background: rgba(89, 115, 255, 0.24);
    border-color: rgba(120, 185, 255, 0.8);
    color: #fff;
  }
  .preset-hub-btn {
    border-color: rgba(92, 168, 255, 0.35);
    color: #9ec5ff;
  }
  .preset-hub-btn:hover {
    border-color: rgba(92, 168, 255, 0.75);
    background: rgba(89, 115, 255, 0.15);
  }
  .presets-subtitle {
    margin: 8px auto 0;
    max-width: 620px;
    font-size: 12.5px;
    color: rgba(200, 200, 200, 0.6);
    line-height: 1.45;
  }
  .header-back-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .back-dot {
    color: rgba(255, 255, 255, 0.28);
  }
  .sim-pill-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 10px;
    background: rgba(77, 171, 247, 0.14);
    border: 1px solid rgba(77, 171, 247, 0.42);
    color: #82c8ff;
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.4px;
  }
  .sim-req-gpl {
    margin-left: 6px;
    color: rgba(234, 237, 255, 0.45);
    font-size: 11px;
  }
  .btn-save.accent {
    background: linear-gradient(180deg, #3c9d72 0%, #2b7a57 100%);
  }
  .btn-save.accent:hover:not(:disabled) {
    background: linear-gradient(180deg, #47b483 0%, #328e65 100%);
    box-shadow: 0 0 14px rgba(71, 180, 131, 0.45);
  }

  /* Preset Assistant Bar inside Tool */
  .preset-bar {
    width: 100%;
    margin: 0 0 14px;
    padding: 10px 14px;
    border-radius: 4px;
    background: rgba(25, 28, 36, 0.92);
    border: 1px solid rgba(92, 168, 255, 0.22);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pb-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .pb-left,
  .pb-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .pb-label {
    font-size: 12px;
    color: rgba(200, 210, 235, 0.72);
    font-weight: 500;
  }
  .preset-select {
    height: 26px;
    max-width: 240px;
    padding: 0 8px;
    border-radius: 3px;
    background: #14161c;
    border: 1px solid rgba(174, 176, 190, 0.22);
    color: #e4e7f2;
    font-size: 12px;
    cursor: pointer;
  }
  .preset-select:focus {
    outline: none;
    border-color: #5973ff;
  }
  .preset-select.compact {
    height: 24px;
    max-width: 185px;
    font-size: 11.5px;
  }
  .preset-select.mini {
    height: 22px;
    max-width: 145px;
    font-size: 11px;
    color: rgba(220, 224, 240, 0.78);
  }
  .pb-chip-btn {
    height: 24px;
    padding: 0 10px;
    border-radius: 12px;
    border: 1px solid rgba(92, 168, 255, 0.38);
    background: rgba(89, 115, 255, 0.14);
    color: #9ec5ff;
    font-size: 11px;
    cursor: pointer;
    transition: all 0.15s;
  }
  .pb-chip-btn:hover {
    background: rgba(89, 115, 255, 0.26);
    border-color: rgba(120, 185, 255, 0.75);
    color: #fff;
  }
  .pb-chip-btn.ghost {
    border-color: rgba(255, 255, 255, 0.14);
    background: transparent;
    color: rgba(220, 224, 240, 0.7);
  }
  .pb-chip-btn.ghost:hover {
    border-color: rgba(255, 255, 255, 0.3);
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }
  .pb-status {
    padding: 2px 9px;
    border-radius: 10px;
    background: rgba(92, 168, 255, 0.14);
    border: 1px solid rgba(92, 168, 255, 0.32);
    color: #9ec5ff;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .pb-status.done {
    background: rgba(74, 194, 128, 0.14);
    border-color: rgba(74, 194, 128, 0.42);
    color: #7ee2a8;
  }
  .pb-act-btn {
    height: 25px;
    padding: 0 11px;
    border-radius: 12px;
    border: 1px solid rgba(92, 168, 255, 0.48);
    background: rgba(89, 115, 255, 0.18);
    color: #d6e4ff;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s;
  }
  .pb-act-btn:hover:not(:disabled) {
    background: rgba(89, 115, 255, 0.34);
    color: #fff;
  }
  .pb-act-btn.primary {
    border-color: transparent;
    background: #5973ff;
    color: #fff;
  }
  .pb-act-btn.primary:hover:not(:disabled) {
    background: #6c82ff;
    box-shadow: 0 0 12px rgba(89, 115, 255, 0.45);
  }
  .pb-act-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .pb-roadmap {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.05);
    font-size: 11px;
  }
  .pbr-lbl {
    color: rgba(200, 206, 224, 0.55);
    white-space: nowrap;
  }
  .pbr-chips {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .pbr-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: rgba(200, 206, 224, 0.58);
  }
  .pbr-chip.ready {
    background: rgba(89, 115, 255, 0.16);
    border-color: rgba(92, 168, 255, 0.45);
    color: #d6e6ff;
  }
  .pbr-chip img {
    width: 13px;
    height: 13px;
    object-fit: contain;
  }
  .pbr-chip b {
    color: #82c8ff;
    font-weight: 600;
  }
  .pbr-more {
    color: rgba(200, 206, 224, 0.5);
    padding: 0 4px;
  }
  .pbr-warn {
    color: #f3c46b;
    font-size: 11px;
    margin-left: auto;
  }

  /* Power Tile Preset Target Overlay */
  .app-power.has-target .pwr-ring {
    opacity: 0.92;
  }
  .app-power.has-target:not(.selected) .pwr-img {
    opacity: 0.78;
    filter: grayscale(35%);
  }
  .pwr-ring path.preset-target {
    stroke: #5ca8ff;
    opacity: 0.88;
  }
  .pwr-icon-box.next-glow {
    border-radius: 50%;
    box-shadow: 0 0 0 2px rgba(92, 168, 255, 0.55), 0 0 16px rgba(89, 115, 255, 0.45);
  }
  .pwr-next-tag {
    position: absolute;
    top: -6px;
    left: -10px;
    z-index: 6;
    padding: 1px 5px;
    border-radius: 8px;
    background: #5973ff;
    color: #fff;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.3px;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5);
    pointer-events: none;
  }
  .lvl-target,
  .lvl-arrow {
    color: #7cc0ff;
    font-weight: 500;
  }
  .lvl-done {
    color: #7ee2a8;
    font-weight: 700;
  }
  .lvl-over {
    color: #f3c46b;
    font-size: 10.5px;
  }
  .pi-target {
    margin-left: auto;
    color: #7cc0ff;
    font-size: 11px;
    font-weight: 500;
  }

  /* Presets Hub Cards */
  .presets-empty {
    margin-top: 30px;
    padding: 40px 24px;
    border-radius: 4px;
    background: rgba(29, 32, 39, 0.9);
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
  }
  .presets-empty p {
    margin: 0;
    color: rgba(200, 200, 200, 0.72);
    font-size: 13.5px;
  }
  .preset-title-col {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .preset-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .preset-desc {
    font-size: 11.5px;
    color: rgba(200, 205, 220, 0.55);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 480px;
  }
  .preset-gpl-tag {
    font-size: 11px;
    color: rgba(200, 205, 220, 0.58);
  }
  .preset-bound-tag {
    padding: 1px 7px;
    border-radius: 10px;
    background: rgba(89, 115, 255, 0.16);
    border: 1px solid rgba(92, 168, 255, 0.36);
    color: #9ec5ff;
    font-size: 10.5px;
  }
  .btn-upgrade-pill.wide {
    width: auto;
    padding: 0 11px;
  }
  .btn-ghost-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 22px;
    padding: 0 10px;
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 11px;
    color: rgba(220, 224, 240, 0.75);
    font-size: 11px;
    cursor: pointer;
    transition: all 0.15s;
  }
  .btn-ghost-pill:hover {
    color: #fff;
    border-color: rgba(255, 255, 255, 0.42);
    background: rgba(255, 255, 255, 0.06);
  }
  .btn-quick-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 22px;
    padding: 0 10px;
    border-radius: 11px;
    border: 1px solid rgba(74, 194, 128, 0.45);
    background: rgba(74, 194, 128, 0.14);
    color: #8ee8b3;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s;
  }
  .btn-quick-pill:hover {
    background: rgba(74, 194, 128, 0.28);
    color: #fff;
  }
  .btn-quick-pill.primary {
    border-color: transparent;
    background: #358e64;
    color: #fff;
  }
  .btn-quick-pill.primary:hover {
    background: #40a877;
    box-shadow: 0 0 10px rgba(64, 168, 119, 0.4);
  }

  /* List Card Preset Progress Strip */
  .creep-preset-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 6px 18px;
    background: rgba(20, 23, 31, 0.75);
    border-top: 1px solid rgba(92, 168, 255, 0.12);
    font-size: 11.5px;
  }
  .cps-left,
  .cps-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .cps-tag {
    padding: 1px 8px;
    border-radius: 9px;
    background: rgba(89, 115, 255, 0.16);
    border: 1px solid rgba(92, 168, 255, 0.36);
    color: #a6cbff;
    font-size: 11px;
    font-weight: 500;
  }
  .cps-prog {
    color: #d6deef;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }
  .cps-done {
    color: #7ee2a8;
    font-weight: 600;
  }
  .cps-next {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: rgba(200, 208, 228, 0.65);
  }
  .cps-next img {
    width: 14px;
    height: 14px;
    object-fit: contain;
  }
  .cps-next b {
    color: #e6eeff;
    font-weight: 500;
  }
  .cps-warn {
    color: #f3c46b;
    font-size: 11px;
  }
  .cps-muted {
    color: rgba(200, 200, 200, 0.45);
    font-size: 11px;
  }
  .card-confirm.quick-up-confirm {
    border-color: rgba(74, 194, 128, 0.45);
  }
  .qc-summary {
    color: #9ed9b6;
  }

  /* Simulator Metadata & Timeline */
  .sim-meta-bar {
    background: rgba(29, 32, 39, 0.72);
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 0.06);
  }
  .sim-inputs {
    flex: 1;
    min-width: 0;
  }
  .sim-name-stack {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }
  .sim-name-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .sim-name-input {
    width: 240px;
    max-width: 100%;
    background: #14161c;
    border: 1px solid rgba(174, 176, 190, 0.24);
    border-radius: 3px;
    padding: 4px 9px;
    color: #fff;
    font-size: 14px;
    font-weight: 600;
  }
  .sim-name-input:focus,
  .sim-desc-input:focus {
    outline: none;
    border-color: #5973ff;
  }
  .sim-desc-input {
    width: 420px;
    max-width: 100%;
    background: transparent;
    border: none;
    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
    padding: 2px 2px 3px;
    color: rgba(220, 224, 240, 0.8);
    font-size: 12px;
  }
  .sim-desc-input::placeholder {
    color: rgba(200, 205, 220, 0.32);
  }
  .sim-timeline-box {
    width: 100%;
    margin: 0 0 14px;
    padding: 10px 14px;
    border-radius: 4px;
    background: rgba(25, 28, 36, 0.9);
    border: 1px solid rgba(255, 255, 255, 0.07);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .sim-tl-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .sim-tl-title {
    font-size: 12px;
    font-weight: 600;
    color: #d6dcf0;
  }
  .sim-scrubber {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .sim-scrub-lbl {
    font-size: 11.5px;
    color: #82c8ff;
    font-variant-numeric: tabular-nums;
    min-width: 105px;
    text-align: right;
  }
  .sim-scrubber input[type='range'] {
    width: 160px;
    accent-color: #5973ff;
    cursor: pointer;
  }
  .sim-preview-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 10px;
    border-radius: 3px;
    background: rgba(77, 171, 247, 0.12);
    border: 1px solid rgba(77, 171, 247, 0.35);
    color: #b4dcff;
    font-size: 12px;
  }
  .sim-order-empty {
    font-size: 12px;
    color: rgba(200, 205, 220, 0.45);
    padding: 4px 0;
  }
  .sim-steps-strip {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .sim-step-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 6px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: rgba(200, 205, 220, 0.45);
    font-size: 10.5px;
    cursor: pointer;
    transition: all 0.12s;
  }
  .sim-step-chip.active {
    background: rgba(204, 61, 62, 0.16);
    border-color: rgba(236, 58, 60, 0.38);
    color: #f0d8d8;
  }
  .sim-step-chip.current {
    border-color: #5ca8ff;
    box-shadow: 0 0 8px rgba(92, 168, 255, 0.45);
  }
  .sim-step-chip:hover {
    border-color: rgba(92, 168, 255, 0.7);
    color: #fff;
  }
  .sim-step-chip img {
    width: 14px;
    height: 14px;
    object-fit: contain;
  }
  .sc-num {
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }
  .sc-lvl {
    color: #ff9c9d;
    font-weight: 700;
  }
  .sim-hint-line {
    font-size: 11px;
    color: rgba(200, 205, 220, 0.48);
  }

  /* Mobile Phone Layout & Sticky Power Action Bar */
  .mobile-skill-hint {
    font-size: 11.5px;
    color: #96a4cc;
    text-align: center;
    margin: 4px 0 8px;
  }
  .app-power.mobile-picked {
    outline: 2px solid #5973ff;
    outline-offset: 2px;
    border-radius: 10px;
  }
  .mobile-power-bar {
    position: fixed;
    left: 8px;
    right: 8px;
    bottom: calc(var(--sab) + 8px);
    background: rgba(24, 27, 36, 0.96);
    border: 1px solid rgba(121, 134, 203, 0.55);
    border-radius: 14px;
    padding: 10px 12px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.72);
    z-index: 180;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .mpb-head {
    display: flex;
    align-items: flex-start;
    gap: 10px;
  }
  .mpb-ico {
    width: 32px;
    height: 32px;
    object-fit: contain;
    flex-shrink: 0;
  }
  .mpb-meta {
    flex: 1;
    min-width: 0;
  }
  .mpb-name {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 700;
    color: #fff;
  }
  .mpb-lvl {
    padding: 1px 6px;
    border-radius: 8px;
    background: rgba(236, 58, 60, 0.2);
    color: #ff9c9d;
    font-size: 11px;
  }
  .mpb-desc {
    margin-top: 3px;
    font-size: 11.5px;
    line-height: 1.4;
    color: #b4bcd4;
    max-height: 48px;
    overflow-y: auto;
  }
  .mpb-x {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    border: none;
    background: rgba(255, 255, 255, 0.08);
    color: #ccc;
    cursor: pointer;
    flex-shrink: 0;
  }
  .mpb-actions {
    display: flex;
    gap: 8px;
  }
  .mpb-act {
    flex: 1;
    height: 38px;
    border-radius: 9px;
    border: 1px solid transparent;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .mpb-act.plus {
    background: #3f51b5;
    border-color: #6c82ff;
    color: #fff;
  }
  .mpb-act.minus {
    background: rgba(220, 60, 60, 0.22);
    border-color: rgba(236, 58, 60, 0.45);
    color: #ffabab;
  }
  .mpb-act:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  :global(html.is-mobile) .power-shell {
    width: 100%;
    max-width: 100%;
    padding: 8px 8px calc(var(--sab) + 120px);
  }
  :global(html.is-mobile) .power-header {
    margin-bottom: 8px;
  }
  :global(html.is-mobile) .power-header .back-link {
    font-size: 11px;
    margin-bottom: 2px;
  }
  :global(html.is-mobile) .power-header h2 {
    font-size: 18px;
    margin: 2px 0;
  }
  :global(html.is-mobile) .presets-subtitle {
    font-size: 11.5px;
    margin-top: 2px;
  }
  :global(html.is-mobile) .level-tool-pill {
    height: auto;
    border-radius: 10px;
    padding: 8px 10px;
    margin-bottom: 8px;
    flex-wrap: wrap;
    gap: 6px;
  }
  :global(html.is-mobile) .lt-left,
  :global(html.is-mobile) .lt-right {
    flex-wrap: wrap;
    gap: 6px;
  }
  :global(html.is-mobile) .lt-sep {
    display: none;
  }
  :global(html.is-mobile) .creep-row-card {
    border-radius: 8px;
    overflow: hidden;
  }
  :global(html.is-mobile) .creep-top,
  :global(html.is-mobile) .tool-creep-bar {
    flex-direction: column;
    align-items: flex-start;
    padding: 8px 10px;
    gap: 6px;
  }
  :global(html.is-mobile) .ct-right,
  :global(html.is-mobile) .tc-right {
    width: 100%;
    flex-wrap: wrap;
    justify-content: flex-start;
    gap: 6px;
  }
  :global(html.is-mobile) .creep-powers-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px 2px;
    padding: 6px 6px 8px;
    justify-items: center;
  }
  :global(html.is-mobile) .creep-powers-row.compact {
    display: flex;
    padding: 4px 8px 6px;
  }
  :global(html.is-mobile) .tool-powers-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px 3px;
    padding: 4px 2px 12px;
    justify-items: center;
  }
  :global(html.is-mobile) .app-power:not(.compact) {
    width: 100%;
    min-width: 0;
    margin: 0 0 4px;
  }
  :global(html.is-mobile) .app-power:not(.compact) .pwr-icon-box,
  :global(html.is-mobile) .app-power:not(.compact) .pwr-ring {
    width: 46px;
    height: 46px;
  }
  :global(html.is-mobile) .app-power:not(.compact) .pwr-img {
    width: 34px;
    height: 34px;
  }
  :global(html.is-mobile) .app-power:not(.compact) .pwr-name {
    font-size: 9.5px;
    line-height: 1.2;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-top: 4px;
  }
  :global(html.is-mobile) .app-power:not(.compact) .pwr-lvl {
    font-size: 9.5px;
  }
  :global(html.is-mobile) .sim-name-input,
  :global(html.is-mobile) .sim-desc-input {
    width: 100%;
  }
  :global(html.is-mobile) .preset-desc {
    max-width: 100%;
  }
  :global(html.is-mobile) .pb-row {
    flex-direction: column;
    align-items: flex-start;
  }
</style>
