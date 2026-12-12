<script lang="ts">
  import { tick } from 'svelte';
  import { session, type ConsoleLine } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { sanitizeHtml } from './sanitize';

  interface Props {
    active?: boolean;
  }
  let { active = true }: Props = $props();

  const HISTORY_KEY = 'screeps-client.consoleHistory.v1';
  const MAX_HISTORY = 50;

  type KindFilter = 'all' | 'logs' | 'errors';

  let kindFilter = $state<KindFilter>('all');
  let shardOnly = $state(false);
  let autoScroll = $state(true);
  let inputText = $state('');

  let history = $state<string[]>(loadHistory());
  let historyIdx = $state(-1);
  let draftBeforeHistory = '';

  let listEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLTextAreaElement | null>(null);
  let programmaticScroll = false;

  function loadHistory(): string[] {
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (Array.isArray(parsed)) {
        return parsed.filter((x): x is string => typeof x === 'string').slice(-MAX_HISTORY);
      }
    } catch {
      /* ignore */
    }
    return [];
  }

  function saveHistory(list: string[]) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(-MAX_HISTORY)));
    } catch {
      /* ignore */
    }
  }

  let filteredLines = $derived.by(() => {
    const lines = session.consoleLines;
    const sh = session.shard;
    const useShard = shardOnly && session.shards.length > 0 && sh;
    return lines.filter((line) => {
      if (useShard && line.shard && line.shard !== sh) return false;
      if (kindFilter === 'errors') return line.kind === 'error';
      if (kindFilter === 'logs') return line.kind !== 'error';
      return true;
    });
  });

  let errorCount = $derived(session.consoleLines.reduce((n, l) => n + (l.kind === 'error' ? 1 : 0), 0));

  function formatTime(ts: number): string {
    const d = new Date(ts);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    const s = String(d.getSeconds()).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  async function scrollToBottom() {
    await tick();
    if (!listEl) return;
    programmaticScroll = true;
    listEl.scrollTop = listEl.scrollHeight;
    requestAnimationFrame(() => {
      programmaticScroll = false;
    });
  }

  $effect(() => {
    // React to new lines, filter changes, or tab becoming visible
    const len = filteredLines.length;
    const lastId = len > 0 ? filteredLines[len - 1].id : 0;
    void lastId;
    if (active && autoScroll && listEl) {
      scrollToBottom();
    }
  });

  function onScroll() {
    if (!listEl || programmaticScroll) return;
    const distFromBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight;
    const pinned = distFromBottom <= 24;
    if (!pinned && autoScroll) {
      autoScroll = false;
    } else if (pinned && !autoScroll) {
      autoScroll = true;
    }
  }

  function toggleAutoScroll() {
    autoScroll = !autoScroll;
    if (autoScroll) scrollToBottom();
  }

  function resizeTextarea() {
    if (!inputEl) return;
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(84, Math.max(20, inputEl.scrollHeight)) + 'px';
  }

  async function submitInput() {
    const expr = inputText.trim();
    if (!expr) return;
    if (history[history.length - 1] !== expr) {
      history = [...history.slice(-(MAX_HISTORY - 1)), expr];
      saveHistory(history);
    }
    historyIdx = -1;
    draftBeforeHistory = '';
    inputText = '';
    await tick();
    resizeTextarea();
    autoScroll = true;
    await session.execConsole(expr);
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitInput();
      return;
    }
    if (e.key === 'ArrowUp' && inputEl) {
      const pos = inputEl.selectionStart ?? 0;
      const before = inputText.slice(0, pos);
      if (!before.includes('\n') && history.length > 0) {
        e.preventDefault();
        if (historyIdx === -1) {
          draftBeforeHistory = inputText;
          historyIdx = history.length - 1;
        } else if (historyIdx > 0) {
          historyIdx--;
        }
        inputText = history[historyIdx];
        tick().then(() => {
          resizeTextarea();
          if (inputEl) inputEl.setSelectionRange(inputText.length, inputText.length);
        });
      }
      return;
    }
    if (e.key === 'ArrowDown' && inputEl) {
      const pos = inputEl.selectionEnd ?? inputText.length;
      const after = inputText.slice(pos);
      if (!after.includes('\n') && historyIdx !== -1) {
        e.preventDefault();
        if (historyIdx < history.length - 1) {
          historyIdx++;
          inputText = history[historyIdx];
        } else {
          historyIdx = -1;
          inputText = draftBeforeHistory;
        }
        tick().then(() => {
          resizeTextarea();
          if (inputEl) inputEl.setSelectionRange(inputText.length, inputText.length);
        });
      }
    }
  }

  const htmlCache = new Map<number, string>();
  function renderHtml(line: ConsoleLine): string {
    let cached = htmlCache.get(line.id);
    if (cached === undefined) {
      cached = sanitizeHtml(line.text);
      if (htmlCache.size > 1500) htmlCache.clear();
      htmlCache.set(line.id, cached);
    }
    return cached;
  }

  function handleMessageClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    // Interactive Screeps console button/element extracted from onclick sendCommand(...)
    const cmdEl = target.closest('[data-screeps-cmd]') as HTMLElement | null;
    if (cmdEl) {
      const cmd = cmdEl.getAttribute('data-screeps-cmd');
      if (cmd) {
        e.preventDefault();
        session.execConsole(cmd);
        return;
      }
    }
    const anchor = target.closest('a') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    // Support Screeps room/map links: #!/room/shard0/W3N3, #!/room/W3N3, #/room/..., #!/map/...
    const match = href.match(/^#!?\/(?:room|map2?)\/(?:([^/]+)\/)?([WE]\d+[NS]\d+)/i);
    if (match) {
      e.preventDefault();
      const [, linkShard, roomName] = match;
      if (linkShard && session.shards.some((s) => s.name === linkShard) && session.shard !== linkShard) {
        session.setShard(linkShard);
      }
      ui.page = 'world';
      ui.world?.goToRoom(roomName.toUpperCase(), { roomPx: 800 });
    }
  }

  function usesHtml(kind: ConsoleLine['kind']): boolean {
    return kind === 'log' || kind === 'result' || kind === 'highlight' || kind === 'error';
  }
</script>

<section class="console">
  <div class="tools" role="toolbar" aria-label="Console controls">
    <button
      class="tool-btn"
      onclick={() => session.clearConsole()}
      title="Clear console"
      aria-label="Clear console"
    >
      <svg viewBox="0 0 16 16" class="ico" aria-hidden="true">
        <path d="M5.5 2h5l.5 1.5H14v1H2v-1h3L5.5 2zm-2 4h9l-.7 8H4.2L3.5 6z" />
      </svg>
    </button>

    <button
      class="tool-btn"
      class:active={autoScroll}
      onclick={toggleAutoScroll}
      title={autoScroll ? 'Auto-scroll: ON (click to pause)' : 'Auto-scroll: OFF (click to pin to bottom)'}
      aria-label="Toggle auto-scroll"
      aria-pressed={autoScroll}
    >
      <svg viewBox="0 0 16 16" class="ico" aria-hidden="true">
        <path d="M7.25 2h1.5v7.2l2.4-2.4 1.06 1.06L8 12.06 3.79 7.86 4.85 6.8l2.4 2.4V2zM3 13h10v1.5H3V13z" />
      </svg>
    </button>

    <div class="tool-sep"></div>

    <button
      class="tool-btn filter-btn"
      class:active={kindFilter === 'all'}
      onclick={() => (kindFilter = 'all')}
      title="Show all messages"
    >
      ALL
    </button>
    <button
      class="tool-btn filter-btn"
      class:active={kindFilter === 'logs'}
      onclick={() => (kindFilter = 'logs')}
      title="Show logs & results only"
    >
      LOG
    </button>
    <button
      class="tool-btn filter-btn err-filter"
      class:active={kindFilter === 'errors'}
      class:has-err={errorCount > 0}
      onclick={() => (kindFilter = 'errors')}
      title={`Show errors only (${errorCount})`}
    >
      ERR
    </button>

    {#if session.shards.length > 0}
      <div class="tool-sep"></div>
      <button
        class="tool-btn filter-btn shard-btn"
        class:active={shardOnly}
        onclick={() => (shardOnly = !shardOnly)}
        title={shardOnly
          ? `Filtering to ${session.shard ?? 'current shard'} (click for all shards)`
          : 'Showing all shards (click to filter to current shard)'}
        aria-pressed={shardOnly}
      >
        {shardOnly ? (session.shard?.replace('shard', 'S') || 'SH') : 'ALL\nSH'}
      </button>
    {/if}
  </div>

  <div class="main">
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="messages" bind:this={listEl} onscroll={onScroll} onclick={handleMessageClick}>
      {#if filteredLines.length === 0}
        <div class="empty">
          {#if session.consoleLines.length === 0}
            Console ready. Enter JavaScript expressions below.
          {:else}
            No messages match the current filter.
          {/if}
        </div>
      {:else}
        {#each filteredLines as line (line.id)}
          <div class="row kind-{line.kind}">
            <span class="meta">
              <span class="ts">{formatTime(line.time)}</span>
              {#if line.shard}
                <span class="shard-tag">{line.shard}</span>
              {/if}
            </span>
            {#if line.kind === 'input'}
              <span class="prefix prefix-in" aria-hidden="true">&gt;</span>
            {:else if line.kind === 'result'}
              <span class="prefix prefix-out" aria-hidden="true">&lt;</span>
            {/if}
            <span class="body console-html">
              {#if usesHtml(line.kind)}
                {@html renderHtml(line)}
              {:else}
                {line.text}
              {/if}
            </span>
          </div>
        {/each}
      {/if}
    </div>

    <div class="input-bar">
      <span class="prompt" aria-hidden="true">&gt;</span>
      <textarea
        bind:this={inputEl}
        bind:value={inputText}
        rows="1"
        spellcheck="false"
        autocomplete="off"
        placeholder="Type console command... (Enter to run, Shift+Enter for newline, ↑/↓ history)"
        oninput={resizeTextarea}
        onkeydown={onInputKeydown}
      ></textarea>
    </div>
  </div>
</section>

<style>
  .console {
    display: flex;
    height: 100%;
    width: 100%;
    background: #2b2b2b;
    color: #ccc;
    font-family: var(--font-mono);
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
    overflow-y: auto;
    overflow-x: hidden;
  }

  .tool-btn {
    width: 31px;
    min-height: 24px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: #999;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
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
  .tool-btn.err-filter.has-err:not(.active) {
    color: #e79da7;
  }
  .tool-btn.err-filter.active {
    background: #8a4746;
    color: #ffdede;
  }
  .filter-btn {
    font-family: var(--font);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.3px;
    min-height: 20px;
    line-height: 1.1;
  }
  .shard-btn {
    white-space: pre-line;
    text-align: center;
    min-height: 24px;
  }
  .tool-sep {
    width: 22px;
    height: 1px;
    background: #4d5052;
    margin: 2px 0;
    flex-shrink: 0;
  }
  .ico {
    width: 14px;
    height: 14px;
    fill: currentColor;
  }

  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .messages {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: auto;
    border-top: 1px solid #222;
    padding-top: 3px;
    user-select: text;
  }

  .empty {
    padding: 12px 10px;
    color: #666;
    font-style: italic;
  }

  .row {
    display: block;
    padding: 2px 8px 2px 6px;
    border-bottom: 1px solid #333;
    word-break: break-word;
    user-select: text;
    line-height: 1.45;
    position: relative;
    clear: both;
  }
  .row::after {
    content: '';
    display: block;
    clear: both;
  }
  .row:hover {
    background: rgba(255, 255, 255, 0.02);
  }

  .meta {
    float: left;
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    font-size: 10px;
    color: #999;
    margin-right: 6px;
    position: relative;
    top: 2px;
    user-select: none;
  }
  .shard-tag {
    padding: 0 3px;
    border-radius: 2px;
    background: #363636;
    color: #aaa;
    font-size: 9px;
  }

  .prefix {
    float: left;
    font-weight: 700;
    font-size: 11px;
    width: 12px;
    margin-right: 4px;
    text-align: center;
    user-select: none;
  }
  .prefix-in {
    color: #888;
  }
  .prefix-out {
    color: #82a1d6;
  }

  .body {
    display: block;
    overflow: hidden;
    min-height: 1em;
    white-space: pre-wrap;
  }
  .body :global(table),
  .body :global(div),
  .body :global(p),
  .body :global(ul),
  .body :global(ol),
  .body :global(svg),
  .body :global(details) {
    white-space: normal;
  }
  .body :global(table) {
    border-collapse: collapse;
    margin: 2px 0;
  }
  .body :global(a) {
    color: var(--link);
    text-decoration: underline;
  }
  .body :global(button),
  .body :global(input[type='button']),
  .body :global(input[type='submit']) {
    background: #3f444a;
    border: 1px solid #555;
    color: #ddd;
    border-radius: 2px;
    padding: 1px 6px;
    font-size: 11px;
    cursor: pointer;
  }
  .body :global(button:hover),
  .body :global(input[type='button']:hover) {
    background: #4e555d;
  }
  .body :global(pre),
  .body :global(code) {
    font-family: var(--font-mono);
    margin: 0;
    white-space: pre;
  }

  .kind-log {
    color: #ccc;
  }
  .kind-highlight {
    color: #ffd180;
  }
  .kind-error {
    color: #e79da7;
  }
  .kind-error .meta {
    color: #92676e;
  }
  .kind-error .shard-tag {
    background: rgba(146, 103, 110, 0.2);
    color: #e79da7;
  }
  .kind-result {
    color: #82a1d6;
  }
  .kind-input {
    color: #aaa;
  }
  .kind-system {
    color: #78a178;
  }

  .input-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    background: #353535;
    border-top: 1px solid #222;
    padding: 4px 8px;
  }
  .prompt {
    color: #777;
    font-weight: 700;
    line-height: 20px;
    user-select: none;
    flex-shrink: 0;
  }
  .input-bar textarea {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    padding: 0;
    margin: 0;
    color: #ddd;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 20px;
    height: 20px;
    resize: none;
    outline: none;
    box-shadow: none;
    overflow-y: auto;
  }
  .input-bar textarea:focus {
    box-shadow: none;
  }
  .input-bar textarea::placeholder {
    color: #666;
  }
</style>
