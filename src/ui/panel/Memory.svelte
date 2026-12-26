<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { ungzip, inflate } from 'pako';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import MemoryNode from './MemoryNode.svelte';
  import MemoryTreemap from './MemoryTreemap.svelte';

  interface Props {
    active?: boolean;
  }
  let { active = true }: Props = $props();

  const FETCH_THROTTLE_MS = 5000;
  const MAX_SEGMENT_BYTES = 100 * 1024; // 100 KB

  interface WatchEntry {
    path: string;
    expanded: boolean;
    loading: boolean;
    loaded: boolean;
    value: unknown;
    bytes: number;
    error: string;
    lastFetched: number;
    livePrimitive: boolean;
  }

  let viewMode = $state<'watch' | 'segments' | 'treemap'>('watch');
  let watches = $state<WatchEntry[]>([]);
  let newWatchInput = $state('');
  let highlightedPath = $state<string | null>(null);
  let loadedServerKey = '';

  // Treemap (block analysis) state — synced with root watch when available
  let treemapValue = $state<unknown>(undefined);
  let treemapChars = $state(0);
  let treemapLoading = $state(false);
  let treemapLoaded = $state(false);
  let treemapError = $state('');
  let treemapLastFetched = 0;

  // Segments state
  let selectedSegment = $state(0);
  let segmentText = $state('');
  let segmentSavedText = $state('');
  let segmentLoading = $state(false);
  let segmentSaving = $state(false);
  let segmentLoadedOnce = $state(false);
  let segmentError = $state('');

  let segmentBytes = $derived(new TextEncoder().encode(segmentText).length);
  let segmentTooLarge = $derived(segmentBytes > MAX_SEGMENT_BYTES);
  let segmentDirty = $derived(segmentText !== segmentSavedText);

  const segmentNumbers = Array.from({ length: 100 }, (_, i) => i);

  // Active websocket subscriptions: key = full channel string
  const wsUnsubs = new Map<string, () => void>();

  function storageKey(serverId: string): string {
    return `screeps-client.memoryWatches.v1.${serverId}`;
  }

  function normalizePath(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'Memory') return '';
    if (trimmed.startsWith('Memory.')) return trimmed.slice('Memory.'.length).trim();
    return trimmed;
  }

  function createEntry(path: string, expanded = false): WatchEntry {
    return {
      path,
      expanded,
      loading: false,
      loaded: false,
      value: undefined,
      bytes: 0,
      error: '',
      lastFetched: 0,
      livePrimitive: false,
    };
  }

  function loadWatchesForServer(serverId: string) {
    let saved: string[] | null = null;
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey(serverId)) || 'null');
      if (Array.isArray(parsed)) {
        saved = parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      saved = null;
    }
    const paths = saved && saved.length > 0 ? saved : ['', 'creeps', 'rooms'];
    // Deduplicate preserving order
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const p of paths) {
      if (!seen.has(p)) {
        seen.add(p);
        unique.push(p);
      }
    }
    watches = unique.map((p, idx) => createEntry(p, idx === 0 && p === ''));
  }

  function persistWatches() {
    const sid = session.server?.id || 'default';
    try {
      localStorage.setItem(
        storageKey(sid),
        JSON.stringify(watches.map((w) => w.path)),
      );
    } catch {
      /* ignore */
    }
  }

  function decodeGzString(data: string): string {
    const b64 = data.slice(3);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    try {
      return ungzip(bytes, { to: 'string' });
    } catch {
      return inflate(bytes, { to: 'string' });
    }
  }

  function decodeMemoryPayload(raw: unknown): { value: unknown; bytes: number; error: string } {
    if (raw === undefined) {
      return { value: undefined, bytes: 0, error: '' };
    }
    if (raw === 'Incorrect memory path') {
      return { value: undefined, bytes: 0, error: 'Incorrect memory path' };
    }
    if (typeof raw === 'string' && raw.startsWith('gz:')) {
      const text = decodeGzString(raw);
      const bytes = new TextEncoder().encode(text).length;
      try {
        return { value: JSON.parse(text), bytes, error: '' };
      } catch {
        return { value: text, bytes, error: '' };
      }
    }
    let bytes = 0;
    try {
      const s = typeof raw === 'string' ? raw : JSON.stringify(raw);
      bytes = s ? new TextEncoder().encode(s).length : 0;
    } catch {
      bytes = 0;
    }
    return { value: raw, bytes, error: '' };
  }

  function parseLiveValue(raw: unknown): unknown {
    if (typeof raw !== 'string') return raw;
    if (raw === 'undefined') return undefined;
    if (raw === 'null') return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      if (Number.isFinite(n)) return n;
    }
    if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']'))) {
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    return raw;
  }

  async function fetchWatch(entry: WatchEntry, bypassQuiet = false): Promise<boolean> {
    if (!session.api) return false;
    const now = Date.now();
    if (entry.loading) return false;
    if (entry.lastFetched && now - entry.lastFetched < FETCH_THROTTLE_MS) {
      if (bypassQuiet) {
        const waitSec = Math.ceil((FETCH_THROTTLE_MS - (now - entry.lastFetched)) / 1000);
        ui.showToast(t('panel.memory.toastThrottled', { sec: waitSec }));
      }
      return false;
    }
    entry.loading = true;
    entry.lastFetched = now;
    try {
      const res = await session.api.memory(entry.path, session.shard ?? undefined);
      const decoded = decodeMemoryPayload(res?.data);
      entry.value = decoded.value;
      entry.bytes = decoded.bytes;
      entry.error = decoded.error;
      entry.loaded = true;
      entry.livePrimitive = false;
      if (entry.path === '') {
        treemapValue = decoded.value;
        treemapChars = decoded.bytes;
        treemapError = decoded.error;
        treemapLoaded = true;
        treemapLastFetched = now;
      }
      return true;
    } catch (e: any) {
      entry.error = String(e?.message || e);
      entry.loaded = true;
      return false;
    } finally {
      entry.loading = false;
    }
  }

  async function loadTreemap(bypassQuiet = false): Promise<boolean> {
    if (!session.api) return false;
    const now = Date.now();
    if (treemapLoading) return false;
    // Reuse fresh root watch snapshot if it was just fetched recently
    const rootWatch = watches.find((w) => w.path === '');
    if (
      !bypassQuiet &&
      rootWatch &&
      rootWatch.loaded &&
      !rootWatch.error &&
      rootWatch.lastFetched >= treemapLastFetched &&
      rootWatch.value !== undefined
    ) {
      treemapValue = rootWatch.value;
      treemapChars = rootWatch.bytes;
      treemapError = '';
      treemapLoaded = true;
      treemapLastFetched = rootWatch.lastFetched;
      return true;
    }
    if (treemapLastFetched && now - treemapLastFetched < FETCH_THROTTLE_MS) {
      if (bypassQuiet) {
        const waitSec = Math.ceil((FETCH_THROTTLE_MS - (now - treemapLastFetched)) / 1000);
        ui.showToast(t('panel.memory.toastThrottled', { sec: waitSec }));
      }
      return false;
    }
    treemapLoading = true;
    treemapError = '';
    treemapLastFetched = now;
    try {
      const res = await session.api.memory('', session.shard ?? undefined);
      const decoded = decodeMemoryPayload(res?.data);
      treemapValue = decoded.value;
      treemapChars = decoded.bytes;
      treemapError = decoded.error;
      treemapLoaded = true;
      if (rootWatch) {
        rootWatch.value = decoded.value;
        rootWatch.bytes = decoded.bytes;
        rootWatch.error = decoded.error;
        rootWatch.loaded = true;
        rootWatch.lastFetched = now;
      }
      return true;
    } catch (e: any) {
      treemapError = String(e?.message || e);
      treemapLoaded = true;
      return false;
    } finally {
      treemapLoading = false;
    }
  }

  async function refreshAllExpanded() {
    if (viewMode === 'segments') {
      await loadSegment(selectedSegment);
      return;
    }
    if (viewMode === 'treemap') {
      await loadTreemap(true);
      return;
    }
    const targets = watches.filter((w) => w.expanded);
    if (targets.length === 0) {
      if (watches.length > 0) {
        watches[0].expanded = true;
        await fetchWatch(watches[0], true);
      }
      return;
    }
    let refreshedAny = false;
    for (const w of targets) {
      const ok = await fetchWatch(w, false);
      if (ok) refreshedAny = true;
    }
    if (!refreshedAny) {
      ui.showToast(t('panel.memory.toastRecentlyRefreshed'));
    }
  }

  function toggleWatch(entry: WatchEntry) {
    entry.expanded = !entry.expanded;
    if (entry.expanded) {
      fetchWatch(entry, false);
    }
  }

  function addWatch(rawPath: string, selectHighlight = false) {
    const path = normalizePath(rawPath);
    let entry = watches.find((w) => w.path === path);
    if (!entry) {
      entry = createEntry(path, true);
      watches.push(entry);
      persistWatches();
    } else {
      entry.expanded = true;
    }
    if (selectHighlight) highlightedPath = path;
    fetchWatch(entry, false);
  }

  function onAddWatchSubmit(e: Event) {
    e.preventDefault();
    addWatch(newWatchInput, false);
    newWatchInput = '';
  }

  function removeWatch(path: string) {
    const idx = watches.findIndex((w) => w.path === path);
    if (idx >= 0) {
      watches.splice(idx, 1);
      if (highlightedPath === path) highlightedPath = null;
      persistWatches();
    }
  }

  // Deep immutable-safe clone & apply helpers for optimistic local tree updates
  function setByDotPath(obj: any, relPath: string, val: unknown): any {
    if (!relPath) return val;
    const clone = obj !== null && typeof obj === 'object' ? (Array.isArray(obj) ? [...obj] : { ...obj }) : {};
    const parts = relPath.split('.');
    let cur: any = clone;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      const next = cur[p];
      cur[p] = next !== null && typeof next === 'object' ? (Array.isArray(next) ? [...next] : { ...next }) : {};
      cur = cur[p];
    }
    cur[parts[parts.length - 1]] = val;
    return clone;
  }

  function deleteByDotPath(obj: any, relPath: string): any {
    if (!relPath || obj === null || typeof obj !== 'object') return obj;
    const clone = Array.isArray(obj) ? [...obj] : { ...obj };
    const parts = relPath.split('.');
    let cur: any = clone;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      const next = cur[p];
      if (next === null || typeof next !== 'object') return clone;
      cur[p] = Array.isArray(next) ? [...next] : { ...next };
      cur = cur[p];
    }
    const last = parts[parts.length - 1];
    if (Array.isArray(cur) && /^\d+$/.test(last)) {
      cur.splice(Number(last), 1);
    } else {
      delete cur[last];
    }
    return clone;
  }

  function applyLocalMutation(fullPath: string, mode: 'set' | 'delete', val?: unknown) {
    for (const w of watches) {
      if (!w.loaded) continue;
      if (w.path === fullPath) {
        if (mode === 'delete') {
          w.value = undefined;
          w.error = 'Incorrect memory path';
        } else {
          w.value = val;
          w.error = '';
        }
        continue;
      }
      if (w.path === '') {
        w.value = mode === 'delete' ? deleteByDotPath(w.value, fullPath) : setByDotPath(w.value, fullPath, val);
        w.error = '';
        treemapValue = w.value;
      } else if (fullPath.startsWith(w.path + '.')) {
        const rel = fullPath.slice(w.path.length + 1);
        w.value = mode === 'delete' ? deleteByDotPath(w.value, rel) : setByDotPath(w.value, rel, val);
        w.error = '';
      }
    }
  }

  async function handleEditValue(fullPath: string, newValue: unknown) {
    if (!session.api) throw new Error(t('panel.memory.notConnected'));
    await session.api.setMemory(fullPath, newValue, session.shard ?? undefined);
    applyLocalMutation(fullPath, 'set', newValue);
    ui.showToast(t('panel.memory.toastUpdated', { path: fullPath ? `Memory.${fullPath}` : 'Memory' }));
  }

  async function handleAddKey(parentPath: string, key: string, newValue: unknown) {
    if (!session.api) throw new Error(t('panel.memory.notConnected'));
    const fullPath = parentPath ? `${parentPath}.${key}` : key;
    await session.api.setMemory(fullPath, newValue, session.shard ?? undefined);
    applyLocalMutation(fullPath, 'set', newValue);
    ui.showToast(t('panel.memory.toastAdded', { path: `Memory.${fullPath}` }));
  }

  async function handleDeleteKey(fullPath: string) {
    if (!session.api || !fullPath) return;
    try {
      // Delete in Screeps API: POST user/memory with { path, shard } and NO value key
      await session.api.post('user/memory', { path: fullPath, shard: session.shard ?? undefined });
      applyLocalMutation(fullPath, 'delete');
      ui.showToast(t('panel.memory.toastDeleted', { path: `Memory.${fullPath}` }));
    } catch (e: any) {
      ui.showToast(t('panel.memory.toastDeleteFailed', { error: e?.message || e }), 'error');
    }
  }

  // Segments logic
  async function loadSegment(seg: number) {
    if (!session.api) return;
    segmentLoading = true;
    segmentError = '';
    try {
      const res = await session.api.memorySegment(seg, session.shard ?? undefined);
      let data = res?.data;
      if (typeof data === 'string' && data.startsWith('gz:')) {
        data = decodeGzString(data);
      }
      const str = data === null || data === undefined ? '' : String(data);
      segmentText = str;
      segmentSavedText = str;
      segmentLoadedOnce = true;
    } catch (e: any) {
      segmentError = String(e?.message || e);
    } finally {
      segmentLoading = false;
    }
  }

  async function saveSegment() {
    if (!session.api || segmentTooLarge || segmentSaving) return;
    segmentSaving = true;
    segmentError = '';
    try {
      await session.api.setMemorySegment(selectedSegment, segmentText, session.shard ?? undefined);
      segmentSavedText = segmentText;
      ui.showToast(t('panel.memory.toastSegmentSaved', { seg: selectedSegment }));
    } catch (e: any) {
      segmentError = String(e?.message || e);
      ui.showToast(t('panel.memory.toastSegmentSaveFailed', { error: segmentError }), 'error');
    } finally {
      segmentSaving = false;
    }
  }

  function onSegmentChange(e: Event) {
    const val = Number((e.currentTarget as HTMLSelectElement).value);
    selectedSegment = val;
    loadSegment(val);
  }

  function formatBytes(n: number): string {
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return `${n} B`;
  }

  function displayWatchError(err: string): string {
    return err === 'Incorrect memory path' ? t('panel.memory.incorrectPath') : err;
  }

  function previewText(entry: WatchEntry): string {
    if (entry.error) return displayWatchError(entry.error);
    if (!entry.loaded && !entry.livePrimitive) return t('panel.memory.clickToLoad');
    const v = entry.value;
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (Array.isArray(v)) return `Array(${v.length})`;
    if (typeof v === 'object') return t('panel.memory.objectKeys', { count: Object.keys(v as object).length });
    if (typeof v === 'string') return v.length > 60 ? JSON.stringify(v.slice(0, 57) + '…') : JSON.stringify(v);
    return String(v);
  }

  // Load persisted watch list per server/shard
  $effect(() => {
    const sid = session.server?.id || 'default';
    const sh = session.shard ?? '';
    const key = `${sid}|${sh}`;
    if (key !== loadedServerKey) {
      loadedServerKey = key;
      untrack(() => {
        loadWatchesForServer(sid);
        segmentLoadedOnce = false;
        treemapLoaded = false;
        treemapValue = undefined;
        treemapChars = 0;
        treemapError = '';
        treemapLastFetched = 0;
        if (active && viewMode === 'watch' && ui.memoryWatchRequest === null) {
          const firstExpanded = watches.find((w) => w.expanded);
          if (firstExpanded) fetchWatch(firstExpanded, false);
        } else if (active && viewMode === 'segments') {
          loadSegment(selectedSegment);
        } else if (active && viewMode === 'treemap') {
          loadTreemap(false);
        }
      });
    }
  });

  // Load initial expanded watch or segment when tab becomes active
  $effect(() => {
    if (!active || !session.api) return;
    const mode = viewMode;
    untrack(() => {
      if (mode === 'watch') {
        for (const w of watches) {
          if (w.expanded && !w.loaded && !w.loading) {
            fetchWatch(w, false);
          }
        }
      } else if (mode === 'segments' && !segmentLoadedOnce && !segmentLoading) {
        loadSegment(selectedSegment);
      } else if (mode === 'treemap' && !treemapLoaded && !treemapLoading) {
        loadTreemap(false);
      }
    });
  });

  // React to ui.memoryWatchRequest from room/object inspector
  $effect(() => {
    const req = ui.memoryWatchRequest;
    if (req !== null) {
      untrack(() => {
        viewMode = 'watch';
        addWatch(req, true);
        ui.memoryWatchRequest = null;
      });
    }
  });

  // Live primitive websocket subscriptions for non-empty watches
  $effect(() => {
    const socket = session.socket;
    const uid = session.userId;
    const shardPrefix = session.shard ? `${session.shard}/` : '';
    const desired = new Map<string, string>(); // channel -> watch path

    if (socket && uid && active && viewMode === 'watch') {
      for (const w of watches) {
        if (w.path) {
          const ch = `user:${uid}/memory/${shardPrefix}${w.path}`;
          desired.set(ch, w.path);
        }
      }
    }

    // Unsubscribe removed channels
    for (const [ch, unsub] of wsUnsubs.entries()) {
      if (!desired.has(ch)) {
        unsub();
        wsUnsubs.delete(ch);
      }
    }

    // Subscribe new channels
    if (socket) {
      for (const [ch, watchPath] of desired.entries()) {
        if (!wsUnsubs.has(ch)) {
          const unsub = socket.subscribe(ch, (data) => {
            const target = watches.find((w) => w.path === watchPath);
            if (!target) return;
            if (data === 'Incorrect memory path') {
              target.error = 'Incorrect memory path';
              target.livePrimitive = true;
              return;
            }
            // Do not overwrite an already-loaded object/array tree with "[object Object]" or stringified array
            const hasStructuredTree =
              target.loaded && target.value !== null && typeof target.value === 'object';
            if (data === '[object Object]') {
              return;
            }
            const parsed = parseLiveValue(data);
            if (hasStructuredTree && (parsed === null || typeof parsed !== 'object')) {
              return;
            }
            target.value = parsed;
            target.error = '';
            target.livePrimitive = true;
          });
          wsUnsubs.set(ch, unsub);
        }
      }
    }
  });

  onDestroy(() => {
    for (const unsub of wsUnsubs.values()) unsub();
    wsUnsubs.clear();
  });
</script>

<section class="memory">
  <div class="tools" role="toolbar" aria-label={t('panel.memory.controlsAria')}>
    <button
      class="tool-btn"
      onclick={refreshAllExpanded}
      title={
        viewMode === 'watch'
          ? t('panel.memory.refreshWatchTitle')
          : viewMode === 'segments'
            ? t('panel.memory.reloadSegmentTitle')
            : t('panel.memory.refreshTreemapTitle')
      }
      aria-label={t('panel.memory.refreshAria')}
    >
      <svg viewBox="0 0 16 16" class="ico" aria-hidden="true">
        <path
          d="M13.5 8a5.5 5.5 0 1 1-1.36-3.62L10.5 6H14.5V2L13.19 3.31A7 7 0 1 0 15 8h-1.5z"
        />
      </svg>
    </button>

    <div class="tool-sep"></div>

    <button
      class="tool-btn mode-btn"
      class:active={viewMode === 'watch'}
      onclick={() => (viewMode = 'watch')}
      title={t('panel.memory.modeWatchTitle')}
      aria-pressed={viewMode === 'watch'}
    >
      <svg viewBox="0 0 16 16" class="ico" aria-hidden="true">
        <path d="M2 3h12v1.5H2V3zm2 4h10v1.5H4V7zm2 4h8v1.5H6V11z" />
      </svg>
      <span>MEM</span>
    </button>

    <button
      class="tool-btn mode-btn"
      class:active={viewMode === 'segments'}
      onclick={() => {
        viewMode = 'segments';
        if (!segmentLoadedOnce) loadSegment(selectedSegment);
      }}
      title={t('panel.memory.modeSegmentsTitle')}
      aria-pressed={viewMode === 'segments'}
    >
      <svg viewBox="0 0 16 16" class="ico" aria-hidden="true">
        <path d="M2 2h5v5H2V2zm7 0h5v5H9V2zM2 9h5v5H2V9zm7 0h5v5H9V9z" />
      </svg>
      <span>SEG</span>
    </button>

    <button
      class="tool-btn mode-btn"
      class:active={viewMode === 'treemap'}
      onclick={() => {
        viewMode = 'treemap';
        if (!treemapLoaded) loadTreemap(false);
      }}
      title={t('panel.memory.modeTreemapTitle')}
      aria-pressed={viewMode === 'treemap'}
    >
      <svg viewBox="0 0 16 16" class="ico" aria-hidden="true">
        <path d="M1.5 2h7v12h-7V2zm8.5 0h4.5v5.5H10V2zm0 7h4.5v5H10V9z" />
      </svg>
      <span>MAP</span>
    </button>
  </div>

  {#if viewMode === 'watch'}
    <div class="watch-pane">
      <div class="watch-list">
        {#each watches as entry (entry.path)}
          <div
            class="watch-row"
            class:expanded={entry.expanded}
            class:highlighted={highlightedPath === entry.path}
          >
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="expr-cell" onclick={() => toggleWatch(entry)}>
              <span class="exp-caret">{entry.expanded ? '▾' : '▸'}</span>
              <span class="expr-label" class:root-label={entry.path === ''} title={entry.path || t('panel.memory.rootLabel')}>
                {entry.path === '' ? t('panel.memory.rootLabel') : entry.path}
              </span>
              {#if entry.livePrimitive && !entry.error}
                <span class="live-dot" title={t('panel.memory.liveWsTitle')}></span>
              {/if}
              <span class="expr-actions">
                <button
                  class="expr-btn"
                  onclick={(e) => {
                    e.stopPropagation();
                    entry.expanded = true;
                    fetchWatch(entry, true);
                  }}
                  title={t('panel.memory.refreshPath')}
                  aria-label={t('panel.memory.refreshPath')}
                >
                  ↻
                </button>
                <button
                  class="expr-btn rm"
                  onclick={(e) => {
                    e.stopPropagation();
                    removeWatch(entry.path);
                  }}
                  title={t('panel.memory.removeWatch')}
                  aria-label={t('panel.memory.removeWatch')}
                >
                  ×
                </button>
              </span>
            </div>

            <div class="val-cell" class:loading={entry.loading}>
              {#if entry.expanded}
                {#if entry.loading && !entry.loaded}
                  <div class="status-text">{t('common.loading')}</div>
                {:else if entry.error}
                  <div class="status-text invalid">{displayWatchError(entry.error)}</div>
                {:else}
                  <div class="tree-meta">
                    {#if entry.bytes > 0}
                      <span class="size-tag">{formatBytes(entry.bytes)}</span>
                    {/if}
                  </div>
                  <MemoryNode
                    value={entry.value}
                    path={entry.path}
                    defaultExpanded={true}
                    onEdit={handleEditValue}
                    onAddKey={handleAddKey}
                    onDelete={handleDeleteKey}
                  />
                {/if}
              {:else}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="preview" class:invalid={!!entry.error} onclick={() => toggleWatch(entry)}>
                  <span>{previewText(entry)}</span>
                  {#if entry.bytes > 0}
                    <span class="size-tag">{formatBytes(entry.bytes)}</span>
                  {/if}
                </div>
              {/if}
            </div>
          </div>
        {/each}
      </div>

      <form class="add-watch-bar" onsubmit={onAddWatchSubmit}>
        <input
          type="text"
          bind:value={newWatchInput}
          placeholder={t('panel.memory.addWatchPlaceholder')}
          spellcheck="false"
        />
        <button class="btn small" type="submit">{t('panel.memory.addWatchBtn')}</button>
      </form>
    </div>
  {:else if viewMode === 'segments'}
    <div class="segments-pane">
      <div class="seg-bar">
        <label class="seg-label" for="mem-seg-select">{t('panel.memory.segmentLabel')}</label>
        <select
          id="mem-seg-select"
          class="seg-select"
          value={selectedSegment}
          onchange={onSegmentChange}
        >
          {#each segmentNumbers as n}
            <option value={n}>#{n}</option>
          {/each}
        </select>

        <span
          class="seg-size"
          class:warn={segmentBytes > 90 * 1024 && !segmentTooLarge}
          class:over={segmentTooLarge}
        >
          {formatBytes(segmentBytes)} / 100 KB
        </span>

        {#if segmentDirty}
          <span class="seg-dirty">{t('panel.memory.modified')}</span>
        {/if}

        {#if segmentError}
          <span class="seg-err">{segmentError}</span>
        {/if}

        <div class="seg-actions">
          <button
            class="btn small"
            class:loading={segmentLoading}
            disabled={segmentLoading}
            onclick={() => loadSegment(selectedSegment)}
          >
            {t('panel.memory.load')}
          </button>
          <button
            class="btn small primary"
            class:loading={segmentSaving}
            disabled={segmentSaving || segmentTooLarge}
            onclick={saveSegment}
          >
            {t('common.save')}
          </button>
        </div>
      </div>

      <textarea
        class="seg-editor"
        bind:value={segmentText}
        spellcheck="false"
        placeholder={segmentLoading
          ? t('panel.memory.segmentLoading')
          : t('panel.memory.segmentEmptyPlaceholder', { seg: selectedSegment })}
      ></textarea>
    </div>
  {:else}
    <MemoryTreemap
      data={treemapValue}
      totalChars={treemapChars}
      loading={treemapLoading}
      loaded={treemapLoaded}
      error={treemapError}
      active={active && viewMode === 'treemap'}
      onRefresh={() => loadTreemap(true)}
      onWatchPath={(p) => {
        const apiPath = p.replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
        viewMode = 'watch';
        addWatch(apiPath, true);
      }}
    />
  {/if}
</section>

<style>
  .memory {
    display: flex;
    height: 100%;
    width: 100%;
    background: #2b2b2b;
    color: #a9b7c6;
    font-size: 12px;
    overflow: hidden;
  }

  .tools {
    width: 35px;
    flex: 0 0 35px;
    background: #3b3e40;
    border-top: 1px solid #333;
    border-right: 1px solid #222;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 2px 0;
    gap: 2px;
  }

  .tool-btn {
    width: 31px;
    min-height: 28px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: #999;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    padding: 3px 2px;
    transition: background 0.15s, color 0.15s;
  }
  .tool-btn:hover {
    background: #4b4f52;
    color: #e0e0e0;
  }
  .tool-btn.active {
    background: #4b6eaf;
    color: #fff;
  }
  .mode-btn span {
    font-size: 8px;
    font-weight: 700;
    letter-spacing: 0.3px;
  }
  .tool-sep {
    width: 22px;
    height: 1px;
    background: #4d5052;
    margin: 2px 0;
  }
  .ico {
    width: 14px;
    height: 14px;
    fill: currentColor;
  }

  .watch-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-top: 1px solid #222;
  }

  .watch-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .watch-row {
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid #373737;
    min-height: 26px;
  }

  .expr-cell {
    width: 220px;
    flex: 0 0 220px;
    background: #474b4e;
    border-right: 1px solid #333;
    border-bottom: 1px solid #545758;
    padding: 3px 6px;
    display: flex;
    align-items: flex-start;
    gap: 4px;
    cursor: pointer;
    font-family: var(--font-mono);
    font-size: 11px;
    color: #ccc;
    min-width: 0;
  }
  .expr-cell:hover {
    background: #52595d;
  }
  .watch-row.highlighted .expr-cell {
    background: #3f51b5;
    color: #fff;
  }

  .exp-caret {
    flex: 0 0 12px;
    color: #999;
    line-height: 18px;
  }
  .watch-row.highlighted .exp-caret {
    color: #ddd;
  }

  .expr-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 18px;
  }
  .root-label {
    font-style: italic;
    color: #9aa7b6;
  }
  .watch-row.highlighted .root-label {
    color: #fff;
  }

  .live-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #63ca63;
    margin-top: 6px;
    flex-shrink: 0;
  }

  .expr-actions {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    opacity: 0;
    transition: opacity 0.12s;
    flex-shrink: 0;
  }
  .expr-cell:hover .expr-actions {
    opacity: 1;
  }

  .expr-btn {
    border: none;
    background: transparent;
    color: #bbb;
    cursor: pointer;
    padding: 0 4px;
    height: 18px;
    line-height: 18px;
    font-size: 12px;
    border-radius: 2px;
  }
  .expr-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
  }
  .expr-btn.rm:hover {
    background: #6b2f2f;
    color: #ffa8a8;
  }

  .val-cell {
    flex: 1;
    min-width: 0;
    background: #2b2b2b;
    padding: 3px 6px;
    overflow-x: auto;
    position: relative;
  }
  .val-cell.loading {
    background-image: linear-gradient(
      135deg,
      rgba(255, 255, 255, 0.06) 25%,
      transparent 25%,
      transparent 50%,
      rgba(255, 255, 255, 0.06) 50%,
      rgba(255, 255, 255, 0.06) 75%,
      transparent 75%,
      transparent
    );
    background-size: 40px 40px;
    animation: stripes 2s linear infinite;
  }

  .tree-meta {
    float: right;
    padding-left: 8px;
  }

  .preview {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 18px;
    color: #8b96a2;
    cursor: pointer;
    padding: 0 4px;
    border-radius: 1px;
  }
  .preview:hover {
    background: #373b41;
    color: #a9b7c6;
  }
  .preview.invalid,
  .status-text.invalid {
    color: #666;
    font-style: italic;
  }
  .status-text {
    color: #888;
    font-family: var(--font-mono);
    padding: 2px 4px;
  }
  .size-tag {
    color: #666;
    font-size: 10px;
    font-family: var(--font-mono);
    flex-shrink: 0;
  }

  .add-watch-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    background: #353535;
    border-top: 1px solid #222;
  }
  .add-watch-bar input {
    flex: 1;
    min-width: 0;
    background: #242424;
    color: #ddd;
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 4px 8px;
    border-radius: 2px;
  }
  .add-watch-bar input::placeholder {
    color: #666;
  }

  /* Segments view */
  .segments-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-top: 1px solid #222;
  }
  .seg-bar {
    height: 30px;
    flex: 0 0 30px;
    background: #353535;
    border-bottom: 1px solid #222;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px;
  }
  .seg-label {
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #7b7b7b;
  }
  .seg-select {
    background: #464646;
    color: #aaa;
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 2px 6px;
    height: 22px;
    border-radius: 2px;
  }
  .seg-size {
    font-family: var(--font-mono);
    font-size: 11px;
    color: #888;
  }
  .seg-size.warn {
    color: var(--warn);
  }
  .seg-size.over {
    color: var(--error);
    font-weight: 700;
  }
  .seg-dirty {
    font-size: 10px;
    color: var(--amber);
    text-transform: uppercase;
    font-weight: 700;
  }
  .seg-err {
    color: var(--error-soft);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .seg-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .seg-editor {
    flex: 1;
    min-height: 0;
    width: 100%;
    background: #2b2b2b;
    color: #a9b7c6;
    border: none;
    border-radius: 0;
    padding: 7px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.45;
    resize: none;
    outline: none;
    box-shadow: none;
  }
  .seg-editor:focus {
    box-shadow: none;
  }
  .seg-editor::placeholder {
    color: #666;
  }

  :global(html.is-mobile) .memory {
    flex-direction: column;
  }
  :global(html.is-mobile) .memory > .tools {
    width: 100%;
    flex: 0 0 auto;
    height: 38px;
    flex-direction: row;
    align-items: center;
    padding: 4px 8px;
    gap: 6px;
    border-right: none;
    border-bottom: 1px solid #222;
  }
  :global(html.is-mobile) .memory > .tools .tool-btn {
    width: auto;
    height: 28px;
    min-height: 28px;
    flex-direction: row;
    gap: 5px;
    padding: 0 10px;
    border-radius: 5px;
  }
  :global(html.is-mobile) .memory > .tools .mode-btn span {
    font-size: 11px;
  }
  :global(html.is-mobile) .memory > .tools .tool-sep {
    width: 1px;
    height: 18px;
    margin: 0 2px;
  }
  :global(html.is-mobile) .watch-row {
    flex-direction: column;
  }
  :global(html.is-mobile) .expr-cell {
    width: 100%;
    flex: 0 0 auto;
    border-right: none;
    padding: 6px 10px;
  }
  :global(html.is-mobile) .expr-actions {
    opacity: 1;
  }
  :global(html.is-mobile) .val-cell {
    padding: 6px 10px;
  }
  :global(html.is-mobile) .seg-bar {
    height: auto;
    flex: 0 0 auto;
    flex-wrap: wrap;
    padding: 6px 8px;
  }
</style>
