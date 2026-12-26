<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { session, type ConsoleLine } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import type { ConsoleButtonConfig } from '../../lib/state/config';
  import { sanitizeHtml } from './sanitize';
  import {
    getConsoleCompletions,
    type ConsoleCompletionResult,
    type ConsoleSuggestion,
  } from './screepsAutocomplete';

  interface Props {
    active?: boolean;
  }
  let { active = true }: Props = $props();

  const HISTORY_KEY = 'screeps-client.consoleHistory.v1';
  const MAX_HISTORY = 100;

  type KindFilter = 'all' | 'logs' | 'errors';

  let kindFilter = $state<KindFilter>('all');
  let shardOnly = $state(false);
  let autoScroll = $state(true);
  let inputText = $state('');

  let history = $state<string[]>(loadHistory());
  let historyIdx = $state(-1);
  let draftBeforeHistory = '';

  // Deduplicated history drawer state
  let historyOpen = $state(false);
  let historyFilter = $state('');

  // Live autocomplete state
  let acResult = $state<ConsoleCompletionResult | null>(null);
  let acIdx = $state(0);
  let acNavigated = $state(false);

  let listEl = $state<HTMLDivElement | null>(null);
  let inputBarEl = $state<HTMLDivElement | null>(null);
  let inputEl = $state<HTMLTextAreaElement | null>(null);
  let programmaticScroll = false;

  /** Deduplicate command history keeping only the most recent occurrence of each unique command. */
  function dedupeHistory(list: string[]): string[] {
    const seen = new Set<string>();
    const rev: string[] = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const cmd = typeof list[i] === 'string' ? list[i].trim() : '';
      if (!cmd || seen.has(cmd)) continue;
      seen.add(cmd);
      rev.push(cmd);
      if (rev.length >= MAX_HISTORY) break;
    }
    return rev.reverse();
  }

  function loadHistory(): string[] {
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (Array.isArray(parsed)) {
        const clean = dedupeHistory(parsed);
        if (clean.length !== parsed.length) saveHistory(clean);
        return clean;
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

  function recordHistory(expr: string) {
    const clean = expr.trim();
    if (!clean) return;
    const next = [...history.filter((h) => h !== clean), clean].slice(-MAX_HISTORY);
    history = next;
    saveHistory(next);
  }

  function removeHistoryEntry(cmd: string) {
    history = history.filter((h) => h !== cmd);
    saveHistory(history);
    historyIdx = -1;
  }

  function clearHistory() {
    history = [];
    saveHistory([]);
    historyIdx = -1;
    historyFilter = '';
  }

  let historyNewestFirst = $derived.by(() => {
    const q = historyFilter.trim().toLowerCase();
    const rev = [...history].reverse();
    return q ? rev.filter((c) => c.toLowerCase().includes(q)) : rev;
  });

  function collectLiveCompletionCtx() {
    const rooms = new Set<string>();
    const creeps = new Set<string>();
    const flags = new Set<string>();
    const powerCreeps = new Set<string>();
    const w = ui.world;
    if (w) {
      for (const [roomName, detail] of w.details) {
        rooms.add(roomName);
        for (const obj of detail.state.objects.values()) {
          if (!obj.name) continue;
          if (obj.type === 'creep') creeps.add(String(obj.name));
          else if (obj.type === 'powerCreep') powerCreeps.add(String(obj.name));
        }
        for (const f of detail.state.flags) {
          if (f.name) flags.add(String(f.name));
        }
      }
    }
    return {
      history,
      rooms: [...rooms].sort(),
      creeps: [...creeps].sort(),
      flags: [...flags].sort(),
      powerCreeps: [...powerCreeps].sort(),
    };
  }

  function closeAutocomplete() {
    acResult = null;
    acIdx = 0;
    acNavigated = false;
  }

  function updateAutocomplete(explicit = false) {
    if (!inputEl) {
      closeAutocomplete();
      return;
    }
    const cursor = inputEl.selectionStart ?? inputText.length;
    if (!explicit && inputEl.selectionStart !== inputEl.selectionEnd) {
      closeAutocomplete();
      return;
    }
    const res = getConsoleCompletions(inputText, cursor, collectLiveCompletionCtx(), explicit);
    if (!res || res.items.length === 0) {
      closeAutocomplete();
      return;
    }
    acResult = res;
    acIdx = 0;
    acNavigated = false;
  }

  async function applySuggestion(item: ConsoleSuggestion) {
    if (!acResult) return;
    let nextText: string;
    let nextPos: number;
    if (item.kind === 'history') {
      nextText = item.insertText;
      nextPos = nextText.length;
    } else {
      nextText = inputText.slice(0, acResult.from) + item.insertText + inputText.slice(acResult.to);
      nextPos = acResult.from + item.insertText.length;
    }
    inputText = nextText;
    if (inputEl) inputEl.value = nextText;
    closeAutocomplete();
    historyOpen = false;
    await tick();
    resizeTextarea();
    if (inputEl) {
      inputEl.focus();
      inputEl.setSelectionRange(nextPos, nextPos);
    }
  }

  function onTextareaInput() {
    resizeTextarea();
    historyIdx = -1;
    historyOpen = false;
    updateAutocomplete(false);
  }

  async function fillFromHistory(cmd: string, runImmediately = false) {
    historyOpen = false;
    closeAutocomplete();
    if (runImmediately) {
      recordHistory(cmd);
      autoScroll = true;
      await session.execConsole(cmd);
      return;
    }
    inputText = cmd;
    if (inputEl) inputEl.value = cmd;
    await tick();
    resizeTextarea();
    if (inputEl) {
      inputEl.focus();
      inputEl.setSelectionRange(cmd.length, cmd.length);
    }
  }

  async function runCustomButton(btn: ConsoleButtonConfig, e: MouseEvent) {
    const cmd = btn.command.trim();
    if (!cmd) {
      ui.openSettingsSection('consoleButtons');
      return;
    }
    if (e.shiftKey) {
      await fillFromHistory(cmd, false);
      return;
    }
    recordHistory(cmd);
    autoScroll = true;
    await session.execConsole(cmd);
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
    const expr = (inputEl?.value ?? inputText).trim();
    if (!expr) return;
    recordHistory(expr);
    historyIdx = -1;
    draftBeforeHistory = '';
    inputText = '';
    if (inputEl) inputEl.value = '';
    closeAutocomplete();
    historyOpen = false;
    await tick();
    resizeTextarea();
    autoScroll = true;
    await session.execConsole(expr);
  }

  function onInputKeydown(e: KeyboardEvent) {
    // Ctrl+Space explicitly opens Screeps autocomplete
    if (e.ctrlKey && e.code === 'Space') {
      e.preventDefault();
      historyOpen = false;
      updateAutocomplete(true);
      return;
    }

    if (e.key === 'Escape') {
      if (acResult || historyOpen) {
        e.preventDefault();
        closeAutocomplete();
        historyOpen = false;
        return;
      }
    }

    // Autocomplete navigation & acceptance
    if (acResult && acResult.items.length > 0) {
      if (e.key === 'Tab') {
        e.preventDefault();
        applySuggestion(acResult.items[acIdx] ?? acResult.items[0]);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        acNavigated = true;
        acIdx = (acIdx + 1) % acResult.items.length;
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        acNavigated = true;
        acIdx = (acIdx - 1 + acResult.items.length) % acResult.items.length;
        return;
      }
      if ((e.key === 'Enter' || e.keyCode === 13) && !e.shiftKey && acNavigated) {
        const chosen = acResult.items[acIdx];
        if (chosen && chosen.insertText !== inputText.trim()) {
          e.preventDefault();
          applySuggestion(chosen);
          return;
        }
      }
    }

    if ((e.key === 'Enter' || e.keyCode === 13) && !e.shiftKey) {
      e.preventDefault();
      submitInput();
      return;
    }
    if (e.key === 'ArrowUp' && inputEl) {
      const pos = inputEl.selectionStart ?? 0;
      const before = inputText.slice(0, pos);
      if (!before.includes('\n') && history.length > 0) {
        e.preventDefault();
        closeAutocomplete();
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
        closeAutocomplete();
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

  function navigateRoomHref(href: string): boolean {
    const match = href.match(/^#!?\/(?:room|map2?)\/(?:([^/]+)\/)?([WE]\d+[NS]\d+)/i);
    if (!match) return false;
    const [, linkShard, roomName] = match;
    if (linkShard && session.shards.some((s) => s.name === linkShard) && session.shard !== linkShard) {
      session.setShard(linkShard);
    }
    ui.page = 'world';
    ui.world?.goToRoom(roomName.toUpperCase(), { roomPx: 800 });
    return true;
  }

  function isOwnProxyUrl(url: string): boolean {
    return (
      url.startsWith('sproxy://') ||
      url.includes('sproxy.localhost') ||
      url.startsWith('/__proxy/') ||
      url.includes('/__proxy/')
    );
  }

  function isConsoleApiUrl(url: string): boolean {
    if (!url || isOwnProxyUrl(url)) return false;
    return /(?:^|\/)api\/user\/console(?:\?|$)/i.test(url) || /(?:^|\/)user\/console(?:\?|$)/i.test(url);
  }

  function extractConsolePayload(body: any): { expression: string; shard?: string } | null {
    if (!body) return null;
    if (typeof body === 'string') {
      const trimmed = body.trim();
      if (!trimmed) return null;
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed.expression === 'string') {
            return {
              expression: parsed.expression,
              shard: typeof parsed.shard === 'string' && parsed.shard ? parsed.shard : undefined,
            };
          }
        } catch {
          /* ignore */
        }
      }
      if (trimmed.includes('expression=')) {
        try {
          const params = new URLSearchParams(trimmed);
          const expr = params.get('expression');
          const shard = params.get('shard') || undefined;
          if (expr) return { expression: expr, shard };
        } catch {
          /* ignore */
        }
      }
      return null;
    }
    if (body instanceof URLSearchParams) {
      const expr = body.get('expression');
      const shard = body.get('shard') || undefined;
      return expr ? { expression: expr, shard } : null;
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const expr = body.get('expression');
      const shard = body.get('shard');
      return typeof expr === 'string' && expr
        ? { expression: expr, shard: typeof shard === 'string' && shard ? shard : undefined }
        : null;
    }
    if (typeof body === 'object' && typeof body.expression === 'string') {
      return {
        expression: body.expression,
        shard: typeof body.shard === 'string' && body.shard ? body.shard : undefined,
      };
    }
    return null;
  }

  function makeAngularPromise<T>(p: Promise<T>): Promise<T> & { success: (fn: (d: any) => void) => any; error: (fn: (e: any) => void) => any } {
    const wrapped = p as any;
    wrapped.success = (fn: (d: any) => void) => {
      p.then((res: any) => fn(res?.data ?? res));
      return wrapped;
    };
    wrapped.error = (fn: (e: any) => void) => {
      p.catch((err) => fn(err));
      return wrapped;
    };
    return wrapped;
  }

  function stripApiPrefix(path: string): string {
    return path.replace(/^https?:\/\/[^/]+/i, '').replace(/^\/?api\//i, '').replace(/^\//, '');
  }

  /**
   * Persistent official-Screeps-compatible Angular / jQuery / Ace / Console runtime bridge
   * for interactive console HTML dashboards, preset buttons, forms, and selects.
   */
  function createAngularBridge() {
    let commandVal = '';

    const aceEditor = {
      setValue(v: string) {
        consoleState.command = String(v ?? '');
      },
      getValue() {
        return commandVal || inputEl?.value || inputText;
      },
      focus() {
        inputEl?.focus();
      },
      navigateLineEnd() {},
      session: {
        setValue(v: string) {
          consoleState.command = String(v ?? '');
        },
        getValue() {
          return commandVal || inputEl?.value || inputText;
        },
      },
    };

    const consoleState = {
      get command() {
        return commandVal || inputEl?.value || inputText;
      },
      set command(v: string) {
        commandVal = String(v ?? '');
        inputText = commandVal;
        if (inputEl) inputEl.value = commandVal;
        tick().then(() => {
          resizeTextarea();
        });
      },
      sendCommand(expr?: string, shardOrUserId?: string) {
        const cmd = expr !== undefined ? String(expr) : commandVal || inputEl?.value || inputText;
        if (cmd && cmd.trim()) {
          // Official Console.sendCommand(expr, userId) passes userId as 2nd arg; only forward explicit shard names
          const explicitShard =
            shardOrUserId && session.shards.some((s) => s.name === shardOrUserId)
              ? shardOrUserId
              : undefined;
          autoScroll = true;
          void session.execConsole(cmd, explicitShard);
          commandVal = '';
          if (expr === undefined) {
            inputText = '';
            if (inputEl) inputEl.value = '';
            tick().then(() => resizeTextarea());
          }
        }
      },
      keydown(t: any) {
        if (t && (t.keyCode === 13 || t.key === 'Enter')) {
          consoleState.sendCommand();
          if (t.editor?.setValue) t.editor.setValue('');
        }
      },
      getMessages() {
        return session.consoleLines;
      },
      clear() {
        session.clearConsole();
      },
      isEnabled() {
        return true;
      },
      ace: aceEditor,
    };

    const gameService = {
      get player() {
        return session.userId;
      },
      get shard() {
        return session.shard;
      },
      get room() {
        return ui.selectedRoom || ui.cameraRoom;
      },
    };

    const authService = {
      get Me() {
        return session.user ?? (session.userId ? { _id: session.userId, username: '' } : null);
      },
      get token() {
        return session.api?.token ?? '';
      },
    };

    const scopeObj: Record<string, any> = {
      Console: consoleState,
      sendCommand: (expr?: string, shard?: string) => consoleState.sendCommand(expr, shard),
      Game: gameService,
      Auth: authService,
      Room: {
        get roomName() {
          return ui.selectedRoom || ui.cameraRoom;
        },
      },
      $apply(fn?: () => void) {
        if (typeof fn === 'function') fn();
      },
      $evalAsync(fn?: () => void) {
        if (typeof fn === 'function') fn();
      },
      $digest() {},
      $broadcast() {},
      $watch() {
        return () => {};
      },
    };

    const apiPost = (path: string, body?: any) => {
      const urlStr = String(path || '');
      const payload = extractConsolePayload(body);
      if (urlStr.includes('console') && payload) {
        autoScroll = true;
        void session.execConsole(payload.expression, payload.shard);
        return makeAngularPromise(Promise.resolve({ ok: 1, status: 200, data: { ok: 1 } }));
      }
      const cleanPath = stripApiPrefix(urlStr);
      return makeAngularPromise(session.api?.post(cleanPath, body) ?? Promise.resolve({}));
    };

    const apiGet = (path: string, query?: any) => {
      const cleanPath = stripApiPrefix(String(path || ''));
      const params = query && typeof query === 'object' && 'params' in query ? query.params : query;
      return makeAngularPromise(session.api?.get(cleanPath, params) ?? Promise.resolve({}));
    };

    const httpFn: any = (config: any) => {
      const method = String(config?.method || 'GET').toUpperCase();
      const url = String(config?.url || '');
      if (method === 'POST' || method === 'PUT') {
        return apiPost(url, config?.data ?? config?.body);
      }
      return apiGet(url, config?.params);
    };
    httpFn.post = apiPost;
    httpFn.get = apiGet;

    const injectorObj: Record<string, any> = {
      get(serviceName: string) {
        switch (serviceName) {
          case 'Console':
            return {
              sendCommand: (expr: string, userId?: string) => consoleState.sendCommand(expr, userId),
              messages: session.consoleLines,
              enabled: true,
            };
          case 'Api':
            return { post: apiPost, get: apiGet };
          case '$http':
            return httpFn;
          case 'Connection':
            return {
              sendConsoleCommand: (expr: string, userId?: string) => consoleState.sendCommand(expr, userId),
              sendCommand: (expr: string, userId?: string) => consoleState.sendCommand(expr, userId),
            };
          case 'Auth':
            return authService;
          case 'Game':
            return gameService;
          case '$routeParams':
            return {
              get shard() {
                return session.shard;
              },
              get room() {
                return ui.selectedRoom || ui.cameraRoom;
              },
            };
          case '$location':
            return {
              hash(h?: string) {
                if (h) navigateRoomHref(h.startsWith('#') ? h : `#${h}`);
                return window.location.hash;
              },
              path(p?: string) {
                if (p) navigateRoomHref(`#!${p.startsWith('/') ? p : '/' + p}`);
                return window.location.pathname;
              },
              url(u?: string) {
                if (u) navigateRoomHref(u.startsWith('#') ? u : `#!${u}`);
                return window.location.pathname + window.location.hash;
              },
            };
          case '$timeout':
            return (fn: () => void, ms = 0) => setTimeout(fn, ms);
          case 'LocalStorage':
            return {
              get(k: string, def?: any) {
                try {
                  const raw = localStorage.getItem(k);
                  return raw !== null ? JSON.parse(raw) : def;
                } catch {
                  return def;
                }
              },
              put(k: string, v: any) {
                try {
                  localStorage.setItem(k, JSON.stringify(v));
                } catch {
                  /* ignore */
                }
              },
            };
          case '$rootScope':
            return scopeObj;
          default:
            return scopeObj;
        }
      },
      invoke(fnOrArr: any) {
        if (Array.isArray(fnOrArr)) {
          const fn = fnOrArr[fnOrArr.length - 1];
          const deps = fnOrArr.slice(0, -1).map((name: string) => injectorObj.get(name));
          return typeof fn === 'function' ? fn(...deps) : undefined;
        }
        return typeof fnOrArr === 'function' ? fnOrArr() : undefined;
      },
    };

    function resolveEls(target: any, context?: Document | Element): HTMLElement[] {
      if (!target) return [];
      if (target instanceof HTMLElement) return [target];
      if (target instanceof SVGElement) return [target as unknown as HTMLElement];
      if (target === document || target === window) return document.body ? [document.body] : [];
      if (typeof target === 'string') {
        const trimmed = target.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('<')) {
          const tpl = document.createElement('template');
          tpl.innerHTML = trimmed;
          return Array.from(tpl.content.children) as HTMLElement[];
        }
        try {
          return Array.from((context || document).querySelectorAll(trimmed)) as HTMLElement[];
        } catch {
          return [];
        }
      }
      if (Array.isArray(target) || (typeof target === 'object' && typeof target.length === 'number')) {
        const out: HTMLElement[] = [];
        for (let i = 0; i < target.length; i++) {
          const item = target[i];
          if (item instanceof HTMLElement || item instanceof SVGElement) {
            out.push(item as HTMLElement);
          }
        }
        return out;
      }
      return [];
    }

    function wrapElements(target: any, context?: Document | Element): any {
      if (typeof target === 'function') {
        queueMicrotask(() => target(jq));
        return wrapElements(document);
      }
      const els = resolveEls(target, context);
      const first = els[0] ?? null;

      const wrapper: Record<string | number | symbol, any> = {
        length: els.length,
        [Symbol.iterator]: () => els[Symbol.iterator](),
        injector: () => injectorObj,
        scope: () => scopeObj,
        isolateScope: () => scopeObj,
        controller: () => consoleState,
        get: (idx?: number) => (idx === undefined ? els.slice() : els[idx < 0 ? els.length + idx : idx]),
        toArray: () => els.slice(),
        eq: (idx: number) => wrapElements(els[idx < 0 ? els.length + idx : idx] ?? null),
        first: () => wrapElements(els[0] ?? null),
        last: () => wrapElements(els[els.length - 1] ?? null),
        find: (sel: string) => {
          const found: HTMLElement[] = [];
          for (const el of els) {
            try {
              for (const match of el.querySelectorAll(sel)) {
                if (!found.includes(match as HTMLElement)) found.push(match as HTMLElement);
              }
            } catch {
              /* ignore */
            }
          }
          return wrapElements(found);
        },
        filter: (sel: string | ((idx: number, el: HTMLElement) => boolean)) => {
          if (typeof sel === 'function') {
            return wrapElements(els.filter((el, i) => sel.call(el, i, el)));
          }
          return wrapElements(
            els.filter((el) => {
              try {
                return el.matches(sel);
              } catch {
                return false;
              }
            }),
          );
        },
        closest: (sel: string) => {
          const found: HTMLElement[] = [];
          for (const el of els) {
            try {
              const m = el.closest(sel) as HTMLElement | null;
              if (m && !found.includes(m)) found.push(m);
            } catch {
              /* ignore */
            }
          }
          return wrapElements(found);
        },
        parent: () => wrapElements(els.map((el) => el.parentElement).filter(Boolean)),
        children: (sel?: string) => {
          const kids: HTMLElement[] = [];
          for (const el of els) {
            for (const c of Array.from(el.children) as HTMLElement[]) {
              if (!sel || c.matches(sel)) kids.push(c);
            }
          }
          return wrapElements(kids);
        },
        siblings: (sel?: string) => {
          const sibs: HTMLElement[] = [];
          for (const el of els) {
            const p = el.parentElement;
            if (!p) continue;
            for (const c of Array.from(p.children) as HTMLElement[]) {
              if (c !== el && (!sel || c.matches(sel)) && !sibs.includes(c)) sibs.push(c);
            }
          }
          return wrapElements(sibs);
        },
        next: (sel?: string) =>
          wrapElements(
            els
              .map((el) => el.nextElementSibling as HTMLElement | null)
              .filter((el): el is HTMLElement => !!el && (!sel || el.matches(sel))),
          ),
        prev: (sel?: string) =>
          wrapElements(
            els
              .map((el) => el.previousElementSibling as HTMLElement | null)
              .filter((el): el is HTMLElement => !!el && (!sel || el.matches(sel))),
          ),
        each(fn: (idx: number, el: HTMLElement) => any) {
          for (let i = 0; i < els.length; i++) {
            if (fn.call(els[i], i, els[i]) === false) break;
          }
          return wrapper;
        },
        map(fn: (idx: number, el: HTMLElement) => any) {
          return els.map((el, i) => fn.call(el, i, el));
        },
        is(sel: string) {
          if (!first) return false;
          if (sel === ':checked') return Boolean((first as HTMLInputElement).checked);
          if (sel === ':visible') return first.offsetParent !== null;
          if (sel === ':hidden') return first.offsetParent === null;
          try {
            return first.matches(sel);
          } catch {
            return false;
          }
        },
        val(v?: any) {
          if (v === undefined) {
            if (first && 'value' in first) return (first as HTMLInputElement).value;
            return consoleState.command;
          }
          const str = String(v ?? '');
          for (const el of els) {
            if ('value' in el) (el as HTMLInputElement).value = str;
            if (el.classList.contains('console-input') || el === inputEl || el === inputBarEl) {
              consoleState.command = str;
            }
          }
          if (els.length === 0) consoleState.command = str;
          return wrapper;
        },
        text(v?: any) {
          if (v === undefined) return first?.textContent ?? '';
          const str = String(v ?? '');
          for (const el of els) el.textContent = str;
          return wrapper;
        },
        html(v?: any) {
          if (v === undefined) return first?.innerHTML ?? '';
          const str = String(v ?? '');
          for (const el of els) el.innerHTML = str;
          return wrapper;
        },
        attr(k: string | Record<string, any>, v?: any) {
          if (typeof k === 'object' && k !== null) {
            for (const [ak, av] of Object.entries(k)) {
              for (const el of els) el.setAttribute(ak, String(av));
            }
            return wrapper;
          }
          if (v === undefined) return first?.getAttribute(k) ?? undefined;
          for (const el of els) el.setAttribute(k, String(v));
          return wrapper;
        },
        removeAttr(k: string) {
          for (const el of els) el.removeAttribute(k);
          return wrapper;
        },
        prop(k: string, v?: any) {
          if (v === undefined) return first ? (first as any)[k] : undefined;
          for (const el of els) (el as any)[k] = v;
          return wrapper;
        },
        data(k?: string, v?: any) {
          if (!first) return v === undefined ? undefined : wrapper;
          if (k === undefined) return { ...first.dataset };
          const camel = k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          if (v === undefined) return first.dataset[camel];
          for (const el of els) el.dataset[camel] = String(v);
          return wrapper;
        },
        css(k: string | Record<string, any>, v?: any) {
          if (typeof k === 'object' && k !== null) {
            for (const [ck, cv] of Object.entries(k)) {
              for (const el of els) (el.style as any)[ck] = String(cv);
            }
            return wrapper;
          }
          if (v === undefined) return first ? getComputedStyle(first).getPropertyValue(k) : '';
          for (const el of els) {
            if (k.includes('-')) el.style.setProperty(k, String(v));
            else (el.style as any)[k] = String(v);
          }
          return wrapper;
        },
        addClass(c: string) {
          const classes = String(c).split(/\s+/).filter(Boolean);
          for (const el of els) el.classList.add(...classes);
          return wrapper;
        },
        removeClass(c: string) {
          const classes = String(c).split(/\s+/).filter(Boolean);
          for (const el of els) el.classList.remove(...classes);
          return wrapper;
        },
        toggleClass(c: string, force?: boolean) {
          const classes = String(c).split(/\s+/).filter(Boolean);
          for (const el of els) {
            for (const cls of classes) el.classList.toggle(cls, force);
          }
          return wrapper;
        },
        hasClass(c: string) {
          return first ? first.classList.contains(c) : false;
        },
        show() {
          for (const el of els) el.style.display = '';
          return wrapper;
        },
        hide() {
          for (const el of els) el.style.display = 'none';
          return wrapper;
        },
        toggle(show?: boolean) {
          for (const el of els) {
            const shouldShow = show !== undefined ? show : getComputedStyle(el).display === 'none';
            el.style.display = shouldShow ? '' : 'none';
          }
          return wrapper;
        },
        empty() {
          for (const el of els) el.innerHTML = '';
          return wrapper;
        },
        remove() {
          for (const el of els) el.remove();
          return wrapper;
        },
        append(content: any) {
          for (const el of els) {
            if (typeof content === 'string') el.insertAdjacentHTML('beforeend', content);
            else if (content instanceof Node) el.appendChild(content);
            else if (content?.[0] instanceof Node) el.appendChild(content[0]);
          }
          return wrapper;
        },
        prepend(content: any) {
          for (const el of els) {
            if (typeof content === 'string') el.insertAdjacentHTML('afterbegin', content);
            else if (content instanceof Node) el.insertBefore(content, el.firstChild);
            else if (content?.[0] instanceof Node) el.insertBefore(content[0], el.firstChild);
          }
          return wrapper;
        },
        on(events: string, selOrFn: any, fn?: any) {
          const evNames = String(events).split(/\s+/).filter(Boolean);
          for (const el of els) {
            for (const ev of evNames) {
              if (typeof selOrFn === 'string' && typeof fn === 'function') {
                el.addEventListener(ev, (e: Event) => {
                  const matched = (e.target as HTMLElement | null)?.closest(selOrFn);
                  if (matched && el.contains(matched)) fn.call(matched, e);
                });
              } else if (typeof selOrFn === 'function') {
                el.addEventListener(ev, selOrFn);
              }
            }
          }
          return wrapper;
        },
        off(events: string, fn?: any) {
          if (typeof fn !== 'function') return wrapper;
          const evNames = String(events).split(/\s+/).filter(Boolean);
          for (const el of els) {
            for (const ev of evNames) el.removeEventListener(ev, fn);
          }
          return wrapper;
        },
        click(fn?: any) {
          if (typeof fn === 'function') return wrapper.on('click', fn);
          for (const el of els) el.click();
          return wrapper;
        },
        change(fn?: any) {
          if (typeof fn === 'function') return wrapper.on('change', fn);
          for (const el of els) el.dispatchEvent(new Event('change', { bubbles: true }));
          return wrapper;
        },
        submit(fn?: any) {
          if (typeof fn === 'function') return wrapper.on('submit', fn);
          for (const el of els) el.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          return wrapper;
        },
        focus() {
          first?.focus();
          return wrapper;
        },
        blur() {
          first?.blur();
          return wrapper;
        },
        serializeArray() {
          if (!first) return [];
          const form = first.tagName === 'FORM' ? (first as HTMLFormElement) : first.closest('form');
          if (!form) return [];
          const out: { name: string; value: string }[] = [];
          const fd = new FormData(form);
          fd.forEach((v, k) => out.push({ name: k, value: String(v) }));
          return out;
        },
        serialize() {
          return wrapper
            .serializeArray()
            .map((p: { name: string; value: string }) => `${encodeURIComponent(p.name)}=${encodeURIComponent(p.value)}`)
            .join('&');
        },
        trigger(ev: any) {
          const name = typeof ev === 'string' ? ev : ev?.type;
          const isConsoleEl =
            !first ||
            first === inputEl ||
            first === inputBarEl ||
            first.classList.contains('console-input') ||
            first.classList.contains('ace_text-input') ||
            first.classList.contains('console');
          if (isConsoleEl && (name === 'submit' || (name === 'keydown' && (!ev?.keyCode || ev.keyCode === 13))) && consoleState.command) {
            consoleState.sendCommand();
            return wrapper;
          }
          if (name) {
            const domEv = ev instanceof Event ? ev : new Event(name, { bubbles: true, cancelable: true });
            for (const el of els) el.dispatchEvent(domEv);
          }
          return wrapper;
        },
        triggerHandler(ev: any) {
          return wrapper.trigger(ev);
        },
      };

      for (let i = 0; i < els.length; i++) {
        wrapper[i] = els[i];
      }
      return wrapper;
    }

    const angular = { element: wrapElements };
    const jq: any = (sel: any, ctx?: Document | Element) => wrapElements(sel, ctx);
    jq.post = (url: string, data?: any) => apiPost(url, data);
    jq.get = (url: string, data?: any) => apiGet(url, data);
    jq.ajax = (opts: any) => httpFn(opts);
    jq.each = (obj: any, fn: (k: any, v: any) => any) => {
      if (!obj) return obj;
      if (Array.isArray(obj) || typeof obj.length === 'number') {
        for (let i = 0; i < obj.length; i++) {
          if (fn.call(obj[i], i, obj[i]) === false) break;
        }
      } else {
        for (const k of Object.keys(obj)) {
          if (fn.call(obj[k], k, obj[k]) === false) break;
        }
      }
      return obj;
    };
    jq.extend = Object.assign;
    jq.isArray = Array.isArray;

    const ace = {
      edit: () => aceEditor,
    };

    return {
      angular,
      jq,
      ace,
      aceEditor,
      sendCommand: consoleState.sendCommand,
    };
  }

  const sharedBridge = createAngularBridge();

  function runConsoleHandler(el: HTMLElement, code: string, event: Event): unknown {
    try {
      const fn = new Function(
        'event',
        'angular',
        '$',
        'jQuery',
        'ace',
        'sendCommand',
        'sendConsoleCommand',
        '__TAURI__',
        '__TAURI_INTERNALS__',
        code,
      );
      const res = fn.call(
        el,
        event,
        sharedBridge.angular,
        sharedBridge.jq,
        sharedBridge.jq,
        sharedBridge.ace,
        sharedBridge.sendCommand,
        sharedBridge.sendCommand,
        undefined,
        undefined,
      );
      if (res === false) {
        event.preventDefault();
      }
      return res;
    } catch (err) {
      console.warn('[console] failed to run HTML handler:', err, code);
      ui.showToast(
        t('panel.console.buttonError', { error: err instanceof Error ? err.message : String(err) }),
        'error',
      );
      return undefined;
    }
  }

  function runConsoleScript(placeholderEl: HTMLElement, code: string) {
    try {
      if (code.includes('currentScript')) {
        const s = document.createElement('script');
        s.textContent = code;
        placeholderEl.replaceWith(s);
      } else {
        // Indirect eval runs in global scope (attaching `function` / `var` to `window` just like
        // official Screeps's jQuery `.html()` script execution), while keeping top-level `const`/`let`
        // scoped to this evaluation so re-printing the same dashboard never throws redeclaration errors.
        (0, eval)(code);
      }
    } catch (err) {
      console.warn('[console] failed to run HTML script:', err, code);
      ui.showToast(
        t('panel.console.scriptError', { error: err instanceof Error ? err.message : String(err) }),
        'error',
      );
    }
  }

  const hydratedEls = new WeakSet<Element>();
  let bridgeCleanup: (() => void) | null = null;

  function ensureWindowBridge() {
    if (bridgeCleanup || typeof window === 'undefined') return;
    const w = window as any;
    const prevGlobals = {
      angular: w.angular,
      $: w.$,
      jQuery: w.jQuery,
      ace: w.ace,
      sendCommand: w.sendCommand,
      sendConsoleCommand: w.sendConsoleCommand,
    };

    // Expose official Screeps globals so `<script>`, `<img onerror>`, and dynamic `addEventListener`
    // callbacks work identically to the official Screeps client.
    w.angular = sharedBridge.angular;
    if (!w.$) w.$ = sharedBridge.jq;
    if (!w.jQuery) w.jQuery = sharedBridge.jq;
    if (!w.ace) w.ace = sharedBridge.ace;
    w.sendCommand = sharedBridge.sendCommand;
    w.sendConsoleCommand = sharedBridge.sendCommand;

    // Intercept relative/same-origin `/api/user/console` fetch & XHR calls from bot HTML dashboards,
    // without touching our own `sproxy://` / `/__proxy/` API client requests.
    const origFetch = window.fetch.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (isConsoleApiUrl(url)) {
        const payload = extractConsolePayload(init?.body);
        if (payload) {
          autoScroll = true;
          void session.execConsole(payload.expression, payload.shard);
          return Promise.resolve(
            new Response(JSON.stringify({ ok: 1 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
      }
      return origFetch(input, init);
    }) as typeof window.fetch;

    const xhrMeta = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
    const origXhrOpen = XMLHttpRequest.prototype.open;
    const origXhrSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]) {
      xhrMeta.set(this, { method: String(method || 'GET').toUpperCase(), url: String(url || '') });
      return (origXhrOpen as any).call(this, method, url, ...rest);
    } as typeof XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const meta = xhrMeta.get(this);
      if (meta && isConsoleApiUrl(meta.url)) {
        const payload = extractConsolePayload(body);
        if (payload) {
          autoScroll = true;
          void session.execConsole(payload.expression, payload.shard);
          const xhr = this;
          queueMicrotask(() => {
            try {
              Object.defineProperty(xhr, 'readyState', { configurable: true, value: 4 });
              Object.defineProperty(xhr, 'status', { configurable: true, value: 200 });
              Object.defineProperty(xhr, 'responseText', { configurable: true, value: '{"ok":1}' });
              Object.defineProperty(xhr, 'response', { configurable: true, value: '{"ok":1}' });
            } catch {
              /* ignore */
            }
            xhr.onreadystatechange?.(new Event('readystatechange') as any);
            xhr.onload?.(new ProgressEvent('load') as any);
            xhr.onloadend?.(new ProgressEvent('loadend') as any);
          });
          return;
        }
      }
      return origXhrSend.call(this, body);
    };

    bridgeCleanup = () => {
      window.fetch = origFetch;
      XMLHttpRequest.prototype.open = origXhrOpen;
      XMLHttpRequest.prototype.send = origXhrSend;
      w.angular = prevGlobals.angular;
      w.$ = prevGlobals.$;
      w.jQuery = prevGlobals.jQuery;
      w.ace = prevGlobals.ace;
      w.sendCommand = prevGlobals.sendCommand;
      w.sendConsoleCommand = prevGlobals.sendConsoleCommand;
      bridgeCleanup = null;
    };
  }

  function hydrateNodeTree(root: HTMLElement) {
    ensureWindowBridge();
    const nodes = root.querySelectorAll('[data-screeps-script], [data-screeps-init]');
    for (const el of nodes) {
      if (hydratedEls.has(el)) continue;
      hydratedEls.add(el);
      const scriptCode = el.getAttribute('data-screeps-script');
      if (scriptCode) {
        runConsoleScript(el as HTMLElement, scriptCode);
        continue;
      }
      const initCode = el.getAttribute('data-screeps-init');
      if (initCode) {
        runConsoleHandler(el as HTMLElement, initCode, new Event('load'));
      }
    }
  }

  /** Svelte action: runs inline `<script>` & `<img onerror>` / `<svg onload>` init hooks once per mounted row. */
  function hydrateConsoleRow(node: HTMLElement, _lineId: number) {
    hydrateNodeTree(node);
    queueMicrotask(() => {
      if (node.isConnected) hydrateNodeTree(node);
    });
    return {
      update(_nextLineId: number) {
        queueMicrotask(() => {
          if (node.isConnected) hydrateNodeTree(node);
        });
      },
    };
  }

  onMount(() => {
    ensureWindowBridge();
    if (inputBarEl) {
      (inputBarEl as any).env = { editor: sharedBridge.aceEditor };
    }

    // `<details ontoggle>` does not bubble, so listen in capture phase on the message list
    const onToggleCapture = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const code = target?.getAttribute?.('data-screeps-ontoggle');
      if (target && code) runConsoleHandler(target, code, e);
    };
    listEl?.addEventListener('toggle', onToggleCapture, true);

    const onHash = () => {
      if (window.location.hash && navigateRoomHref(window.location.hash)) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    };
    window.addEventListener('hashchange', onHash);

    return () => {
      window.removeEventListener('hashchange', onHash);
      listEl?.removeEventListener('toggle', onToggleCapture, true);
      bridgeCleanup?.();
    };
  });

  function dispatchDelegated(e: Event, attrName: string) {
    const target = e.target as HTMLElement | null;
    if (!target || !listEl) return;
    let cur: HTMLElement | null = target;
    while (cur && cur !== listEl) {
      const code = cur.getAttribute(attrName);
      if (code) {
        runConsoleHandler(cur, code, e);
        if (e.cancelBubble) return;
      }
      cur = cur.parentElement;
    }
  }

  function handleMessageClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (!target || !listEl) return;

    let handled = false;
    let cur: HTMLElement | null = target;
    while (cur && cur !== listEl) {
      // 1. Explicit data-screeps-cmd command shortcut
      const cmd = cur.getAttribute('data-screeps-cmd');
      if (cmd) {
        e.preventDefault();
        autoScroll = true;
        session.execConsole(cmd);
        return;
      }

      // 2. Inline onclick / href="javascript:..." handler
      const code = cur.getAttribute('data-screeps-onclick');
      if (code) {
        const form = cur.closest('form');
        const isSubmitBtn =
          (cur.tagName === 'BUTTON' && cur.getAttribute('type') !== 'button') ||
          (cur.tagName === 'INPUT' && cur.getAttribute('type') === 'submit');
        if (cur.tagName === 'A' || (isSubmitBtn && (!form || !form.hasAttribute('data-screeps-onsubmit')))) {
          e.preventDefault();
        }
        runConsoleHandler(cur, code, e);
        handled = true;
        if (e.cancelBubble) return;
      }

      cur = cur.parentElement;
    }

    if (handled) return;

    // 3. Room / map anchor navigation: #!/room/shard0/W3N3, #!/room/W3N3, #/room/..., #!/map/...
    const anchor = target.closest('a') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (href === '#') {
      e.preventDefault();
      return;
    }
    if (navigateRoomHref(href)) {
      e.preventDefault();
    }
  }

  function handleMessageSubmit(e: SubmitEvent) {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    e.preventDefault();
    const form = target.closest('form') as HTMLFormElement | null;
    if (!form) return;
    const code = form.getAttribute('data-screeps-onsubmit');
    if (code) {
      runConsoleHandler(form, code, e);
      return;
    }
    // Fallback: pressing Enter in a form whose submit button owns onclick/cmd
    const submitBtn = form.querySelector(
      'button[data-screeps-onclick], button[data-screeps-cmd], input[type="submit"][data-screeps-onclick], input[type="submit"][data-screeps-cmd]',
    ) as HTMLElement | null;
    if (submitBtn) {
      const cmd = submitBtn.getAttribute('data-screeps-cmd');
      if (cmd) {
        autoScroll = true;
        session.execConsole(cmd);
        return;
      }
      const btnCode = submitBtn.getAttribute('data-screeps-onclick');
      if (btnCode) runConsoleHandler(submitBtn, btnCode, e);
    }
  }

  function usesHtml(kind: ConsoleLine['kind']): boolean {
    return kind === 'log' || kind === 'result' || kind === 'highlight' || kind === 'error';
  }
</script>

<section class="console">
  <div
    class="tools console-controls"
    class:has-custom={session.settings.consoleButtons.length > 0}
    role="toolbar"
    aria-label={t('panel.console.controlsAria')}
  >
    <button
      class="tool-btn"
      onclick={() => session.clearConsole()}
      title={t('panel.console.clear')}
      aria-label={t('panel.console.clear')}
    >
      <svg viewBox="0 0 16 16" class="ico" aria-hidden="true">
        <path d="M5.5 2h5l.5 1.5H14v1H2v-1h3L5.5 2zm-2 4h9l-.7 8H4.2L3.5 6z" />
      </svg>
    </button>

    <button
      class="tool-btn"
      class:active={autoScroll}
      onclick={toggleAutoScroll}
      title={autoScroll ? t('panel.console.autoScrollOn') : t('panel.console.autoScrollOff')}
      aria-label={t('panel.console.autoScrollAria')}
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
      title={t('panel.console.showAll')}
    >
      ALL
    </button>
    <button
      class="tool-btn filter-btn"
      class:active={kindFilter === 'logs'}
      onclick={() => (kindFilter = 'logs')}
      title={t('panel.console.showLogs')}
    >
      LOG
    </button>
    <button
      class="tool-btn filter-btn err-filter"
      class:active={kindFilter === 'errors'}
      class:has-err={errorCount > 0}
      onclick={() => (kindFilter = 'errors')}
      title={t('panel.console.showErrors', { count: errorCount })}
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
          ? t('panel.console.shardFilterOn', { shard: session.shard ?? t('panel.console.currentShard') })
          : t('panel.console.shardFilterOff')}
        aria-pressed={shardOnly}
      >
        {shardOnly ? (session.shard?.replace('shard', 'S') || 'SH') : 'ALL\nSH'}
      </button>
    {/if}

    <div class="tool-sep"></div>

    <!-- User-configurable Custom Command Buttons directly below the standard toolbar icons -->
    {#each session.settings.consoleButtons as btn (btn.id)}
      <button
        type="button"
        class="custom-cmd-btn"
        style={btn.color ? `--btn-accent:${btn.color}` : ''}
        class:tinted={!!btn.color}
        class:unbound={!btn.command.trim()}
        title={btn.command.trim()
          ? t('panel.console.customBtnBoundTitle', {
              label: btn.label || t('panel.console.customCmdFallback'),
              command: btn.command,
            })
          : t('panel.console.customBtnUnboundTitle', {
              label: btn.label || t('panel.console.customBtnFallback'),
            })}
        onclick={(e) => runCustomButton(btn, e)}
      >
        <span>{btn.label.trim() || t('panel.console.customCmdShort')}</span>
      </button>
    {/each}

    <button
      class="tool-btn cfg-btn"
      onclick={() => ui.openSettingsSection('consoleButtons')}
      title={t('panel.console.configButtonsTitle')}
      aria-label={t('panel.console.configButtonsAria')}
    >
      <svg viewBox="0 0 32 32" class="ico" aria-hidden="true">
        <path d="M29.181 19.070c-1.679-2.908-0.669-6.634 2.255-8.328l-3.145-5.447c-0.898 0.527-1.943 0.829-3.058 0.829-3.361 0-6.085-2.742-6.085-6.125h-6.289c0.008 1.044-0.252 2.103-0.811 3.070-1.679 2.908-5.411 3.897-8.339 2.211l-3.144 5.447c0.905 0.515 1.689 1.268 2.246 2.234 1.676 2.903 0.672 6.623-2.241 8.319l3.145 5.447c0.895-0.522 1.935-0.82 3.044-0.82 3.35 0 6.067 2.725 6.084 6.092h6.289c-0.003-1.034 0.259-2.080 0.811-3.038 1.676-2.903 5.399-3.894 8.325-2.219l3.145-5.447c-0.899-0.515-1.678-1.266-2.232-2.226zM16 22.479c-3.578 0-6.479-2.901-6.479-6.479s2.901-6.479 6.479-6.479c3.578 0 6.479 2.901 6.479 6.479s-2.901 6.479-6.479 6.479z" />
      </svg>
    </button>
  </div>

  <div class="main">
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="messages console-messages-list"
      bind:this={listEl}
      onscroll={onScroll}
      onclick={handleMessageClick}
      ondblclick={(e) => dispatchDelegated(e, 'data-screeps-ondblclick')}
      onsubmit={handleMessageSubmit}
      onchange={(e) => dispatchDelegated(e, 'data-screeps-onchange')}
      oninput={(e) => dispatchDelegated(e, 'data-screeps-oninput')}
      onkeydown={(e) => dispatchDelegated(e, 'data-screeps-onkeydown')}
      onkeyup={(e) => dispatchDelegated(e, 'data-screeps-onkeyup')}
      onmousedown={(e) => dispatchDelegated(e, 'data-screeps-onmousedown')}
      onmouseup={(e) => dispatchDelegated(e, 'data-screeps-onmouseup')}
      onfocusin={(e) => dispatchDelegated(e, 'data-screeps-onfocus')}
      onfocusout={(e) => dispatchDelegated(e, 'data-screeps-onblur')}
    >
      {#if filteredLines.length === 0}
        <div class="empty">
          {#if session.consoleLines.length === 0}
            {t('panel.console.emptyReady')}
          {:else}
            {t('panel.console.emptyFiltered')}
          {/if}
        </div>
      {:else}
        {#each filteredLines as line (line.id)}
          <div
            class="row console-message kind-{line.kind}"
            class:console-error={line.kind === 'error'}
            class:console-in={line.kind === 'result'}
            class:console-out={line.kind === 'input'}
          >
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
            {#if usesHtml(line.kind)}
              <span class="body console-html" use:hydrateConsoleRow={line.id}>
                {@html renderHtml(line)}
              </span>
            {:else}
              <span class="body console-html">
                {line.text}
              </span>
            {/if}
          </div>
        {/each}
      {/if}
    </div>

    <div class="input-wrap">
      <!-- Live Screeps Console Autocomplete Popup -->
      {#if acResult && acResult.items.length > 0}
        <div class="ac-popup" role="listbox" aria-label={t('panel.console.suggestionsAria')}>
          <div class="ac-head">
            <span>{t('panel.console.suggestions')}</span>
            <span class="ac-keys">{t('panel.console.suggestionsHint')}</span>
          </div>
          <div class="ac-list">
            {#each acResult.items as item, i (`${item.kind}:${item.label}`)}
              <button
                type="button"
                class="ac-item"
                class:active={i === acIdx}
                role="option"
                aria-selected={i === acIdx}
                onmousedown={(e) => {
                  e.preventDefault();
                  applySuggestion(item);
                }}
                onmouseenter={() => (acIdx = i)}
              >
                <span class="ac-kind kind-{item.kind}">
                  {item.kind === 'history'
                    ? 'HIS'
                    : item.kind === 'method'
                      ? 'FN'
                      : item.kind === 'property'
                        ? 'PR'
                        : item.kind === 'constant'
                          ? 'CN'
                          : item.kind === 'live'
                            ? 'ID'
                            : item.kind === 'class'
                              ? 'CL'
                              : 'GL'}
                </span>
                <span class="ac-label">{item.label}</span>
                {#if item.detail}
                  <span class="ac-detail">{item.detail}</span>
                {/if}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Deduplicated Command History List Popover -->
      {#if historyOpen}
        <div class="hist-popup" role="dialog" aria-label={t('panel.console.historyAria')}>
          <div class="hist-head">
            <span class="hist-title">{t('panel.console.historyTitle', { count: history.length })}</span>
            {#if history.length > 5}
              <input
                type="search"
                class="hist-search"
                placeholder={t('panel.console.historyFilterPlaceholder')}
                bind:value={historyFilter}
              />
            {/if}
            <div class="hist-head-acts">
              {#if history.length > 0}
                <button type="button" class="hist-clear" onclick={clearHistory}>{t('panel.console.historyClear')}</button>
              {/if}
              <button
                type="button"
                class="hist-close"
                title={t('common.close')}
                aria-label={t('common.close')}
                onclick={() => (historyOpen = false)}
              >✕</button>
            </div>
          </div>
          <div class="hist-list">
            {#if historyNewestFirst.length === 0}
              <div class="hist-empty">
                {history.length === 0 ? t('panel.console.historyEmpty') : t('panel.console.historyNoMatch')}
              </div>
            {:else}
              {#each historyNewestFirst as cmd (cmd)}
                <div class="hist-row">
                  <button
                    type="button"
                    class="hist-cmd"
                    title={t('panel.console.historyInsertTitle', { cmd })}
                    onclick={() => fillFromHistory(cmd, false)}
                  >
                    {cmd}
                  </button>
                  <button
                    type="button"
                    class="hist-run"
                    title={t('panel.console.historyRunTitle')}
                    onclick={() => fillFromHistory(cmd, true)}
                  >
                    <svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor" aria-hidden="true">
                      <path d="M4.5 3l8.5 5-8.5 5V3z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="hist-del"
                    title={t('panel.console.historyRemoveTitle')}
                    onclick={() => removeHistoryEntry(cmd)}
                  >
                    ×
                  </button>
                </div>
              {/each}
            {/if}
          </div>
        </div>
      {/if}

      <div class="input-bar console-input ace-container ace_editor" bind:this={inputBarEl}>
        <span class="prompt" aria-hidden="true">&gt;</span>
        <textarea
          class="ace_text-input"
          bind:this={inputEl}
          bind:value={inputText}
          rows="1"
          spellcheck="false"
          autocomplete="off"
          placeholder={t('panel.console.inputPlaceholder')}
          oninput={onTextareaInput}
          onkeydown={onInputKeydown}
          onblur={() => setTimeout(closeAutocomplete, 120)}
        ></textarea>
        <button
          type="button"
          class="hist-toggle"
          class:active={historyOpen}
          title={t('panel.console.historyToggleTitle', { count: history.length })}
          aria-label={t('panel.console.historyToggleAria')}
          onclick={() => {
            closeAutocomplete();
            historyOpen = !historyOpen;
          }}
        >
          <svg viewBox="0 0 16 16" class="h-ico" aria-hidden="true">
            <path d="M8 2a6 6 0 1 1-4.88 2.52l1.15.84A4.6 4.6 0 1 0 8 3.4V5L5.2 2.8 8 .6V2zm-.6 3.5h1.2v2.9l2.1 1.2-.6 1L7.4 9.1V5.5z" />
          </svg>
          {#if history.length > 0}
            <span class="h-cnt">{history.length}</span>
          {/if}
        </button>
        {#if ui.isMobile}
          <button
            type="button"
            class="mobile-send-btn"
            onclick={submitInput}
            aria-label={t('mobile.send')}
          >
            {t('mobile.send')}
          </button>
        {/if}
      </div>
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
    padding: 3px 0;
    gap: 2px;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .tools.has-custom {
    width: 44px;
    flex: 0 0 44px;
  }
  .tools::-webkit-scrollbar {
    width: 3px;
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
  .body :global(:where(table, div, p, ul, ol, svg, details, form, section, article, header, footer)) {
    white-space: normal;
  }
  .body :global(:where(table)) {
    border-collapse: collapse;
    margin: 2px 0;
  }
  .body :global(:where(a)) {
    color: var(--link);
    text-decoration: underline;
  }
  .body :global(:where(button, input[type='button'], input[type='submit'])) {
    background: #3f444a;
    border: 1px solid #555;
    color: #ddd;
    border-radius: 2px;
    padding: 1px 6px;
    font-size: 11px;
    cursor: pointer;
  }
  .body :global(:where(button:hover, input[type='button']:hover, input[type='submit']:hover)) {
    background: #4e555d;
  }
  .body :global(:where(pre, code)) {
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

  .input-wrap {
    position: relative;
    flex: 0 0 auto;
  }

  /* Custom Command Buttons stacked inside left .tools column below standard icons */
  .custom-cmd-btn {
    width: calc(100% - 6px);
    min-height: 22px;
    padding: 2px 3px;
    border: 1px solid #4c4f53;
    border-left: 2.5px solid var(--btn-accent, #686d75);
    border-radius: 2px;
    background: #313437;
    color: #dcdcdc;
    font-family: var(--font);
    font-size: 9.5px;
    font-weight: 600;
    line-height: 1.15;
    text-align: center;
    cursor: pointer;
    overflow: hidden;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.12s, border-color 0.12s, color 0.12s;
  }
  .custom-cmd-btn span {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-all;
  }
  .custom-cmd-btn:hover {
    background: #484d52;
    border-color: var(--btn-accent, #7986cb);
    color: #fff;
  }
  .custom-cmd-btn.tinted {
    background: color-mix(in srgb, var(--btn-accent) 22%, #313437);
  }
  .custom-cmd-btn.tinted:hover {
    background: color-mix(in srgb, var(--btn-accent) 38%, #3c4044);
  }
  .custom-cmd-btn.unbound {
    opacity: 0.55;
    font-style: italic;
  }
  .cfg-btn {
    margin-top: 2px;
    opacity: 0.7;
  }
  .cfg-btn:hover {
    opacity: 1;
  }

  /* Autocomplete & Deduplicated History Popovers */
  .ac-popup,
  .hist-popup {
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: calc(100% + 2px);
    max-height: 215px;
    display: flex;
    flex-direction: column;
    background: #25272b;
    border: 1px solid #4a4e58;
    border-radius: 3px;
    box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.55);
    z-index: 45;
    overflow: hidden;
  }
  .ac-head,
  .hist-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px;
    background: #31343a;
    border-bottom: 1px solid #3f434b;
    font-family: var(--font);
    font-size: 10.5px;
    color: #aaa;
  }
  .ac-keys {
    color: #777;
    font-size: 10px;
  }
  .ac-list,
  .hist-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .ac-item {
    width: 100%;
    border: none;
    background: transparent;
    color: #ddd;
    padding: 4px 8px;
    display: flex;
    align-items: center;
    gap: 7px;
    text-align: left;
    font-family: var(--font-mono);
    font-size: 11.5px;
    cursor: pointer;
  }
  .ac-item.active {
    background: #3f51b5;
    color: #fff;
  }
  .ac-item.active .ac-detail {
    color: rgba(255, 255, 255, 0.78);
  }
  .ac-kind {
    width: 24px;
    flex-shrink: 0;
    text-align: center;
    font-family: var(--font);
    font-size: 8.5px;
    font-weight: 700;
    padding: 1px 0;
    border-radius: 2px;
    background: #3b3e45;
    color: #bbb;
  }
  .ac-kind.kind-history {
    background: rgba(255, 209, 128, 0.2);
    color: #ffd180;
  }
  .ac-kind.kind-method,
  .ac-kind.kind-function {
    background: rgba(121, 134, 203, 0.28);
    color: #b4c0ff;
  }
  .ac-kind.kind-live {
    background: rgba(77, 182, 172, 0.25);
    color: #a7ffeb;
  }
  .ac-kind.kind-constant {
    background: rgba(152, 118, 170, 0.26);
    color: #cfa9e6;
  }
  .ac-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ac-detail {
    flex-shrink: 0;
    max-width: 42%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font);
    font-size: 10.5px;
    color: #888;
  }

  .hist-title {
    font-weight: 600;
    color: #ffd180;
    white-space: nowrap;
  }
  .hist-search {
    flex: 1;
    min-width: 80px;
    max-width: 220px;
    height: 20px;
    background: #1d1f23;
    border: 1px solid #454952;
    border-radius: 2px;
    padding: 0 6px;
    color: #ddd;
    font-size: 11px;
  }
  .hist-search:focus {
    outline: none;
    border-color: #5973ff;
  }
  .hist-head-acts {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .hist-clear,
  .hist-close {
    border: none;
    background: transparent;
    color: #999;
    font-size: 11px;
    cursor: pointer;
    padding: 1px 5px;
    border-radius: 2px;
  }
  .hist-clear:hover {
    background: rgba(197, 68, 68, 0.22);
    color: #ff9a9a;
  }
  .hist-close:hover {
    background: #444;
    color: #fff;
  }
  .hist-empty {
    padding: 14px 10px;
    text-align: center;
    color: #777;
    font-family: var(--font);
    font-size: 11.5px;
  }
  .hist-row {
    display: flex;
    align-items: center;
    gap: 2px;
    border-bottom: 1px solid #2e3137;
    padding: 1px 4px;
  }
  .hist-row:hover {
    background: #30343c;
  }
  .hist-cmd {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: #d6dae4;
    font-family: var(--font-mono);
    font-size: 11.5px;
    text-align: left;
    padding: 4px 5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .hist-cmd:hover {
    color: #fff;
  }
  .hist-run,
  .hist-del {
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 2px;
    background: transparent;
    color: #888;
    font-size: 11px;
    cursor: pointer;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .hist-run:hover {
    background: rgba(77, 182, 172, 0.22);
    color: #a7ffeb;
  }
  .hist-del:hover {
    background: rgba(197, 68, 68, 0.22);
    color: #ff9a9a;
  }

  .hist-toggle {
    flex: 0 0 auto;
    height: 20px;
    padding: 0 6px;
    border: 1px solid #4a4a4a;
    border-radius: 2px;
    background: #2b2b2b;
    color: #999;
    font-family: var(--font);
    font-size: 10px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .hist-toggle:hover {
    background: #424242;
    color: #eee;
  }
  .hist-toggle.active {
    background: #3f51b5;
    border-color: #5973ff;
    color: #fff;
  }
  .h-ico {
    width: 12px;
    height: 12px;
    fill: currentColor;
  }
  .h-cnt {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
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
  .mobile-send-btn {
    flex: 0 0 auto;
    height: 30px;
    padding: 0 12px;
    border: none;
    border-radius: 6px;
    background: #3f51b5;
    color: #fff;
    font-family: var(--font);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  :global(html.is-mobile) .console {
    flex-direction: column;
  }
  :global(html.is-mobile) .console > .tools {
    width: 100%;
    flex: 0 0 auto;
    height: 38px;
    flex-direction: row;
    align-items: center;
    padding: 4px 6px;
    gap: 5px;
    border-right: none;
    border-bottom: 1px solid #222;
    overflow-x: auto;
    overflow-y: hidden;
  }
  :global(html.is-mobile) .console > .tools .tool-btn {
    width: auto;
    min-width: 32px;
    height: 28px;
    padding: 0 7px;
    flex-shrink: 0;
  }
  :global(html.is-mobile) .console > .tools .tool-sep {
    width: 1px;
    height: 18px;
    margin: 0 2px;
  }
  :global(html.is-mobile) .console > .tools .custom-cmd-btn {
    width: auto;
    min-height: 28px;
    padding: 0 9px;
    white-space: nowrap;
    font-size: 11px;
  }
  :global(html.is-mobile) .console > .tools .custom-cmd-btn span {
    display: inline;
  }
  :global(html.is-mobile) .console > .tools .cfg-btn {
    margin-top: 0;
  }
  :global(html.is-mobile) .input-bar {
    align-items: center;
    padding: 6px 8px;
  }
  :global(html.is-mobile) .input-bar textarea {
    font-size: 14px;
    line-height: 22px;
    min-height: 24px;
  }
  :global(html.is-mobile) .hist-toggle {
    height: 30px;
    padding: 0 8px;
    border-radius: 6px;
  }
</style>
