<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import { EditorState, Prec } from '@codemirror/state';
  import {
    EditorView,
    keymap,
    lineNumbers,
    highlightActiveLine,
    highlightActiveLineGutter,
    highlightSpecialChars,
    drawSelection,
    dropCursor,
  } from '@codemirror/view';
  import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
  import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from '@codemirror/language';
  import { javascript, javascriptLanguage } from '@codemirror/lang-javascript';
  import {
    autocompletion,
    closeBrackets,
    closeBracketsKeymap,
    completionKeymap,
  } from '@codemirror/autocomplete';
  import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import { screepsCompletionSource, screepsThemeExtension } from './screepsAutocomplete';

  interface Props {
    active?: boolean;
  }
  let { active = true }: Props = $props();

  type ModuleValue = string | { binary: string };

  interface BranchInfo {
    branch: string;
    activeWorld?: boolean;
    activeSim?: boolean;
  }

  let branches = $state<BranchInfo[]>([]);
  let currentBranch = $state('');
  let showBranches = $state(false);
  let loading = $state(false);
  let committing = $state(false);
  let loadError = $state('');

  let savedModules = $state<Record<string, ModuleValue>>({});
  let workingModules = $state<Record<string, ModuleValue>>({});
  let currentModule = $state('main');

  // Module creation / deletion confirmation
  let newModuleName = $state('');
  let confirmDeleteModule = $state<string | null>(null);

  // Branch management inline forms
  let cloneFormOpen = $state(false);
  let cloneSourceBranch = $state('');
  let cloneNewName = $state('');
  let branchBusy = $state(false);
  let confirmDeleteBranch = $state<string | null>(null);
  let confirmSwitchBranch = $state<string | null>(null);
  let confirmReloadDirty = $state(false);

  // Remote code update banner
  let remoteUpdatePending = $state<{ modules: Record<string, ModuleValue> | null; timestamp: number } | null>(null);
  let lastCommitHash = '';
  let loadedServerId = '';

  // CodeMirror instance & per-module state cache
  let editorHost: HTMLDivElement | null = $state(null);
  let editorView: EditorView | null = null;
  const editorStates = new Map<string, EditorState>();
  let suppressDocListener = false;

  // Drag-over highlight for binary module upload
  let binaryDragOver = $state(false);

  function isBinaryModule(val: ModuleValue | undefined): val is { binary: string } {
    return typeof val === 'object' && val !== null && 'binary' in val;
  }

  function modulesEqual(a: ModuleValue | undefined, b: ModuleValue | undefined): boolean {
    if (a === b) return true;
    if (isBinaryModule(a) && isBinaryModule(b)) return a.binary === b.binary;
    return false;
  }

  function cloneModulesMap(src: Record<string, any> | undefined | null): Record<string, ModuleValue> {
    const out: Record<string, ModuleValue> = {};
    if (!src || typeof src !== 'object') return out;
    for (const [k, v] of Object.entries(src)) {
      if (v && typeof v === 'object' && typeof v.binary === 'string') {
        out[k] = { binary: v.binary };
      } else if (typeof v === 'string') {
        out[k] = v;
      } else if (v !== undefined && v !== null) {
        out[k] = String(v);
      }
    }
    return out;
  }

  function mapsEqual(a: Record<string, ModuleValue>, b: Record<string, ModuleValue>): boolean {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!(k in b) || !modulesEqual(a[k], b[k])) return false;
    }
    return true;
  }

  let sortedModuleNames = $derived.by(() => {
    const names = Object.keys(workingModules);
    const others = names
      .filter((n) => n !== 'main')
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return names.includes('main') ? ['main', ...others] : others;
  });

  let dirtySet = $derived.by(() => {
    const set = new Set<string>();
    for (const k of Object.keys(workingModules)) {
      if (!(k in savedModules) || !modulesEqual(workingModules[k], savedModules[k])) {
        set.add(k);
      }
    }
    return set;
  });

  let deletedCount = $derived.by(() => {
    let n = 0;
    for (const k of Object.keys(savedModules)) {
      if (!(k in workingModules)) n++;
    }
    return n;
  });

  let isDirty = $derived(dirtySet.size > 0 || deletedCount > 0);
  let currentValue = $derived(workingModules[currentModule]);
  let currentIsBinary = $derived(isBinaryModule(currentValue));

  let newModuleInvalid = $derived.by(() => {
    const trimmed = newModuleName.trim().replace(/\.js$/i, '');
    if (!trimmed) return false;
    if (trimmed in workingModules) return true;
    if (/[\\/:*?"<>|]/.test(trimmed)) return true;
    return false;
  });

  function createEditorState(doc: string): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        javascript(),
        javascriptLanguage.data.of({ autocomplete: screepsCompletionSource }),
        autocompletion({ activateOnTyping: true }),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        screepsThemeExtension,
        Prec.highest(
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                commitCode();
                return true;
              },
            },
          ]),
        ),
        keymap.of([
          indentWithTab,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !suppressDocListener) {
            const mod = currentModule;
            if (mod && !isBinaryModule(workingModules[mod])) {
              workingModules[mod] = update.state.doc.toString();
            }
          }
        }),
      ],
    });
  }

  function showModuleInEditor(modName: string) {
    if (!editorView) return;
    const val = workingModules[modName];
    if (isBinaryModule(val)) return;
    const text = typeof val === 'string' ? val : '';
    let st = editorStates.get(modName);
    if (!st || st.doc.toString() !== text) {
      st = createEditorState(text);
      editorStates.set(modName, st);
    }
    suppressDocListener = true;
    editorView.setState(st);
    suppressDocListener = false;
  }

  function selectModule(modName: string) {
    if (modName === currentModule) return;
    // Save current editor state before switching
    if (editorView && currentModule && !isBinaryModule(workingModules[currentModule])) {
      editorStates.set(currentModule, editorView.state);
    }
    currentModule = modName;
    confirmDeleteModule = null;
    showModuleInEditor(modName);
  }

  function applyLoadedModules(mods: Record<string, ModuleValue>, preferredModule?: string) {
    savedModules = cloneModulesMap(mods);
    workingModules = cloneModulesMap(mods);
    editorStates.clear();
    remoteUpdatePending = null;
    confirmDeleteModule = null;
    confirmReloadDirty = false;
    const names = Object.keys(workingModules);
    if (preferredModule && preferredModule in workingModules) {
      currentModule = preferredModule;
    } else if ('main' in workingModules) {
      currentModule = 'main';
    } else {
      currentModule = names[0] || '';
    }
    if (currentModule) {
      showModuleInEditor(currentModule);
    }
  }

  async function fetchBranches(): Promise<BranchInfo[]> {
    if (!session.api) return [];
    const res = await session.api.branches();
    const list: BranchInfo[] = (res?.list || []).map((b) => ({
      branch: b.branch,
      activeWorld: !!b.activeWorld,
      activeSim: !!b.activeSim,
    }));
    branches = list;
    return list;
  }

  async function loadBranchCode(branchName?: string) {
    if (!session.api) return;
    loading = true;
    loadError = '';
    try {
      const res = await session.api.code(branchName || undefined);
      const resolvedBranch = res?.branch || branchName || 'default';
      currentBranch = resolvedBranch;
      const mods = cloneModulesMap(res?.modules);
      if (Object.keys(mods).length === 0) {
        mods.main = '';
      }
      applyLoadedModules(mods, currentModule);
    } catch (e: any) {
      loadError = String(e?.message || e);
    } finally {
      loading = false;
    }
  }

  async function initLoad() {
    if (!session.api) return;
    loading = true;
    loadError = '';
    try {
      let list: BranchInfo[] = [];
      try {
        list = await fetchBranches();
      } catch {
        list = [];
      }
      const activeBr =
        list.find((b) => b.activeWorld)?.branch ||
        list.find((b) => b.branch === 'default')?.branch ||
        list[0]?.branch ||
        'default';
      await loadBranchCode(activeBr);
    } catch (e: any) {
      loadError = String(e?.message || e);
      loading = false;
    }
  }

  async function refreshAll() {
    if (isDirty && !confirmReloadDirty) {
      confirmReloadDirty = true;
      return;
    }
    confirmReloadDirty = false;
    try {
      await fetchBranches();
      await loadBranchCode(currentBranch || undefined);
      ui.showToast(t('panel.script.toastReloaded', { branch: currentBranch }));
    } catch (e: any) {
      ui.showToast(t('panel.script.toastReloadFailed', { error: e?.message || e }), 'error');
    }
  }

  async function commitCode() {
    if (!session.api || !currentBranch || !isDirty || committing) return;
    committing = true;
    const hash = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    lastCommitHash = hash;
    const payload = cloneModulesMap(workingModules);
    try {
      await session.api.post('user/code', {
        branch: currentBranch,
        modules: payload,
        _hash: hash,
      });
      savedModules = cloneModulesMap(payload);
      remoteUpdatePending = null;
      confirmReloadDirty = false;
      ui.showToast(t('panel.script.toastCommitted', { branch: currentBranch }));
    } catch (e: any) {
      lastCommitHash = '';
      ui.showToast(t('panel.script.toastCommitFailed', { error: e?.message || e }), 'error');
    } finally {
      committing = false;
    }
  }

  function revertCode() {
    if (!isDirty || committing) return;
    applyLoadedModules(savedModules, currentModule);
    ui.showToast(t('panel.script.toastReverted'));
  }

  function addNewModule(e: Event) {
    e.preventDefault();
    const cleaned = newModuleName.trim().replace(/\.js$/i, '');
    if (!cleaned || cleaned in workingModules || /[\\/:*?"<>|]/.test(cleaned)) return;
    if (editorView && currentModule && !isBinaryModule(workingModules[currentModule])) {
      editorStates.set(currentModule, editorView.state);
    }
    workingModules[cleaned] = '';
    newModuleName = '';
    currentModule = cleaned;
    showModuleInEditor(cleaned);
    editorView?.focus();
  }

  function deleteModule(modName: string) {
    if (modName === 'main') return;
    delete workingModules[modName];
    editorStates.delete(modName);
    confirmDeleteModule = null;
    if (currentModule === modName) {
      const next = 'main' in workingModules ? 'main' : Object.keys(workingModules)[0] || '';
      currentModule = next;
      if (next) showModuleInEditor(next);
    }
  }

  // Branch actions
  function requestSwitchBranch(name: string) {
    if (name === currentBranch) {
      showBranches = false;
      return;
    }
    if (isDirty) {
      confirmSwitchBranch = name;
      return;
    }
    performSwitchBranch(name);
  }

  async function performSwitchBranch(name: string) {
    confirmSwitchBranch = null;
    showBranches = false;
    await loadBranchCode(name);
  }

  async function setActiveWorldBranch(name: string) {
    if (!session.api || branchBusy) return;
    branchBusy = true;
    try {
      await session.api.setActiveBranch(name, 'activeWorld');
      branches = branches.map((b) => ({ ...b, activeWorld: b.branch === name }));
      ui.showToast(t('panel.script.toastActiveSet', { branch: name }));
    } catch (e: any) {
      ui.showToast(t('panel.script.toastActiveFailed', { error: e?.message || e }), 'error');
    } finally {
      branchBusy = false;
    }
  }

  function openCloneForm(sourceBranch: string) {
    showBranches = true;
    cloneFormOpen = true;
    cloneSourceBranch = sourceBranch;
    cloneNewName = sourceBranch ? `${sourceBranch}-copy` : 'new-branch';
  }

  async function submitCloneBranch(e: Event) {
    e.preventDefault();
    if (!session.api || branchBusy) return;
    const target = cloneNewName.trim();
    if (!target) return;
    if (branches.some((b) => b.branch === target)) {
      ui.showToast(t('panel.script.toastBranchExists', { branch: target }), 'error');
      return;
    }
    branchBusy = true;
    try {
      if (cloneSourceBranch) {
        await session.api.cloneBranch(cloneSourceBranch, target);
      } else {
        await session.api.cloneBranch('', target, { main: 'module.exports.loop = function () {\n  \n};\n' });
      }
      await fetchBranches();
      cloneFormOpen = false;
      cloneNewName = '';
      showBranches = false;
      await loadBranchCode(target);
      ui.showToast(t('panel.script.toastBranchCreated', { branch: target }));
    } catch (e: any) {
      ui.showToast(t('panel.script.toastCloneFailed', { error: e?.message || e }), 'error');
    } finally {
      branchBusy = false;
    }
  }

  async function performDeleteBranch(name: string) {
    if (!session.api || branchBusy) return;
    branchBusy = true;
    confirmDeleteBranch = null;
    try {
      await session.api.deleteBranch(name);
      const list = await fetchBranches();
      ui.showToast(t('panel.script.toastBranchDeleted', { branch: name }));
      if (currentBranch === name) {
        const fallback = list.find((b) => b.activeWorld)?.branch || list[0]?.branch || 'default';
        await loadBranchCode(fallback);
      }
    } catch (e: any) {
      ui.showToast(t('panel.script.toastDeleteBranchFailed', { error: e?.message || e }), 'error');
    } finally {
      branchBusy = false;
    }
  }

  async function acceptRemoteReload() {
    const pending = remoteUpdatePending;
    remoteUpdatePending = null;
    if (pending?.modules) {
      applyLoadedModules(pending.modules, currentModule);
      ui.showToast(t('panel.script.toastRemoteLoaded'));
    } else {
      await loadBranchCode(currentBranch);
    }
  }

  // Binary module helpers
  function binarySizeBytes(val: { binary: string }): number {
    const b64 = val.binary || '';
    const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
  }

  function downloadBinary(modName: string, val: { binary: string }) {
    try {
      const bin = atob(val.binary);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const blob = new Blob([arr], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = modName.includes('.') ? modName : `${modName}.bin`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      ui.showToast(t('panel.script.toastBinaryDecodeFailed'), 'error');
    }
  }

  function loadBinaryFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const buf = reader.result as ArrayBuffer;
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      workingModules[currentModule] = { binary: btoa(bin) };
    };
    reader.readAsArrayBuffer(file);
  }

  function onBinaryFileInput(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) loadBinaryFile(file);
    input.value = '';
  }

  function onBinaryDrop(e: DragEvent) {
    e.preventDefault();
    binaryDragOver = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) loadBinaryFile(file);
  }

  onMount(() => {
    if (editorHost) {
      editorView = new EditorView({
        state: createEditorState(''),
        parent: editorHost,
      });
    }
    if (currentModule && !currentIsBinary) {
      showModuleInEditor(currentModule);
    }
  });

  onDestroy(() => {
    editorView?.destroy();
    editorView = null;
    editorStates.clear();
  });

  // Load branches & code when connected or server changes
  $effect(() => {
    const sid = session.server?.id || '';
    const api = session.api;
    if (api && sid && sid !== loadedServerId) {
      loadedServerId = sid;
      untrack(() => {
        initLoad();
      });
    }
  });

  // Re-measure CodeMirror when Script tab becomes visible again
  $effect(() => {
    if (active && editorView && !currentIsBinary) {
      requestAnimationFrame(() => editorView?.requestMeasure());
    }
  });

  // Subscribe to remote code updates & active branch updates
  $effect(() => {
    const socket = session.socket;
    const uid = session.userId;
    if (!socket || !uid) return;

    const unsubCode = socket.subscribe(`user:${uid}/code`, (data) => {
      if (!data) return;
      const branch = data.branch;
      if (branch && currentBranch && branch !== currentBranch) {
        // Refresh branch list in case a new branch was pushed externally
        fetchBranches().catch(() => {});
        return;
      }
      if (data.hash && data.hash === lastCommitHash) {
        return;
      }
      const incoming = data.modules ? cloneModulesMap(data.modules) : null;
      if (incoming && mapsEqual(incoming, savedModules)) {
        return;
      }
      if (!isDirty) {
        if (incoming) {
          applyLoadedModules(incoming, currentModule);
          ui.showToast(t('panel.script.toastRemoteUpdated', { branch: currentBranch }));
        } else {
          loadBranchCode(currentBranch);
        }
      } else {
        remoteUpdatePending = { modules: incoming, timestamp: data.timestamp || Date.now() };
      }
    });

    const unsubActive = socket.subscribe(`user:${uid}/set-active-branch`, (data) => {
      if (data?.activeName === 'activeWorld' && data.branch) {
        branches = branches.map((b) => ({ ...b, activeWorld: b.branch === data.branch }));
      }
    });

    return () => {
      unsubCode();
      unsubActive();
    };
  });
  function onSectionKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      commitCode();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="script" class:mobile-script={ui.isMobile} aria-label={t('panel.script.editorAria')} onkeydown={onSectionKeydown}>
  {#if ui.isMobile}
    <div class="mobile-script-bar">
      <button
        type="button"
        class="msb-branch"
        class:active={showBranches}
        onclick={() => {
          showBranches = !showBranches;
          confirmSwitchBranch = null;
          confirmDeleteBranch = null;
        }}
      >
        <span>{currentBranch || '—'}</span>
        <span>{showBranches ? '▴' : '▾'}</span>
      </button>

      <select
        class="msb-mod"
        value={currentModule}
        onchange={(e) => selectModule((e.currentTarget as HTMLSelectElement).value)}
        aria-label={t('panel.script.modulesHeader')}
      >
        {#each sortedModuleNames as name (name)}
          <option value={name}>{name}{dirtySet.has(name) ? ' *' : ''}</option>
        {/each}
      </select>

      <button
        type="button"
        class="btn small primary"
        disabled={!isDirty || committing || loading}
        onclick={commitCode}
      >
        {committing ? '…' : t('panel.script.commit')}
      </button>
      {#if isDirty}
        <button type="button" class="btn small" disabled={committing || loading} onclick={revertCode}>
          {t('panel.script.revert')}
        </button>
      {/if}
    </div>
  {/if}

  <div class="sidebar" class:mobile-open={ui.isMobile && showBranches}>
    <div class="branch-bar">
      <button
        class="branch-toggle"
        onclick={() => {
          showBranches = !showBranches;
          confirmSwitchBranch = null;
          confirmDeleteBranch = null;
        }}
        title={t('panel.script.toggleBranchesTitle')}
      >
        <span class="branch-note">{t('panel.script.branchNote')}</span>
        <span class="branch-name">{currentBranch || '—'}</span>
        <span class="branch-caret">{showBranches ? '▴' : '▾'}</span>
      </button>

      <div class="branch-tools">
        <button
          class="bar-icon"
          onclick={refreshAll}
          title={confirmReloadDirty ? t('panel.script.reloadDirtyTitle') : t('panel.script.refreshTitle')}
          class:warn-btn={confirmReloadDirty}
          aria-label={t('panel.script.refreshAria')}
        >
          ↻
        </button>
        <button
          class="bar-icon"
          onclick={() => openCloneForm(currentBranch)}
          title={t('panel.script.newCloneTitle')}
          aria-label={t('panel.script.newCloneAria')}
        >
          +
        </button>
      </div>
    </div>

    {#if confirmReloadDirty}
      <div class="inline-confirm">
        <span>{t('panel.script.discardEdits')}</span>
        <button class="c-yes" onclick={refreshAll}>{t('panel.reload')}</button>
        <button class="c-no" onclick={() => (confirmReloadDirty = false)}>{t('common.cancel')}</button>
      </div>
    {/if}

    {#if showBranches}
      <div class="branches-drawer">
        <div class="section-hdr">
          <span>{t('panel.script.branchesHeader')}</span>
          <button class="hdr-link" onclick={() => openCloneForm(currentBranch)}>{t('panel.script.cloneBtn')}</button>
        </div>

        {#if cloneFormOpen}
          <form class="clone-form" onsubmit={submitCloneBranch}>
            <label class="cf-label" for="clone-src">{t('panel.script.cloneFrom')}</label>
            <select id="clone-src" bind:value={cloneSourceBranch}>
              <option value="">{t('panel.script.emptyBranch')}</option>
              {#each branches as b}
                <option value={b.branch}>{b.branch}</option>
              {/each}
            </select>
            <input
              type="text"
              placeholder={t('panel.script.newBranchPlaceholder')}
              bind:value={cloneNewName}
              disabled={branchBusy}
            />
            <div class="cf-btns">
              <button class="btn small primary" type="submit" disabled={branchBusy || !cloneNewName.trim()}>
                {t('panel.script.create')}
              </button>
              <button class="btn small" type="button" onclick={() => (cloneFormOpen = false)}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        {/if}

        <div class="branch-list">
          {#each branches as b (b.branch)}
            <div class="branch-item" class:current={b.branch === currentBranch}>
              {#if confirmSwitchBranch === b.branch}
                <div class="branch-confirm">
                  <span>{t('panel.script.discardAndSwitch')}</span>
                  <button class="c-yes" onclick={() => performSwitchBranch(b.branch)}>{t('panel.script.yes')}</button>
                  <button class="c-no" onclick={() => (confirmSwitchBranch = null)}>{t('panel.script.no')}</button>
                </div>
              {:else if confirmDeleteBranch === b.branch}
                <div class="branch-confirm">
                  <span>{t('panel.script.deleteBranchConfirm', { branch: b.branch })}</span>
                  <button class="c-yes danger" onclick={() => performDeleteBranch(b.branch)}>{t('common.delete')}</button>
                  <button class="c-no" onclick={() => (confirmDeleteBranch = null)}>{t('panel.script.no')}</button>
                </div>
              {:else}
                <button class="branch-pick" onclick={() => requestSwitchBranch(b.branch)}>
                  <span class="b-title">{b.branch}</span>
                  {#if b.activeWorld}
                    <span class="active-tag">{t('panel.script.activeTag')}</span>
                  {/if}
                </button>
                <div class="b-actions">
                  {#if !b.activeWorld}
                    <button
                      class="b-act"
                      disabled={branchBusy}
                      onclick={() => setActiveWorldBranch(b.branch)}
                      title={t('panel.script.setActiveTitle')}
                    >
                      ★
                    </button>
                  {/if}
                  <button
                    class="b-act"
                    disabled={branchBusy}
                    onclick={() => openCloneForm(b.branch)}
                    title={t('panel.script.cloneBranchTitle')}
                  >
                    ⧉
                  </button>
                  {#if !b.activeWorld && branches.length > 1}
                    <button
                      class="b-act del"
                      disabled={branchBusy}
                      onclick={() => (confirmDeleteBranch = b.branch)}
                      title={t('panel.script.deleteBranchTitle')}
                    >
                      ×
                    </button>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {:else}
      <div class="modules-pane">
        <div class="section-hdr">
          <span>{t('panel.script.modulesHeader')}</span>
          <span class="mod-count">{sortedModuleNames.length}</span>
        </div>

        <div class="modules-list">
          {#each sortedModuleNames as name (name)}
            {@const isMain = name === 'main'}
            {@const binary = isBinaryModule(workingModules[name])}
            {@const dirty = dirtySet.has(name)}
            <div
              class="mod-item"
              class:is-main={isMain}
              class:active={currentModule === name}
            >
              {#if confirmDeleteModule === name}
                <div class="mod-confirm">
                  <span class="mc-txt">{t('panel.script.removeModuleConfirm', { name })}</span>
                  <button class="c-yes danger" onclick={() => deleteModule(name)}>✓</button>
                  <button class="c-no" onclick={() => (confirmDeleteModule = null)}>✕</button>
                </div>
              {:else}
                <button class="mod-btn" onclick={() => selectModule(name)} title={name}>
                  <span class="mod-name">
                    {name}{#if dirty}<span class="dirty-mark" title={t('panel.script.unsavedChanges')}>*</span>{/if}
                  </span>
                  {#if binary}
                    <span class="bin-tag">{t('panel.script.binaryTag')}</span>
                  {/if}
                </button>
                {#if !isMain}
                  <button
                    class="mod-rm"
                    onclick={(e) => {
                      e.stopPropagation();
                      confirmDeleteModule = name;
                    }}
                    title={t('panel.script.deleteModuleTitle', { name })}
                    aria-label={t('panel.script.deleteModuleTitle', { name })}
                  >
                    ×
                  </button>
                {/if}
              {/if}
            </div>
          {/each}
        </div>

        <form class="add-mod" onsubmit={addNewModule}>
          <input
            type="text"
            class:invalid={newModuleInvalid}
            bind:value={newModuleName}
            placeholder={t('panel.script.newModulePlaceholder')}
            spellcheck="false"
            autocomplete="off"
          />
        </form>
      </div>
    {/if}
  </div>

  <div class="editor-area">
    {#if loadError}
      <div class="banner err-banner">
        <span>{t('panel.script.loadCodeFailed', { error: loadError })}</span>
        <button class="btn small" onclick={initLoad}>{t('common.retry')}</button>
      </div>
    {/if}

    {#if remoteUpdatePending}
      {@const remoteParts = t('panel.script.remoteUpdatedBanner', { branch: '\0' }).split('\0')}
      <div class="banner remote-banner">
        <span>{remoteParts[0]}<b>{currentBranch}</b>{remoteParts[1] ?? ''}</span>
        <div class="banner-btns">
          <button class="btn small primary" onclick={acceptRemoteReload}>{t('panel.reload')}</button>
          <button class="btn small" onclick={() => (remoteUpdatePending = null)}>{t('panel.script.dismiss')}</button>
        </div>
      </div>
    {/if}

    <div class="editor-host" class:hidden={currentIsBinary} bind:this={editorHost}></div>

    {#if currentIsBinary && isBinaryModule(currentValue)}
      <div
        class="binary-pane"
        class:drag-over={binaryDragOver}
        role="region"
        aria-label={t('panel.script.binaryModule')}
        ondragover={(e) => {
          e.preventDefault();
          binaryDragOver = true;
        }}
        ondragleave={() => (binaryDragOver = false)}
        ondrop={onBinaryDrop}
      >
        <div class="binary-box">
          <div class="bin-title">{currentModule}</div>
          <div class="bin-meta">
            {t('panel.script.binaryMeta', {
              kb: (binarySizeBytes(currentValue) / 1024).toFixed(2),
              bytes: binarySizeBytes(currentValue),
            })}
          </div>
          <div class="bin-actions">
            <button class="btn small" onclick={() => downloadBinary(currentModule, currentValue)}>
              {t('panel.script.downloadBinary')}
            </button>
            <label class="btn small primary upload-lbl">
              {t('panel.script.replaceFile')}
              <input type="file" onchange={onBinaryFileInput} />
            </label>
          </div>
          <div class="bin-hint">{t('panel.script.binaryDropHint')}</div>
        </div>
      </div>
    {/if}

    {#if loading}
      <div class="loading-overlay">{t('panel.script.loadingBranch')}</div>
    {/if}
  </div>

  <div class="controls">
    <div class="ctrl-item">
      <button
        class="round-btn commit-btn"
        class:loading={committing}
        disabled={!isDirty || committing || loading}
        onclick={commitCode}
        title={t('panel.script.commitTitle')}
        aria-label={t('panel.script.commitAria')}
      >
        <svg viewBox="0 0 16 16" class="ctrl-ico" aria-hidden="true">
          <path d="M6.2 11.7L2.5 8l1.1-1.1 2.6 2.6 6.2-6.2 1.1 1.1-7.3 7.3z" />
        </svg>
      </button>
      <span class="ctrl-label" class:disabled={!isDirty || committing}>{t('panel.script.commit')}</span>
    </div>

    <div class="ctrl-item">
      <button
        class="round-btn revert-btn"
        disabled={!isDirty || committing || loading}
        onclick={revertCode}
        title={t('panel.script.revertTitle')}
        aria-label={t('panel.script.revertAria')}
      >
        <svg viewBox="0 0 16 16" class="ctrl-ico" aria-hidden="true">
          <path
            d="M3.5 7.5H9a3 3 0 1 1 0 6H6v-1.5h3a1.5 1.5 0 1 0 0-3H3.5l2.3 2.3-1.05 1.05L1 8.5l3.75-3.75L5.8 5.8 3.5 7.5z"
          />
        </svg>
      </button>
      <span class="ctrl-label" class:disabled={!isDirty || committing}>{t('panel.script.revert')}</span>
    </div>

    <div class="sync-status">
      {#if committing}
        {t('panel.script.saving')}
      {:else if isDirty}
        <span class="dirty-count">{t('panel.script.changesCount', { count: dirtySet.size + deletedCount })}</span>
      {:else}
        {t('panel.script.synced')}
      {/if}
    </div>
  </div>
</section>

<style>
  .script {
    display: flex;
    height: 100%;
    width: 100%;
    background: #2b2b2b;
    color: #ccc;
    overflow: hidden;
  }

  .sidebar {
    width: 210px;
    flex: 0 0 210px;
    display: flex;
    flex-direction: column;
    border-right: 1px solid #222;
    background: #474b4e;
    overflow: hidden;
  }

  .branch-bar {
    height: 30px;
    flex: 0 0 30px;
    background: #3b3e40;
    border-top: 1px solid #333;
    border-bottom: 1px solid #2b2b2b;
    display: flex;
    align-items: center;
    padding: 0 4px 0 7px;
    gap: 4px;
  }

  .branch-toggle {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    padding: 0;
    display: flex;
    align-items: baseline;
    gap: 5px;
    cursor: pointer;
    text-align: left;
  }
  .branch-note {
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    color: #7b7b7b;
    flex-shrink: 0;
  }
  .branch-name {
    font-size: 12px;
    font-weight: 700;
    color: #7986cb;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .branch-toggle:hover .branch-name {
    color: #9fa8da;
  }
  .branch-caret {
    font-size: 10px;
    color: #7b7b7b;
    flex-shrink: 0;
  }

  .branch-tools {
    display: flex;
    align-items: center;
    gap: 1px;
    flex-shrink: 0;
  }
  .bar-icon {
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: #999;
    font-size: 14px;
    line-height: 24px;
    cursor: pointer;
    padding: 0;
  }
  .bar-icon:hover {
    background: #4f5356;
    color: #eee;
  }
  .bar-icon.warn-btn {
    background: #6b2f2f;
    color: #ffa8a8;
  }

  .inline-confirm {
    background: #552f2f;
    color: #ffd0d0;
    padding: 4px 7px;
    font-size: 11px;
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .inline-confirm span {
    flex: 1;
  }

  .section-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 7px 3px;
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: #888;
    flex-shrink: 0;
  }
  .mod-count {
    color: #777;
  }
  .hdr-link {
    border: none;
    background: transparent;
    color: #7986cb;
    font-size: 10px;
    font-weight: 700;
    cursor: pointer;
    padding: 0 2px;
  }
  .hdr-link:hover {
    color: #9fa8da;
  }

  /* Branches drawer */
  .branches-drawer {
    flex: 1;
    min-height: 0;
    background: #3b3e40;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .clone-form {
    padding: 6px 7px;
    background: #333638;
    border-bottom: 1px solid #2b2b2b;
    display: flex;
    flex-direction: column;
    gap: 5px;
    flex-shrink: 0;
  }
  .cf-label {
    font-size: 9px;
    text-transform: uppercase;
    color: #888;
  }
  .clone-form select,
  .clone-form input {
    background: #242424;
    color: #ddd;
    font-size: 11px;
    padding: 4px 6px;
    width: 100%;
  }
  .cf-btns {
    display: flex;
    gap: 4px;
  }

  .branch-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .branch-item {
    min-height: 32px;
    display: flex;
    align-items: center;
    padding: 0 4px 0 7px;
    color: #ddd;
    font-size: 12px;
    border-bottom: 1px solid #333638;
  }
  .branch-item:hover {
    background: #494d50;
  }
  .branch-item.current {
    background: #4b6eaf;
    color: #fff;
  }
  .branch-pick {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 5px 0;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .b-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .active-tag {
    font-size: 9px;
    font-weight: 700;
    color: #7986cb;
    background: rgba(121, 134, 203, 0.16);
    padding: 1px 4px;
    border-radius: 2px;
    flex-shrink: 0;
  }
  .branch-item.current .active-tag {
    color: #fff;
    background: rgba(255, 255, 255, 0.22);
  }
  .b-actions {
    display: flex;
    align-items: center;
    gap: 1px;
    flex-shrink: 0;
  }
  .b-act {
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: #bbb;
    cursor: pointer;
    font-size: 11px;
    padding: 0;
  }
  .b-act:hover {
    background: rgba(255, 255, 255, 0.14);
    color: #fff;
  }
  .b-act.del:hover {
    background: #6b2f2f;
    color: #ffa8a8;
  }
  .branch-confirm {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    font-size: 11px;
    padding: 4px 0;
  }
  .branch-confirm span {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Modules list */
  .modules-pane {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: #474b4e;
  }
  .modules-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 4px;
  }
  .mod-item {
    display: flex;
    align-items: center;
    padding-right: 4px;
    color: #bbb;
    font-size: 11px;
  }
  .mod-item.is-main {
    margin-bottom: 7px;
  }
  .mod-item:hover {
    background: #52595d;
  }
  .mod-item.active {
    background: #4b6eaf;
    color: #fff;
  }
  .mod-btn {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 3px 7px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 5px;
    font-family: var(--font-mono);
    font-size: 11px;
  }
  .mod-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dirty-mark {
    color: #ffd180;
    font-weight: 700;
    margin-left: 2px;
  }
  .bin-tag {
    font-family: var(--font);
    font-size: 9px;
    text-transform: uppercase;
    color: #777;
    background: rgba(0, 0, 0, 0.22);
    padding: 0 4px;
    border-radius: 2px;
    flex-shrink: 0;
  }
  .mod-item.active .bin-tag {
    color: #d6e2ff;
  }
  .mod-rm {
    border: none;
    background: transparent;
    color: #bbb;
    cursor: pointer;
    width: 18px;
    height: 18px;
    line-height: 18px;
    font-size: 13px;
    padding: 0;
    border-radius: 2px;
    opacity: 0;
    flex-shrink: 0;
  }
  .mod-item:hover .mod-rm {
    opacity: 1;
  }
  .mod-rm:hover {
    background: #6b2f2f;
    color: #ffa8a8;
  }
  .mod-confirm {
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 2px 6px;
    width: 100%;
    font-size: 10px;
    background: #553030;
    color: #ffd5d5;
  }
  .mc-txt {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .c-yes,
  .c-no {
    border: none;
    border-radius: 2px;
    padding: 1px 5px;
    font-size: 10px;
    cursor: pointer;
    background: #444;
    color: #ddd;
  }
  .c-yes {
    background: #3f51b5;
    color: #fff;
  }
  .c-yes.danger {
    background: #8a3a3a;
    color: #fff;
  }

  .add-mod {
    flex: 0 0 auto;
    padding: 5px 7px 6px;
    border-top: 1px solid #3c3f41;
  }
  .add-mod input {
    width: 100%;
    background: transparent;
    border: none;
    border-bottom: 1px solid #555;
    border-radius: 0;
    padding: 2px 2px;
    font-size: 11px;
    color: #ddd;
    box-shadow: none;
  }
  .add-mod input:focus {
    box-shadow: none;
    border-bottom-color: #7986cb;
  }
  .add-mod input.invalid {
    border-bottom-color: #e48a94;
    color: #e48a94;
  }
  .add-mod input::placeholder {
    color: #888;
  }

  /* Editor area */
  .editor-area {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
    border-top: 1px solid #222;
  }

  .editor-host {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .editor-host.hidden {
    display: none;
  }

  .banner {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 10px;
    font-size: 12px;
  }
  .err-banner {
    background: #8a4746;
    color: #ffdede;
  }
  .remote-banner {
    background: #2e3b55;
    color: #d6e4ff;
    border-bottom: 1px solid #44577c;
  }
  .banner-btns {
    display: flex;
    gap: 6px;
  }

  .loading-overlay {
    position: absolute;
    inset: 0;
    background: rgba(34, 34, 34, 0.72);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #aaa;
    font-size: 13px;
    z-index: 5;
  }

  /* Binary module view */
  .binary-pane {
    flex: 1;
    min-height: 0;
    background: #313335;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .binary-pane.drag-over .binary-box {
    border-color: #7986cb;
    background: rgba(121, 134, 203, 0.08);
  }
  .binary-box {
    border: 2px dashed #55595d;
    border-radius: 3px;
    padding: 20px 28px;
    text-align: center;
    max-width: 420px;
  }
  .bin-title {
    font-family: var(--font-mono);
    font-size: 14px;
    color: #ddd;
    margin-bottom: 6px;
  }
  .bin-meta {
    font-size: 12px;
    color: #888;
    margin-bottom: 14px;
  }
  .bin-actions {
    display: flex;
    justify-content: center;
    gap: 8px;
    margin-bottom: 10px;
  }
  .upload-lbl {
    position: relative;
    overflow: hidden;
  }
  .upload-lbl input {
    display: none;
  }
  .bin-hint {
    font-size: 11px;
    color: #777;
  }

  /* Right controls column */
  .controls {
    width: 64px;
    flex: 0 0 64px;
    background: #222;
    border-left: 1px solid #333;
    border-top: 1px solid #222;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 14px 6px;
    gap: 14px;
    overflow-y: auto;
  }

  .ctrl-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }

  .round-btn {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: 3px solid #555;
    background: transparent;
    color: #888;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    transition: border-color 0.15s, color 0.15s, background 0.15s;
  }
  .round-btn:disabled {
    border-color: #333;
    color: #444;
    cursor: not-allowed;
  }
  .commit-btn:not(:disabled):hover {
    border-color: #888;
    color: #a3dda3;
  }
  .revert-btn:not(:disabled):hover {
    border-color: #888;
    color: #dd9994;
  }

  .ctrl-ico {
    width: 16px;
    height: 16px;
    fill: currentColor;
  }

  .ctrl-label {
    font-size: 10px;
    font-weight: 700;
    color: #888;
  }
  .ctrl-label.disabled {
    color: #444;
  }
  .ctrl-item:has(.commit-btn:not(:disabled):hover) .ctrl-label {
    color: #a3dda3;
  }
  .ctrl-item:has(.revert-btn:not(:disabled):hover) .ctrl-label {
    color: #dd9994;
  }

  .sync-status {
    margin-top: auto;
    font-size: 10px;
    color: #555;
    text-align: center;
  }
  .dirty-count {
    color: #ffd180;
    font-weight: 700;
  }

  /* Mobile compact Script layout: top bar + full-width CodeMirror */
  .script.mobile-script {
    flex-direction: column;
    position: relative;
  }
  .mobile-script-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: #33363b;
    border-bottom: 1px solid #222;
  }
  .msb-branch {
    height: 30px;
    padding: 0 8px;
    border-radius: 5px;
    border: 1px solid #525763;
    background: #272a30;
    color: #9fb0ff;
    font-size: 12px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    flex-shrink: 0;
  }
  .msb-branch.active {
    background: #3f51b5;
    border-color: #6c82ff;
    color: #fff;
  }
  .msb-mod {
    flex: 1;
    min-width: 0;
    height: 30px;
    background-color: #24272c;
    border: 1px solid #494d57;
    border-radius: 5px;
    color: #eee;
    font-family: var(--font-mono);
    font-size: 12px;
    padding: 0 22px 0 8px;
  }
  .script.mobile-script .sidebar {
    display: none;
  }
  .script.mobile-script .sidebar.mobile-open {
    display: flex;
    position: absolute;
    top: 43px;
    left: 0;
    right: 0;
    bottom: 0;
    width: auto;
    flex: 1;
    z-index: 20;
    border-right: none;
  }
  .script.mobile-script .controls {
    display: none;
  }
</style>
