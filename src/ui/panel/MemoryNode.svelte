<script lang="ts">
  import MemoryNode from './MemoryNode.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    keyName?: string;
    value: unknown;
    path: string;
    depth?: number;
    defaultExpanded?: boolean;
    isArrayItem?: boolean;
    onEdit: (fullPath: string, newValue: unknown) => Promise<void>;
    onAddKey: (parentPath: string, key: string, newValue: unknown) => Promise<void>;
    onDelete: (fullPath: string) => Promise<void>;
  }

  let {
    keyName,
    value,
    path,
    depth = 0,
    defaultExpanded = false,
    isArrayItem = false,
    onEdit,
    onAddKey,
    onDelete,
  }: Props = $props();

  const PAGE_SIZE = 100;

  // svelte-ignore state_referenced_locally
  let expanded = $state(defaultExpanded);
  let visibleCount = $state(PAGE_SIZE);

  let editing = $state(false);
  let editText = $state('');
  let editError = $state('');
  let saving = $state(false);

  let adding = $state(false);
  let newKey = $state('');
  let newValText = $state('');
  let addError = $state('');

  let isArray = $derived(Array.isArray(value));
  let isObject = $derived(value !== null && typeof value === 'object' && !Array.isArray(value));
  let isContainer = $derived(isArray || isObject);

  let entries = $derived.by((): [string, unknown][] => {
    if (Array.isArray(value)) {
      return value.map((v, i) => [String(i), v]);
    }
    if (value !== null && typeof value === 'object') {
      return Object.entries(value as Record<string, unknown>);
    }
    return [];
  });

  let visibleEntries = $derived(entries.slice(0, visibleCount));
  let remainingCount = $derived(Math.max(0, entries.length - visibleCount));

  function childPath(k: string): string {
    return path ? `${path}.${k}` : k;
  }

  function valueKind(v: unknown): string {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (typeof v === 'string') return 'string';
    if (typeof v === 'number') return 'number';
    if (typeof v === 'boolean') return 'boolean';
    return 'other';
  }

  function formatPrimitive(v: unknown): string {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (typeof v === 'string') return JSON.stringify(v);
    return String(v);
  }

  function containerSummary(v: unknown): string {
    if (Array.isArray(v)) {
      if (v.length === 0) return '[]';
      const preview = v
        .slice(0, 4)
        .map((item) => {
          if (item === null) return 'null';
          if (typeof item === 'object') return Array.isArray(item) ? `[${item.length}]` : '{…}';
          if (typeof item === 'string') return item.length > 14 ? JSON.stringify(item.slice(0, 12) + '…') : JSON.stringify(item);
          return String(item);
        })
        .join(', ');
      return `[${v.length}] ${preview}${v.length > 4 ? ', …' : ''}`;
    }
    if (v !== null && typeof v === 'object') {
      const keys = Object.keys(v as Record<string, unknown>);
      if (keys.length === 0) return '{}';
      const preview = keys.slice(0, 4).join(', ');
      return `{${keys.length}} ${preview}${keys.length > 4 ? ', …' : ''}`;
    }
    return '';
  }

  function startEdit() {
    editing = true;
    adding = false;
    editError = '';
    try {
      editText = value === undefined ? 'null' : JSON.stringify(value);
    } catch {
      editText = String(value);
    }
  }

  function cancelEdit() {
    editing = false;
    editError = '';
  }

  async function submitEdit() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(editText);
    } catch (e: any) {
      editError = t('panel.memoryNode.invalidJson', { error: e?.message || t('panel.memoryNode.parseError') });
      return;
    }
    saving = true;
    editError = '';
    try {
      await onEdit(path, parsed);
      editing = false;
    } catch (e: any) {
      editError = String(e?.message || e);
    } finally {
      saving = false;
    }
  }

  function startAdd() {
    expanded = true;
    adding = true;
    editing = false;
    addError = '';
    newKey = isArray ? String(entries.length) : '';
    newValText = '""';
  }

  function cancelAdd() {
    adding = false;
    addError = '';
  }

  async function submitAdd() {
    const k = newKey.trim();
    if (!k) {
      addError = t('panel.memoryNode.keyRequired');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(newValText);
    } catch (e: any) {
      addError = t('panel.memoryNode.invalidJsonValue', { error: e?.message || t('panel.memoryNode.parseError') });
      return;
    }
    saving = true;
    addError = '';
    try {
      await onAddKey(path, k, parsed);
      adding = false;
      newKey = '';
      newValText = '';
    } catch (e: any) {
      addError = String(e?.message || e);
    } finally {
      saving = false;
    }
  }

  async function handleDelete() {
    if (!path) return;
    saving = true;
    try {
      await onDelete(path);
    } finally {
      saving = false;
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      ui.showToast(t('panel.memoryNode.toastCopied', { label }));
    } catch {
      ui.showToast(t('panel.memoryNode.toastCopyFailed'), 'error');
    }
  }

  function copyPath() {
    copyText(path ? `Memory.${path}` : 'Memory', path ? `Memory.${path}` : 'Memory');
  }

  function copyJson() {
    const txt = value === undefined ? 'undefined' : JSON.stringify(value, null, 2);
    copyText(txt, 'JSON');
  }
</script>

<div class="node" style="--depth:{depth}">
  <div class="row">
    {#if isContainer}
      <button
        class="caret"
        onclick={() => (expanded = !expanded)}
        aria-label={expanded ? t('panel.memoryNode.collapse') : t('panel.memoryNode.expand')}
        aria-expanded={expanded}
      >
        {expanded ? '▾' : '▸'}
      </button>
    {:else}
      <span class="caret-spacer"></span>
    {/if}

    {#if keyName !== undefined}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span
        class="key"
        class:array-idx={isArrayItem}
        onclick={() => isContainer && (expanded = !expanded)}
      >
        {keyName}
      </span>
      <span class="colon">:</span>
    {/if}

    {#if editing}
      <span class="inline-form">
        <input
          class="inline-input"
          type="text"
          bind:value={editText}
          disabled={saving}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitEdit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelEdit();
            }
          }}
        />
        <button class="mini-btn ok" disabled={saving} onclick={submitEdit} title={t('common.save')}>✓</button>
        <button class="mini-btn" disabled={saving} onclick={cancelEdit} title={t('common.cancel')}>✕</button>
        {#if editError}<span class="err-msg">{editError}</span>{/if}
      </span>
    {:else if isContainer}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span class="summary" onclick={() => (expanded = !expanded)}>
        {#if expanded}
          {isArray ? `[${entries.length}]` : `{${entries.length}}`}
        {:else}
          {containerSummary(value)}
        {/if}
      </span>
    {:else}
      <span class="val val-{valueKind(value)}">{formatPrimitive(value)}</span>
    {/if}

    {#if !editing}
      <span class="actions">
        <button class="act-btn" onclick={startEdit} title={t('panel.memoryNode.editTitle')} aria-label={t('panel.memoryNode.editAria')}>✎</button>
        {#if isContainer}
          <button class="act-btn" onclick={startAdd} title={t('panel.memoryNode.addTitle')} aria-label={t('panel.memoryNode.addAria')}>+</button>
        {/if}
        <button class="act-btn" onclick={copyPath} title={t('panel.memoryNode.copyPathTitle')} aria-label={t('panel.memoryNode.copyPathAria')}>#</button>
        <button class="act-btn" onclick={copyJson} title={t('panel.memoryNode.copyJson')} aria-label={t('panel.memoryNode.copyJson')}>⧉</button>
        {#if path !== ''}
          <button
            class="act-btn del"
            disabled={saving}
            onclick={handleDelete}
            title={t('panel.memoryNode.deletePathTitle', { path })}
            aria-label={t('panel.memoryNode.deleteAria')}
          >
            ×
          </button>
        {/if}
      </span>
    {/if}
  </div>

  {#if isContainer && expanded}
    <div class="children">
      {#if adding}
        <div class="add-row" style="--depth:{depth + 1}">
          <span class="caret-spacer"></span>
          <input
            class="inline-input key-in"
            type="text"
            placeholder={isArray ? t('panel.memoryNode.indexPlaceholder') : t('panel.memoryNode.keyPlaceholder')}
            bind:value={newKey}
            disabled={saving}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitAdd();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelAdd();
              }
            }}
          />
          <span class="colon">:</span>
          <input
            class="inline-input val-in"
            type="text"
            placeholder={t('panel.memoryNode.jsonValuePlaceholder')}
            bind:value={newValText}
            disabled={saving}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitAdd();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelAdd();
              }
            }}
          />
          <button class="mini-btn ok" disabled={saving} onclick={submitAdd} title={t('panel.memoryNode.addBtn')}>✓</button>
          <button class="mini-btn" disabled={saving} onclick={cancelAdd} title={t('common.cancel')}>✕</button>
          {#if addError}<span class="err-msg">{addError}</span>{/if}
        </div>
      {/if}

      {#if entries.length === 0 && !adding}
        <div class="empty-obj" style="--depth:{depth + 1}">
          {isArray ? t('panel.memoryNode.emptyArray') : t('panel.memoryNode.emptyObject')}
        </div>
      {:else}
        {#each visibleEntries as [k, v] (k)}
          <MemoryNode
            keyName={k}
            value={v}
            path={childPath(k)}
            depth={depth + 1}
            isArrayItem={isArray}
            {onEdit}
            {onAddKey}
            {onDelete}
          />
        {/each}
        {#if remainingCount > 0}
          <div class="more-row" style="--depth:{depth + 1}">
            <button class="more-btn" onclick={() => (visibleCount += PAGE_SIZE)}>
              {t('panel.memoryNode.showMore', {
                count: Math.min(PAGE_SIZE, remainingCount),
                remaining: remainingCount,
              })}
            </button>
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .node {
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.5;
  }

  .row,
  .add-row,
  .empty-obj,
  .more-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-left: calc(var(--depth, 0) * 14px + 4px);
    padding-right: 6px;
    min-height: 20px;
    border-radius: 1px;
  }

  .row:hover {
    background: #373b41;
  }

  .caret {
    width: 14px;
    height: 16px;
    padding: 0;
    border: none;
    background: transparent;
    color: #888;
    cursor: pointer;
    font-size: 11px;
    line-height: 16px;
    flex: 0 0 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .caret:hover {
    color: #ddd;
  }
  .caret-spacer {
    display: inline-block;
    width: 14px;
    flex: 0 0 14px;
  }

  .key {
    color: #a9b7c6;
    cursor: default;
    user-select: text;
  }
  .key.array-idx {
    color: #878779;
  }
  .colon {
    color: #777;
    margin-right: 2px;
  }

  .summary {
    color: #7c8794;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 560px;
  }
  .summary:hover {
    color: #a9b7c6;
  }

  .val {
    user-select: text;
    word-break: break-all;
  }
  .val-string {
    color: #6a8759;
  }
  .val-number {
    color: #6897bb;
  }
  .val-boolean {
    color: #cc7832;
  }
  .val-null,
  .val-undefined {
    color: #9876aa;
  }

  .actions {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.12s;
    flex-shrink: 0;
  }
  .row:hover .actions,
  .row:focus-within .actions {
    opacity: 1;
  }

  .act-btn {
    border: none;
    background: transparent;
    color: #888;
    cursor: pointer;
    padding: 0 4px;
    height: 18px;
    line-height: 18px;
    font-size: 11px;
    border-radius: 2px;
  }
  .act-btn:hover {
    background: #4b4f52;
    color: #eee;
  }
  .act-btn.del:hover {
    background: #6b2f2f;
    color: #ffa8a8;
  }

  .inline-form {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 0;
    flex-wrap: wrap;
  }
  .inline-input {
    background: #242424;
    color: #ddd;
    border: 1px solid #555;
    border-radius: 2px;
    padding: 1px 6px;
    font-family: var(--font-mono);
    font-size: 11px;
    height: 20px;
    min-width: 120px;
    flex: 1;
    max-width: 340px;
  }
  .key-in {
    max-width: 140px;
    min-width: 80px;
    flex: 0 1 120px;
  }
  .val-in {
    max-width: 260px;
  }
  .mini-btn {
    border: none;
    background: #444;
    color: #ccc;
    border-radius: 2px;
    padding: 0 6px;
    height: 20px;
    font-size: 11px;
    cursor: pointer;
  }
  .mini-btn:hover {
    background: #555;
  }
  .mini-btn.ok {
    background: #3f51b5;
    color: #fff;
  }
  .mini-btn.ok:hover {
    background: #4d5ec1;
  }
  .err-msg {
    color: #df5f5f;
    font-size: 11px;
  }

  .empty-obj {
    color: #666;
    font-style: italic;
    font-size: 11px;
    padding-left: calc(var(--depth, 0) * 14px + 20px);
  }
  .more-row {
    padding-left: calc(var(--depth, 0) * 14px + 20px);
  }
  .more-btn {
    border: none;
    background: #353535;
    color: #7986cb;
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 2px;
    cursor: pointer;
    margin: 2px 0;
  }
  .more-btn:hover {
    background: #444;
    color: #9fa8da;
  }
</style>
