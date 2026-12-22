<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { session } from '../../lib/state/session.svelte';
  import type { PanelDock } from '../../lib/state/config';
  import { t, type PanelKey } from '../../lib/i18n/index.svelte';
  import Script from './Script.svelte';
  import Console from './Console.svelte';
  import Memory from './Memory.svelte';

  interface Props {
    centerEl?: HTMLDivElement | null;
  }
  let { centerEl = null }: Props = $props();

  const HEIGHT_KEY = 'screeps-client.bottomHeight.v1';
  const MIN_HEIGHT = 130;
  const TAB_BAR_HEIGHT = 30;
  const SIDE_COLLAPSED_WIDTH = 30;
  const MIN_SIDE_WIDTH = 260;
  const MIN_MAP_WIDTH = 240;

  type TabId = 'script' | 'console' | 'memory';

  const tabs: { id: TabId; labelKey: PanelKey }[] = [
    { id: 'script', labelKey: 'panel.script' },
    { id: 'console', labelKey: 'panel.console' },
    { id: 'memory', labelKey: 'panel.memory' },
  ];

  // Lazily mount each tab on first open, then preserve state across tab switches
  let mounted = $state<Record<TabId, boolean>>({
    script: false,
    console: false,
    memory: false,
  });

  // Track total body width (Map + Aside + Console), then subtract Aside width for available split space
  let bodyWidth = $state(typeof window !== 'undefined' ? Math.max(800, window.innerWidth) : 1280);
  let centerWidth = $derived(Math.max(500, bodyWidth - (ui.asideOpen ? 224 : 0)));

  let dock = $derived<PanelDock>(session.settings.panelDock);
  let isSide = $derived(dock === 'left' || dock === 'right');

  function maxSideWidth(): number {
    return Math.max(MIN_SIDE_WIDTH, Math.floor(centerWidth - MIN_MAP_WIDTH));
  }

  function clampSideWidth(w: number): number {
    return Math.min(maxSideWidth(), Math.max(MIN_SIDE_WIDTH, Math.round(w)));
  }

  let sideWidthPx = $derived(clampSideWidth(session.settings.panelSideRatio * centerWidth));

  // Resize & maximize state
  let dragging = $state(false);
  let dragAxis: 'y' | 'x' = 'y';
  let dragPending = false;
  let dragWasCollapsed = false;
  let suppressNextClick = false;
  let maximized = $state(false);
  let heightBeforeMax = 260;
  let ratioBeforeMax = 0.36;
  let dragStartPos = 0;
  let dragStartSize = 260;
  let dragRaf = 0;
  let pendingDragClientPos = 0;
  let hasPendingDragMove = false;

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

  function setDock(next: PanelDock) {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (session.settings.panelDock === next) return;
    maximized = false;
    session.settings.panelDock = next;
    session.saveSettings();
    if (!ui.bottomOpen) ui.bottomOpen = true;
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
    if (isSide) {
      if (!ui.bottomOpen) {
        ratioBeforeMax = session.settings.panelSideRatio;
        ui.bottomOpen = true;
        session.settings.panelSideRatio = 0.65;
        maximized = true;
        return;
      }
      if (maximized) {
        session.settings.panelSideRatio = Math.min(0.75, Math.max(0.18, ratioBeforeMax));
        maximized = false;
        session.saveSettings();
      } else {
        ratioBeforeMax = session.settings.panelSideRatio;
        session.settings.panelSideRatio = 0.65;
        maximized = true;
      }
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

  function resetSplitRatio() {
    const next = Math.abs(session.settings.panelSideRatio - 0.5) < 0.03 ? 0.36 : 0.5;
    session.settings.panelSideRatio = next;
    maximized = false;
    session.saveSettings();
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

  function beginDragSession(axis: 'x' | 'y', clientPos: number, immediate: boolean) {
    dragAxis = axis;
    dragStartPos = clientPos;
    dragWasCollapsed = !ui.bottomOpen;
    if (axis === 'y') {
      dragStartSize = ui.bottomOpen ? ui.bottomHeight : TAB_BAR_HEIGHT;
    } else {
      dragStartSize = ui.bottomOpen ? sideWidthPx : SIDE_COLLAPSED_WIDTH;
    }
    if (immediate) {
      dragging = true;
      ui.panelResizing = true;
      dragPending = false;
      maximized = false;
      document.body.style.cursor = axis === 'y' ? 'ns-resize' : 'ew-resize';
    } else {
      dragPending = true;
    }
    attachDragListeners();
  }

  function onResizeHandleDown(e: PointerEvent) {
    if (!ui.bottomOpen || e.button !== 0) return;
    e.preventDefault();
    if (isSide) {
      beginDragSession('x', e.clientX, true);
    } else {
      beginDragSession('y', e.clientY, true);
    }
  }

  function onTabBarPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    if (isSide) {
      // In side-docked mode, allow dragging horizontally from empty tab-bar space too (while keeping clicks on buttons)
      const target = e.target as HTMLElement | null;
      if (target?.closest('button')) return;
      if (ui.bottomOpen) {
        e.preventDefault();
        beginDragSession('x', e.clientX, true);
      }
      return;
    }
    const target = e.target as HTMLElement | null;
    const onButton = !!target?.closest('button');
    if (!onButton && ui.bottomOpen) {
      e.preventDefault();
      beginDragSession('y', e.clientY, true);
    } else {
      // Allow dragging vertically from anywhere on the title bar (including tabs or while collapsed)
      // while preserving normal clicks when pointer moves < 4px.
      beginDragSession('y', e.clientY, false);
    }
  }

  function applyDragPosition(clientPos: number) {
    if (dragAxis === 'y') {
      const dy = dragStartPos - clientPos;
      if (dragPending) {
        if (Math.abs(dy) < 4) return;
        if (dragWasCollapsed && dy <= 0) return;
        dragPending = false;
        dragging = true;
        ui.panelResizing = true;
        maximized = false;
        suppressNextClick = true;
        if (dragWasCollapsed) ui.bottomOpen = true;
        document.body.style.cursor = 'ns-resize';
      }
      if (!dragging) return;
      const rawH = dragStartSize + dy;
      if (rawH < MIN_HEIGHT * 0.55) {
        ui.bottomOpen = false;
        return;
      }
      if (!ui.bottomOpen) ui.bottomOpen = true;
      const nextH = clampHeight(rawH);
      if (nextH !== ui.bottomHeight) ui.bottomHeight = nextH;
    } else {
      const dx = dock === 'left' ? clientPos - dragStartPos : dragStartPos - clientPos;
      if (dragPending) {
        if (Math.abs(dx) < 4) return;
        dragPending = false;
        dragging = true;
        ui.panelResizing = true;
        maximized = false;
        suppressNextClick = true;
        if (dragWasCollapsed) ui.bottomOpen = true;
        document.body.style.cursor = 'ew-resize';
      }
      if (!dragging) return;
      const rawW = dragStartSize + dx;
      if (rawW < MIN_SIDE_WIDTH * 0.45) {
        ui.bottomOpen = false;
        return;
      }
      if (!ui.bottomOpen) ui.bottomOpen = true;
      const clampedW = clampSideWidth(rawW);
      const cw = Math.max(1, centerWidth);
      const nextRatio = Math.min(0.75, Math.max(0.18, clampedW / cw));
      if (Math.abs(nextRatio - session.settings.panelSideRatio) > 0.0005) {
        session.settings.panelSideRatio = nextRatio;
      }
    }
  }

  function onDragMove(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      onDragEnd();
      return;
    }
    pendingDragClientPos = dragAxis === 'y' ? e.clientY : e.clientX;
    hasPendingDragMove = true;
    if (!dragRaf) {
      dragRaf = requestAnimationFrame(() => {
        dragRaf = 0;
        if (!hasPendingDragMove) return;
        hasPendingDragMove = false;
        applyDragPosition(pendingDragClientPos);
      });
    }
  }

  function onDragEnd() {
    if (dragRaf) {
      cancelAnimationFrame(dragRaf);
      dragRaf = 0;
    }
    if (hasPendingDragMove) {
      hasPendingDragMove = false;
      applyDragPosition(pendingDragClientPos);
    }
    if (!dragging && !dragPending) return;
    const wasDragging = dragging;
    const axis = dragAxis;
    dragging = false;
    dragPending = false;
    ui.panelResizing = false;
    document.body.style.cursor = '';
    detachDragListeners();
    if (wasDragging) {
      if (ui.bottomOpen) {
        if (axis === 'y') saveHeight(ui.bottomHeight);
        else session.saveSettings();
      }
      setTimeout(() => {
        suppressNextClick = false;
      }, 0);
    }
  }

  function onWindowResize() {
    if (centerEl) {
      bodyWidth = Math.max(500, centerEl.clientWidth);
    }
    if (!isSide) {
      if (maximized && ui.bottomOpen) {
        ui.bottomHeight = maxHeight();
      } else {
        ui.bottomHeight = clampHeight(ui.bottomHeight);
      }
    }
  }

  $effect(() => {
    const el = centerEl;
    if (!el) return;
    bodyWidth = Math.max(500, el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 100) bodyWidth = w;
    });
    ro.observe(el);
    return () => ro.disconnect();
  });

  onMount(() => {
    ui.bottomHeight = loadHeight();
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

  let panelStyle = $derived(
    isSide
      ? `width:${ui.bottomOpen ? sideWidthPx : SIDE_COLLAPSED_WIDTH}px`
      : `height:${ui.bottomOpen ? ui.bottomHeight : TAB_BAR_HEIGHT}px`,
  );

  let splitPctLabel = $derived(`${Math.round((sideWidthPx / Math.max(1, centerWidth)) * 100)}%`);
</script>

<section
  class="editor-panel dock-{dock}"
  class:side={isSide}
  class:collapsed={!ui.bottomOpen}
  class:dragging
  style={panelStyle}
>
  {#if ui.bottomOpen}
    <div
      class="resize-handle"
      class:handle-top={!isSide}
      class:handle-right={dock === 'left'}
      class:handle-left={dock === 'right'}
      role="separator"
      aria-orientation={isSide ? 'vertical' : 'horizontal'}
      aria-label={isSide ? t('panel.resizeSplitAria') : t('panel.resizeHeightAria')}
      title={isSide ? t('panel.resizeSplitTitle', { pct: splitPctLabel }) : t('panel.resizeHeightTitle')}
      onpointerdown={onResizeHandleDown}
      ondblclick={() => isSide && resetSplitRatio()}
    >
      {#if isSide}
        <span class="split-grip" aria-hidden="true"></span>
      {/if}
    </div>
  {/if}

  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="tab-bar"
    class:vertical-bar={isSide && !ui.bottomOpen}
    role="tablist"
    aria-label={t('panel.tabsAria')}
    onpointerdown={onTabBarPointerDown}
  >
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
          <span>{t(tab.labelKey)}</span>
          {#if tab.id === 'console' && hasUnreadError}
            <span class="err-pulse" title={t('panel.newConsoleError')} aria-label={t('panel.newConsoleError')}></span>
          {/if}
        </button>
      {/each}
    </div>

    <div class="bar-controls">
      {#if !isSide || ui.bottomOpen}
        <div class="dock-group" role="group" aria-label={t('panel.dockPositionAria')}>
          <button
            type="button"
            class="ctrl-btn"
            class:active={dock === 'left'}
            title={t('panel.dockLeftTitle')}
            aria-label={t('panel.dockLeftAria')}
            onclick={() => setDock('left')}
          >
            <svg viewBox="0 0 14 14" class="ctl-ico" aria-hidden="true">
              <path d="M1 2h12v10H1V2zm1.2 1.2v7.6h3.6V3.2H2.2zm4.8 0v7.6h4.8V3.2H7z" />
              <rect x="2.2" y="3.2" width="3.6" height="7.6" />
            </svg>
          </button>
          <button
            type="button"
            class="ctrl-btn"
            class:active={dock === 'bottom'}
            title={t('panel.dockBottomTitle')}
            aria-label={t('panel.dockBottomAria')}
            onclick={() => setDock('bottom')}
          >
            <svg viewBox="0 0 14 14" class="ctl-ico" aria-hidden="true">
              <path d="M1 2h12v10H1V2zm1.2 1.2v4h9.6v-4H2.2zm0 5.2v2.4h9.6V8.4H2.2z" />
              <rect x="2.2" y="8.2" width="9.6" height="2.6" />
            </svg>
          </button>
          <button
            type="button"
            class="ctrl-btn"
            class:active={dock === 'right'}
            title={t('panel.dockRightTitle')}
            aria-label={t('panel.dockRightAria')}
            onclick={() => setDock('right')}
          >
            <svg viewBox="0 0 14 14" class="ctl-ico" aria-hidden="true">
              <path d="M1 2h12v10H1V2zm1.2 1.2v7.6H7V3.2H2.2zm6 0v7.6h3.6V3.2H8.2z" />
              <rect x="8.2" y="3.2" width="3.6" height="7.6" />
            </svg>
          </button>
        </div>

        <span class="ctrl-sep" aria-hidden="true"></span>

        <button
          type="button"
          class="ctrl-btn"
          class:active={maximized && ui.bottomOpen}
          onclick={toggleMaximize}
          title={maximized && ui.bottomOpen ? t('panel.restoreSize') : t('panel.maximize')}
          aria-label={maximized && ui.bottomOpen ? t('panel.restoreSize') : t('panel.maximize')}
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
      {/if}

      <button
        type="button"
        class="ctrl-btn"
        onclick={toggleOpen}
        title={ui.bottomOpen ? t('panel.collapseTitle') : t('panel.expandTitle')}
        aria-label={ui.bottomOpen ? t('panel.collapseAria') : t('panel.expandAria')}
      >
        {#if isSide}
          {#if dock === 'left'}
            {ui.bottomOpen ? '«' : '»'}
          {:else}
            {ui.bottomOpen ? '»' : '«'}
          {/if}
        {:else}
          {ui.bottomOpen ? '_' : '^'}
        {/if}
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
  .editor-panel.side {
    height: 100%;
    min-width: 30px;
    box-shadow: none;
  }
  .editor-panel.dock-left {
    border-right: 1px solid #444;
    box-shadow: 2px 0 8px rgba(0, 0, 0, 0.28);
  }
  .editor-panel.dock-right {
    border-left: 1px solid #444;
    box-shadow: -2px 0 8px rgba(0, 0, 0, 0.28);
  }

  /* Resize handles: top for bottom-dock, left/right vertical divider for side-dock */
  .resize-handle {
    position: absolute;
    z-index: 40;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.12s;
  }
  .resize-handle.handle-top {
    top: -2px;
    left: 0;
    right: 0;
    height: 5px;
    cursor: ns-resize;
  }
  .resize-handle.handle-right {
    top: 0;
    bottom: 0;
    right: -4px;
    width: 8px;
    cursor: ew-resize;
  }
  .resize-handle.handle-left {
    top: 0;
    bottom: 0;
    left: -4px;
    width: 8px;
    cursor: ew-resize;
  }
  .resize-handle:hover,
  .editor-panel.dragging .resize-handle {
    background: rgba(121, 134, 203, 0.55);
  }
  .split-grip {
    width: 2px;
    height: 36px;
    border-radius: 1px;
    background: rgba(255, 255, 255, 0.25);
    pointer-events: none;
  }
  .resize-handle:hover .split-grip,
  .editor-panel.dragging .split-grip {
    background: #fff;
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
    overflow: hidden;
  }
  .editor-panel.side .tab-bar {
    border-top: none;
    border-bottom: 1px solid #2b2b2b;
    cursor: ew-resize;
  }
  .tab-bar.vertical-bar {
    height: 100%;
    flex: 1 1 auto;
    width: 30px;
    flex-direction: column;
    align-items: stretch;
    justify-content: space-between;
    cursor: pointer;
    padding: 4px 0;
  }

  .tabs {
    display: flex;
    align-items: stretch;
    min-width: 0;
  }
  .tab-bar.vertical-bar .tabs {
    flex-direction: column;
    gap: 2px;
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
  .editor-panel.side .tab {
    width: auto;
    min-width: 58px;
    padding: 0 10px;
    font-size: 12px;
  }
  .tab-bar.vertical-bar .tab {
    width: 30px;
    min-width: 0;
    height: auto;
    line-height: 1;
    padding: 10px 4px;
    border-right: none;
    border-bottom: 1px solid #3a3a3a;
    writing-mode: vertical-rl;
    text-orientation: mixed;
    font-size: 11px;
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
    gap: 3px;
    padding-right: 5px;
    flex-shrink: 0;
  }
  .tab-bar.vertical-bar .bar-controls {
    flex-direction: column;
    padding-right: 0;
    padding-bottom: 4px;
  }

  .dock-group {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    background: rgba(0, 0, 0, 0.22);
    border-radius: 2px;
    padding: 1px;
  }
  .ctrl-sep {
    width: 1px;
    height: 14px;
    background: #585858;
    margin: 0 2px;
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
    background: #3f51b5;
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
