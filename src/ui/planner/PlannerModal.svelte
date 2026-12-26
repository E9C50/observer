<script lang="ts">
  import { onDestroy, tick } from 'svelte';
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
  import { javascript } from '@codemirror/lang-javascript';
  import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
  import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
  import { screepsThemeExtension } from '../panel/screepsAutocomplete';
  import { STRUCTURE_NAMES } from '../../lib/game/format';
  import { ui } from '../../lib/state/ui.svelte';
  import { planner } from '../../lib/planner/strategies.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  let editorHost: HTMLDivElement | null = $state(null);
  let editorView: EditorView | null = null;
  let loadedStrategyId = '';
  let draftName = $state('');
  let draftCode = $state('');
  let dirty = $state(false);
  let showDocs = $state(false);
  let confirmDeleteId = $state<string | null>(null);
  let suppressDocEvent = false;

  let active = $derived(planner.activeStrategy);
  let currentRoom = $derived(ui.cameraRoom || ui.selectedRoom || '');
  let res = $derived(planner.lastResult);

  let countSummary = $derived.by(() => {
    if (!res || res.error) return [] as [string, number][];
    return Object.entries(res.counts).sort((a, b) => b[1] - a[1]);
  });

  function saveCurrent(runPreview = false) {
    if (!active) return;
    const trimmedName = draftName.trim() || active.name;
    planner.updateStrategy(active.id, { name: trimmedName, code: draftCode });
    draftName = trimmedName;
    dirty = false;
    if (runPreview) {
      if (!planner.previewEnabled) planner.setPreviewEnabled(true);
      else planner.triggerRun();
    }
  }

  function flushDraftIfDirty() {
    if (dirty && loadedStrategyId) {
      const target = planner.strategies.find((s) => s.id === loadedStrategyId);
      if (target) {
        planner.updateStrategy(target.id, {
          name: draftName.trim() || target.name,
          code: draftCode,
        });
      }
      dirty = false;
    }
  }

  function destroyEditor() {
    if (editorView) {
      editorView.destroy();
      editorView = null;
    }
  }

  function buildExtensions() {
    return [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      javascript(),
      ...screepsThemeExtension,
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              saveCurrent(true);
              return true;
            },
          },
          {
            key: 'Mod-Enter',
            run: () => {
              saveCurrent(true);
              return true;
            },
          },
        ]),
      ),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        indentWithTab,
      ]),
      EditorView.updateListener.of((update) => {
        if (suppressDocEvent || !update.docChanged) return;
        draftCode = update.state.doc.toString();
        dirty = true;
      }),
    ];
  }

  async function syncEditorToActive() {
    await tick();
    if (!planner.editorOpen || !editorHost || !active) return;
    if (loadedStrategyId && loadedStrategyId !== active.id) {
      flushDraftIfDirty();
    }
    loadedStrategyId = active.id;
    draftName = active.name;
    draftCode = active.code;
    dirty = false;

    if (!editorView) {
      editorView = new EditorView({
        state: EditorState.create({
          doc: draftCode,
          extensions: buildExtensions(),
        }),
        parent: editorHost,
      });
    } else if (editorView.state.doc.toString() !== draftCode) {
      suppressDocEvent = true;
      editorView.setState(
        EditorState.create({
          doc: draftCode,
          extensions: buildExtensions(),
        }),
      );
      suppressDocEvent = false;
    }
  }

  $effect(() => {
    const open = planner.editorOpen;
    const id = active?.id || '';
    void editorHost;
    if (open && id) {
      void syncEditorToActive();
    } else if (!open) {
      flushDraftIfDirty();
      destroyEditor();
      loadedStrategyId = '';
      confirmDeleteId = null;
    }
  });

  function switchStrategy(id: string) {
    flushDraftIfDirty();
    confirmDeleteId = null;
    planner.selectStrategy(id);
  }

  function handleNewStrategy() {
    flushDraftIfDirty();
    confirmDeleteId = null;
    planner.createStrategy();
  }

  function handleDuplicate(id: string) {
    flushDraftIfDirty();
    confirmDeleteId = null;
    planner.duplicateStrategy(id);
  }

  function handleDelete(id: string) {
    confirmDeleteId = null;
    if (id === loadedStrategyId) dirty = false;
    planner.deleteStrategy(id);
  }

  function close() {
    flushDraftIfDirty();
    planner.editorOpen = false;
  }

  onDestroy(() => {
    destroyEditor();
  });
</script>

{#if planner.editorOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="pl-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label={t('planner.modalAria')}
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) close();
    }}
    onkeydown={(e) => {
      if (e.key === 'Escape') close();
    }}
  >
    <div class="pl-modal">
      <header class="pl-head">
        <div class="pl-head-left">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" class="pl-ico">
            <path
              d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm10 0h2v2h2v2h-2v2h-2v-2h-2v-2h2v-2z"
              fill="currentColor"
            />
          </svg>
          <h3>{t('planner.title')}</h3>
          {#if currentRoom}
            <span class="pl-room-tag">{t('planner.centerRoom', { room: currentRoom })}</span>
          {/if}
        </div>
        <div class="pl-head-actions">
          <button
            type="button"
            class="pl-btn ghost"
            class:on={showDocs}
            onclick={() => (showDocs = !showDocs)}
          >
            {showDocs ? t('planner.hideApiDocs') : t('planner.apiDocs')}
          </button>
          <button
            type="button"
            class="pl-btn"
            class:preview-on={planner.previewEnabled}
            onclick={() => {
              saveCurrent(false);
              planner.togglePreview();
            }}
          >
            {planner.previewEnabled ? t('planner.previewOn') : t('planner.previewOff')}
          </button>
          <button
            type="button"
            class="pl-btn primary"
            onclick={() => saveCurrent(true)}
            title={t('planner.saveAndPreviewTitle')}
          >
            {t('planner.saveAndPreview')}
          </button>
          <button type="button" class="pl-close" onclick={close} aria-label={t('common.close')}>×</button>
        </div>
      </header>

      <div class="pl-body">
        <!-- Left sidebar: strategy manager -->
        <aside class="pl-sidebar">
          <div class="pl-side-head">
            <span>{t('planner.strategyList', { count: planner.strategies.length })}</span>
            <button type="button" class="pl-add-btn" onclick={handleNewStrategy} title={t('planner.newStrategyTitle')}>
              {t('planner.newStrategyBtn')}
            </button>
          </div>
          <div class="pl-strat-list">
            {#each planner.strategies as st (st.id)}
              <div
                class="pl-strat-item"
                class:active={st.id === active?.id}
                role="button"
                tabindex="0"
                onclick={() => switchStrategy(st.id)}
                onkeydown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    switchStrategy(st.id);
                  }
                }}
              >
                <div class="pl-strat-name" title={st.name}>{st.name}</div>
                <div class="pl-strat-ops">
                  <button
                    type="button"
                    class="pl-op-btn"
                    title={t('planner.duplicateTitle')}
                    onclick={(e) => {
                      e.stopPropagation();
                      handleDuplicate(st.id);
                    }}
                  >
                    {t('planner.duplicate')}
                  </button>
                  {#if planner.strategies.length > 1}
                    {#if confirmDeleteId === st.id}
                      <button
                        type="button"
                        class="pl-op-btn danger"
                        onclick={(e) => {
                          e.stopPropagation();
                          handleDelete(st.id);
                        }}
                      >
                        {t('common.confirm')}
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="pl-op-btn"
                        title={t('planner.deleteTitle')}
                        onclick={(e) => {
                          e.stopPropagation();
                          confirmDeleteId = st.id;
                        }}
                      >
                        {t('common.delete')}
                      </button>
                    {/if}
                  {/if}
                </div>
              </div>
            {/each}
          </div>
          <div class="pl-side-foot">
            <label class="pl-ctrl">
              <span>{t('planner.opacity', { pct: Math.round(planner.opacity * 100) })}</span>
              <input
                type="range"
                min="0.2"
                max="0.95"
                step="0.05"
                value={planner.opacity}
                oninput={(e) => planner.setOpacity(Number((e.currentTarget as HTMLInputElement).value))}
              />
            </label>
            <label class="pl-ctrl">
              <span>{t('planner.rclLimit', { rcl: planner.rclFilter })}</span>
              <input
                type="range"
                min="1"
                max="8"
                step="1"
                value={planner.rclFilter}
                oninput={(e) => planner.setRclFilter(Number((e.currentTarget as HTMLInputElement).value))}
              />
            </label>
          </div>
        </aside>

        <!-- Main code editor + optional API docs + diagnostics -->
        <div class="pl-main">
          {#if active}
            <div class="pl-meta-bar">
              <label class="pl-name-field">
                <span>{t('planner.strategyName')}</span>
                <input
                  type="text"
                  bind:value={draftName}
                  oninput={() => (dirty = true)}
                  onblur={() => saveCurrent(false)}
                  placeholder={t('planner.strategyNamePlaceholder')}
                />
              </label>
              <span class="pl-shortcut">{t('planner.shortcutHint')}{dirty ? t('planner.unsavedSuffix') : ''}</span>
            </div>
          {/if}

          {#if showDocs}
            <div class="pl-docs">
              <div class="doc-col">
                <div class="doc-title">{t('planner.docs.paramsTitle')}</div>
                <ul>
                  <li>
                    <code>roomName</code>{t('planner.docs.roomNameBefore')}<code>'W9N9'</code>{t('planner.docs.roomNameAfter')}
                  </li>
                  <li>
                    <code>terrain.raw</code>{t('planner.docs.terrainRaw1')}<code>0</code>{t('planner.docs.terrainRaw2')}<code>1</code>{t('planner.docs.terrainRaw3')}<code>2</code>{t('planner.docs.terrainRaw4')}
                  </li>
                  <li>
                    <code>terrain.grid[y][x]</code>{t('planner.docs.terrainGrid')}<code>terrain.buffer</code>{t('planner.docs.terrainBuffer')}<code>Uint8Array(2500)</code>
                  </li>
                  <li><code>terrain.get(x, y)</code> / <code>isWall(x, y)</code> / <code>isSwamp(x, y)</code> / <code>isWalkable(x, y)</code></li>
                  <li>
                    <code>controller</code> / <code>sources</code> / <code>mineral</code> / <code>terminalNode</code>{t('planner.docs.terminalNodesBefore')}<code>terminalNodes</code>{t('planner.docs.terminalNodesAfter')}
                  </li>
                  <li><code>exits</code> / <code>objects</code> / <code>constants</code></li>
                </ul>
              </div>
              <div class="doc-col">
                <div class="doc-title">{t('planner.docs.returnTitle')}</div>
                <pre>{`${t('planner.docs.exampleComment1')}
function plan({ terrain, sources, controller, terminalNode }) {
  return [
    { type: 'spawn', x: 25, y: 25, rcl: 1 },
    { type: 'storage', x: 24, y: 26, rcl: 4 },
    { type: 'road', x: 25, y: 26 },
    { type: 'rampart', x: 25, y: 25, rcl: 2 },
  ];
}
${t('planner.docs.exampleComment2')}`}</pre>
              </div>
            </div>
          {/if}

          <div class="pl-editor-wrap" bind:this={editorHost}></div>

          <!-- Execution result & console output bar -->
          <div class="pl-output">
            {#if planner.running}
              <div class="out-line info">{t('planner.runningInRoom', { room: currentRoom })}</div>
            {:else if res?.error}
              <div class="out-line err">✖ {res.error}</div>
            {:else if res}
              <div class="out-line ok">
                <span>{t('planner.resultOk', { room: res.roomName, count: res.buildings.length, ms: res.durationMs.toFixed(1) })}</span>
                {#if res.wallConflicts > 0}
                  <span class="out-warn">{t('planner.wallConflicts', { count: res.wallConflicts })}</span>
                {/if}
              </div>
              {#if countSummary.length > 0}
                <div class="out-counts">
                  {#each countSummary as [type, cnt]}
                    <span class="cnt-chip">{STRUCTURE_NAMES[type] || type} ×{cnt}</span>
                  {/each}
                </div>
              {/if}
            {:else}
              <div class="out-line muted">{t('planner.idleHint')}</div>
            {/if}

            {#if res?.logs && res.logs.length > 0}
              <div class="out-logs">
                {#each res.logs as line}
                  <div class="log-line">{line}</div>
                {/each}
              </div>
            {/if}
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .pl-backdrop {
    position: fixed;
    inset: 0;
    z-index: 235;
    background: rgba(0, 0, 0, 0.56);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .pl-modal {
    width: min(1140px, 100%);
    height: min(760px, calc(100vh - 48px));
    background: #1c1e26;
    border: 1px solid rgba(104, 216, 255, 0.22);
    border-radius: 6px;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.68);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: #d6daec;
    font-family: Roboto, sans-serif;
  }
  .pl-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    background: #232735;
    border-bottom: 1px solid rgba(236, 239, 255, 0.08);
    flex-shrink: 0;
  }
  .pl-head-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .pl-ico {
    color: #6ad8ff;
    flex-shrink: 0;
  }
  .pl-head h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 500;
    color: #fff;
    white-space: nowrap;
  }
  .pl-room-tag {
    font-size: 11px;
    font-family: var(--font-mono);
    padding: 2px 7px;
    border-radius: 3px;
    background: rgba(106, 216, 255, 0.14);
    border: 1px solid rgba(106, 216, 255, 0.35);
    color: #9be8ff;
    white-space: nowrap;
  }
  .pl-head-actions {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
  }
  .pl-btn {
    height: 28px;
    padding: 0 11px;
    border-radius: 4px;
    border: 1px solid rgba(236, 239, 255, 0.16);
    background: #2c3040;
    color: #dce0f2;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  .pl-btn:hover {
    background: #363c50;
    color: #fff;
  }
  .pl-btn.ghost {
    background: transparent;
  }
  .pl-btn.ghost.on {
    background: rgba(106, 216, 255, 0.16);
    border-color: rgba(106, 216, 255, 0.45);
    color: #9be8ff;
  }
  .pl-btn.preview-on {
    background: rgba(58, 178, 130, 0.22);
    border-color: rgba(88, 224, 166, 0.55);
    color: #8cf5c6;
  }
  .pl-btn.primary {
    background: #3f51b5;
    border-color: #5669d4;
    color: #fff;
  }
  .pl-btn.primary:hover {
    background: #4e62cf;
  }
  .pl-close {
    border: none;
    background: transparent;
    color: #9aa2bc;
    font-size: 22px;
    line-height: 1;
    cursor: pointer;
    padding: 0 4px;
  }
  .pl-close:hover {
    color: #fff;
  }

  .pl-body {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }
  .pl-sidebar {
    width: 226px;
    flex-shrink: 0;
    background: #171920;
    border-right: 1px solid rgba(236, 239, 255, 0.08);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .pl-side-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 10px 8px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    color: #8f96b0;
    border-bottom: 1px solid rgba(236, 239, 255, 0.06);
  }
  .pl-add-btn {
    padding: 3px 8px;
    border-radius: 3px;
    border: 1px solid rgba(106, 216, 255, 0.35);
    background: rgba(106, 216, 255, 0.12);
    color: #9be8ff;
    font-size: 11px;
    cursor: pointer;
  }
  .pl-add-btn:hover {
    background: rgba(106, 216, 255, 0.24);
    color: #fff;
  }
  .pl-strat-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .pl-strat-item {
    padding: 7px 8px;
    border-radius: 4px;
    border: 1px solid transparent;
    background: rgba(255, 255, 255, 0.02);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 5px;
    transition: background 0.12s, border-color 0.12s;
  }
  .pl-strat-item:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .pl-strat-item.active {
    background: rgba(63, 81, 181, 0.24);
    border-color: rgba(106, 216, 255, 0.45);
  }
  .pl-strat-name {
    font-size: 12px;
    font-weight: 500;
    color: #e4e8f7;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pl-strat-ops {
    display: flex;
    gap: 6px;
  }
  .pl-op-btn {
    border: none;
    background: rgba(255, 255, 255, 0.06);
    color: #9aa2bc;
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 3px;
    cursor: pointer;
  }
  .pl-op-btn:hover {
    background: rgba(255, 255, 255, 0.14);
    color: #fff;
  }
  .pl-op-btn.danger {
    background: rgba(220, 60, 60, 0.35);
    color: #ffc5c5;
  }

  .pl-side-foot {
    padding: 10px;
    border-top: 1px solid rgba(236, 239, 255, 0.08);
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: #14161c;
  }
  .pl-ctrl {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    color: #9aa2bc;
  }
  .pl-ctrl input[type='range'] {
    width: 100%;
    accent-color: #6ad8ff;
    cursor: pointer;
  }

  .pl-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .pl-meta-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 12px;
    background: #1b1e26;
    border-bottom: 1px solid rgba(236, 239, 255, 0.07);
    flex-shrink: 0;
  }
  .pl-name-field {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: #9aa2bc;
    flex: 1;
    min-width: 0;
  }
  .pl-name-field input {
    flex: 1;
    max-width: 320px;
    height: 26px;
    background: #12141a;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    color: #fff;
    padding: 0 8px;
    font-size: 12px;
    outline: none;
  }
  .pl-name-field input:focus {
    border-color: #6ad8ff;
  }
  .pl-shortcut {
    font-size: 11px;
    color: #7d859f;
    white-space: nowrap;
  }

  .pl-docs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    padding: 10px 12px;
    background: #141720;
    border-bottom: 1px solid rgba(106, 216, 255, 0.22);
    font-size: 11px;
    flex-shrink: 0;
  }
  .doc-title {
    font-weight: 600;
    color: #9be8ff;
    margin-bottom: 5px;
  }
  .pl-docs ul {
    margin: 0;
    padding-left: 16px;
    line-height: 1.55;
    color: #b7bed8;
  }
  .pl-docs code {
    color: #ffd180;
    font-family: var(--font-mono);
  }
  .pl-docs pre {
    margin: 0;
    padding: 7px 9px;
    background: #0e1016;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 10.5px;
    line-height: 1.45;
    color: #cdd6f4;
    overflow-x: auto;
  }

  .pl-editor-wrap {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: #1e1e1e;
  }
  .pl-editor-wrap :global(.cm-editor) {
    height: 100%;
    font-size: 12.5px;
  }
  .pl-editor-wrap :global(.cm-scroller) {
    overflow: auto;
    font-family: var(--font-mono);
  }

  .pl-output {
    flex-shrink: 0;
    max-height: 126px;
    overflow-y: auto;
    padding: 8px 12px;
    background: #14161c;
    border-top: 1px solid rgba(236, 239, 255, 0.1);
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 11.5px;
  }
  .out-line {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    font-family: var(--font-mono);
  }
  .out-line.ok {
    color: #7ee8a9;
  }
  .out-line.info {
    color: #9be8ff;
  }
  .out-line.err {
    color: #ff8e94;
    white-space: pre-wrap;
  }
  .out-line.muted {
    color: #7d859f;
  }
  .out-warn {
    color: #ffd180;
  }
  .out-counts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .cnt-chip {
    padding: 1px 6px;
    border-radius: 3px;
    background: rgba(106, 216, 255, 0.1);
    border: 1px solid rgba(106, 216, 255, 0.24);
    color: #bdeeff;
    font-size: 10.5px;
    font-family: var(--font-mono);
  }
  .out-logs {
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    padding-top: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: #aeb6cf;
  }
  .log-line {
    white-space: pre-wrap;
    word-break: break-word;
  }
  :global(html.is-mobile) .pl-backdrop {
    padding: var(--sat) 0 var(--sab);
  }
  :global(html.is-mobile) .pl-modal {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100dvh;
    border-radius: 0;
  }
  :global(html.is-mobile) .pl-body {
    flex-direction: column;
  }
  :global(html.is-mobile) .pl-head {
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 10px;
  }
  :global(html.is-mobile) .pl-sidebar {
    width: 100%;
    max-height: 30%;
    border-right: none;
    border-bottom: 1px solid rgba(236, 239, 255, 0.1);
  }
  :global(html.is-mobile) .pl-docs {
    grid-template-columns: 1fr;
    max-height: 36%;
    overflow-y: auto;
  }
  :global(html.is-mobile) .pl-shortcut {
    display: none;
  }
</style>
