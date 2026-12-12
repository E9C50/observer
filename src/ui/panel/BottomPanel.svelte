<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { session } from '../../lib/state/session.svelte';
  import Script from './Script.svelte';
  import Console from './Console.svelte';
  import Memory from './Memory.svelte';

  const HEIGHT_KEY = 'screeps-client.bottomHeight.v1';
  const MIN_HEIGHT = 130;
  const TAB_BAR_HEIGHT = 30;

  type TabId = 'script' | 'console' | 'memory';

  const tabs: { id: TabId; label: string }[] = [
    { id: 'script', label: 'Script' },
    { id: 'console', label: 'Console' },
    { id: 'memory', label: 'Memory' },
  ];

  // Lazily mount each tab on first open, then preserve state across tab switches
  let mounted = $state<Record<TabId, boolean>>({
    script: false,
    console: false,
    memory: false,
  });

  // Resize & maximize state
  let dragging = $state(false);
  let dragPending = false;
  let dragWasCollapsed = false;
  let suppressNextClick = false;
  let maximized = $state(false);
  let heightBeforeMax = 260;
  let dragStartY = 0;
  let dragStartH = 260;

  // Error pulse state for Console tab
  let hasUnreadError = $state(false);
  let lastSeenErrorId = 0;

  function maxHeight(): number {
    if (typeof window === 'undefined') return 600;
    return Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.75));
  }

  function clampHeight(h: number): number {
    return Math.min(maxHeight(), Math.max(MIN_HEIGHT, Math.round(h)));
  }

  function saveHeight(h: number) {
    try {
      localStorage.setItem(HEIGHT_KEY, String(h));
    } catch {
      /* ignore */
    }
  }

  function loadHeight(): number {
    try {
      const raw = Number(localStorage.getItem(HEIGHT_KEY));
      if (Number.isFinite(raw) && raw >= MIN_HEIGHT) {
        return clampHeight(raw);
      }
    } catch {
      /* ignore */
    }
    return clampHeight(ui.bottomHeight);
  }

  function onTabClick(id: TabId) {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (!ui.bottomOpen) {
      ui.bottomTab = id;
      ui.bottomOpen = true;
      return;
    }
    if (ui.bottomTab === id) {
      ui.bottomOpen = false;
      maximized = false;
    } else {
      ui.bottomTab = id;
    }
  }

  function toggleOpen() {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    ui.bottomOpen = !ui.bottomOpen;
    if (!ui.bottomOpen) maximized = false;
  }

  function toggleMaximize() {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (!ui.bottomOpen) {
      heightBeforeMax = ui.bottomHeight;
      ui.bottomOpen = true;
      ui.bottomHeight = maxHeight();
      maximized = true;
      return;
    }
    if (maximized) {
      ui.bottomHeight = clampHeight(heightBeforeMax);
      maximized = false;
      saveHeight(ui.bottomHeight);
    } else {
      heightBeforeMax = ui.bottomHeight;
      ui.bottomHeight = maxHeight();
      maximized = true;
    }
  }

  function attachDragListeners() {
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragEnd);
    window.addEventListener('pointercancel', onDragEnd);
    window.addEventListener('blur', onDragEnd);
  }

  function detachDragListeners() {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
    window.removeEventListener('pointercancel', onDragEnd);
    window.removeEventListener('blur', onDragEnd);
  }

  function beginDragSession(clientY: number, immediate: boolean) {
    dragStartY = clientY;
    dragWasCollapsed = !ui.bottomOpen;
    dragStartH = ui.bottomOpen ? ui.bottomHeight : TAB_BAR_HEIGHT;
    if (immediate) {
      dragging = true;
      dragPending = false;
      maximized = false;
      document.body.style.cursor = 'ns-resize';
    } else {
      dragPending = true;
    }
    attachDragListeners();
  }

  function onDragStart(e: PointerEvent) {
    if (!ui.bottomOpen || e.button !== 0) return;
    e.preventDefault();
    beginDragSession(e.clientY, true);
  }

  function onTabBarPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    const onButton = !!target?.closest('button');
    if (!onButton && ui.bottomOpen) {
      e.preventDefault();
      beginDragSession(e.clientY, true);
    } else {
      // Allow dragging vertically from anywhere on the title bar (including tabs or while collapsed)
      // while preserving normal clicks when pointer moves < 4px.
      beginDragSession(e.clientY, false);
    }
  }

  function onDragMove(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      onDragEnd();
      return;
    }
    const dy = dragStartY - e.clientY;
    if (dragPending) {
      if (Math.abs(dy) < 4) return;
      if (dragWasCollapsed && dy <= 0) return;
      dragPending = false;
      dragging = true;
      maximized = false;
      suppressNextClick = true;
      if (dragWasCollapsed) {
        ui.bottomOpen = true;
      }
      document.body.style.cursor = 'ns-resize';
    }
    if (!dragging) return;
    const rawH = dragStartH + dy;
    if (rawH < MIN_HEIGHT * 0.55) {
      ui.bottomOpen = false;
      return;
    }
    if (!ui.bottomOpen) ui.bottomOpen = true;
    ui.bottomHeight = clampHeight(rawH);
  }

  function onDragEnd() {
    if (!dragging && !dragPending) return;
    const wasDragging = dragging;
    dragging = false;
    dragPending = false;
    document.body.style.cursor = '';
    detachDragListeners();
    if (wasDragging) {
      if (ui.bottomOpen) saveHeight(ui.bottomHeight);
      // Clear click suppression after the current event tick if no click fired
      setTimeout(() => {
        suppressNextClick = false;
      }, 0);
    }
  }

  function onWindowResize() {
    if (maximized && ui.bottomOpen) {
      ui.bottomHeight = maxHeight();
    } else {
      ui.bottomHeight = clampHeight(ui.bottomHeight);
    }
  }

  onMount(() => {
    ui.bottomHeight = loadHeight();
    // Initialize baseline error id from any already-present errors when Console is open
    let latestErr = 0;
    for (const l of session.consoleLines) {
      if (l.kind === 'error' && l.id > latestErr) latestErr = l.id;
    }
    if (ui.bottomOpen && ui.bottomTab === 'console') {
      lastSeenErrorId = latestErr;
    }
    window.addEventListener('resize', onWindowResize);
  });

  onDestroy(() => {
    if (dragging || dragPending) onDragEnd();
    window.removeEventListener('resize', onWindowResize);
  });

  // Lazily mount the active tab when panel is open
  $effect(() => {
    if (ui.bottomOpen && !mounted[ui.bottomTab]) {
      mounted[ui.bottomTab] = true;
    }
  });

  // Open Memory tab automatically whenever an inspector requests watching a memory path
  $effect(() => {
    if (ui.memoryWatchRequest !== null) {
      ui.bottomOpen = true;
      ui.bottomTab = 'memory';
      mounted.memory = true;
    }
  });

  // Watch consoleLines for new errors while Console is not visible
  $effect(() => {
    const lines = session.consoleLines;
    let maxErrId = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].kind === 'error') {
        maxErrId = lines[i].id;
        break;
      }
    }
    const viewingConsole = ui.bottomOpen && ui.bottomTab === 'console';
    if (lines.length === 0) {
      hasUnreadError = false;
    } else if (viewingConsole) {
      if (maxErrId > lastSeenErrorId) lastSeenErrorId = maxErrId;
      if (hasUnreadError) hasUnreadError = false;
    } else if (maxErrId > lastSeenErrorId) {
      hasUnreadError = true;
    }
  });
</script>

<section
  class="editor-panel"
  class:collapsed={!ui.bottomOpen}
  class:dragging
  style="height:{ui.bottomOpen ? ui.bottomHeight : TAB_BAR_HEIGHT}px"
>
  {#if ui.bottomOpen}
    <div
      class="resize-handle"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize bottom panel"
      onpointerdown={onDragStart}
    ></div>
  {/if}

  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="tab-bar" role="tablist" aria-label="Editor panel tabs" onpointerdown={onTabBarPointerDown}>
    <div class="tabs">
      {#each tabs as tab (tab.id)}
        {@const isActive = ui.bottomOpen && ui.bottomTab === tab.id}
        {@const isCollapsedSelected = !ui.bottomOpen && ui.bottomTab === tab.id}
        <button
          class="tab"
          class:active={isActive}
          class:last-selected={isCollapsedSelected}
          role="tab"
          aria-selected={isActive}
          onclick={() => onTabClick(tab.id)}
        >
          <span>{tab.label}</span>
          {#if tab.id === 'console' && hasUnreadError}
            <span class="err-pulse" title="New console error" aria-label="New console error"></span>
          {/if}
        </button>
      {/each}
    </div>

    <div class="bar-controls">
      <button
        class="ctrl-btn"
        class:active={maximized && ui.bottomOpen}
        onclick={toggleMaximize}
        title={maximized && ui.bottomOpen ? 'Restore panel height' : 'Maximize panel'}
        aria-label={maximized && ui.bottomOpen ? 'Restore panel height' : 'Maximize panel'}
      >
        {#if maximized && ui.bottomOpen}
          <svg viewBox="0 0 14 14" class="ctl-ico" aria-hidden="true">
            <path d="M4 2h8v8h-2V4H4V2zM2 5h7v7H2V5zm1.5 1.5v4h4v-4h-4z" />
          </svg>
        {:else}
          <svg viewBox="0 0 14 14" class="ctl-ico" aria-hidden="true">
            <path d="M2 2h10v10H2V2zm1.5 2v6.5h7V4h-7z" />
          </svg>
        {/if}
      </button>
      <button
        class="ctrl-btn"
        onclick={toggleOpen}
        title={ui.bottomOpen ? 'Collapse panel (`)' : 'Expand panel (`)'}
        aria-label={ui.bottomOpen ? 'Collapse panel' : 'Expand panel'}
      >
        {ui.bottomOpen ? '_' : '^'}
      </button>
    </div>
  </div>

  <div class="panel-body" class:hidden={!ui.bottomOpen}>
    {#if mounted.script}
      <div class="tab-pane" class:hidden={ui.bottomTab !== 'script'}>
        <Script active={ui.bottomOpen && ui.bottomTab === 'script'} />
      </div>
    {/if}
    {#if mounted.console}
      <div class="tab-pane" class:hidden={ui.bottomTab !== 'console'}>
        <Console active={ui.bottomOpen && ui.bottomTab === 'console'} />
      </div>
    {/if}
    {#if mounted.memory}
      <div class="tab-pane" class:hidden={ui.bottomTab !== 'memory'}>
        <Memory active={ui.bottomOpen && ui.bottomTab === 'memory'} />
      </div>
    {/if}
  </div>
</section>

<style>
  .editor-panel {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    background: var(--bg-console);
    box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.18);
    z-index: 30;
    min-height: 30px;
  }

  .resize-handle {
    position: absolute;
    top: -2px;
    left: 0;
    right: 0;
    height: 5px;
    cursor: ns-resize;
    z-index: 40;
  }
  .resize-handle:hover,
  .editor-panel.dragging .resize-handle {
    background: rgba(121, 134, 203, 0.55);
  }

  .tab-bar {
    height: 30px;
    flex: 0 0 30px;
    background: #444;
    border-top: 1px solid #555;
    display: flex;
    align-items: stretch;
    justify-content: space-between;
    user-select: none;
    cursor: ns-resize;
  }

  .tabs {
    display: flex;
    align-items: stretch;
  }

  .tab {
    width: 100px;
    height: 29px;
    line-height: 29px;
    padding: 0 8px;
    border: none;
    border-radius: 0;
    border-right: 1px solid #3a3a3a;
    background: transparent;
    color: #aaa;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    position: relative;
    transition: background 0.12s, color 0.12s;
  }
  .tab:hover {
    background: #555;
    color: #ccc;
  }
  .tab.active {
    background: #999;
    color: #222;
  }
  .tab.active:hover {
    background: #a5a5a5;
    color: #111;
  }
  .tab.last-selected {
    box-shadow: inset 0 2px 0 #777;
  }

  .err-pulse {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #ff4f4f;
    box-shadow: 0 0 6px rgba(255, 79, 79, 0.75);
    animation: console-err-pulse 1s infinite;
    flex-shrink: 0;
  }

  @keyframes console-err-pulse {
    0% {
      background: #ff4f4f;
      box-shadow: 0 0 4px rgba(255, 79, 79, 0.6);
    }
    50% {
      background: #ffc2a8;
      box-shadow: 0 0 10px rgba(255, 194, 168, 0.95);
    }
    100% {
      background: #ff4f4f;
      box-shadow: 0 0 4px rgba(255, 79, 79, 0.6);
    }
  }

  .bar-controls {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-right: 5px;
  }

  .ctrl-btn {
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: #bbb;
    font-size: 13px;
    font-weight: 700;
    line-height: 20px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .ctrl-btn:hover {
    background: #555;
    color: #fff;
  }
  .ctrl-btn.active {
    background: #555;
    color: #fff;
  }
  .ctl-ico {
    width: 12px;
    height: 12px;
    fill: currentColor;
  }

  .panel-body {
    flex: 1;
    min-height: 0;
    position: relative;
    overflow: hidden;
  }
  .panel-body.hidden {
    display: none;
  }

  .tab-pane {
    height: 100%;
    width: 100%;
    overflow: hidden;
  }
  .tab-pane.hidden {
    display: none;
  }
</style>
