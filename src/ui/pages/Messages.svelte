<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { fmtDate } from '../../lib/game/format';
  import PageBar from './PageBar.svelte';
  import { badgeUrl, fmtRelTime } from './helpers';

  interface ChatUser {
    _id: string;
    username: string;
    badge?: any;
  }

  interface ChatMessage {
    _id: string;
    user?: string;
    respondent?: string;
    date: string | number;
    type: 'in' | 'out';
    text: string;
    unread?: boolean;
  }

  interface ConversationItem {
    respondentId: string;
    lastMessage: ChatMessage | null;
  }

  let usersMap = $state<Record<string, ChatUser>>({});
  let conversations = $state<ConversationItem[]>([]);
  let indexLoading = $state(false);
  let indexError = $state('');

  let activeId = $state<string | null>(null);
  let thread = $state<ChatMessage[]>([]);
  let threadLoading = $state(false);
  let threadError = $state('');

  // New message lookup
  let newUsername = $state('');
  let lookingUp = $state(false);
  let lookupError = $state('');

  // Composer
  let draft = $state('');
  let sending = $state(false);
  let sendError = $state('');
  let msgListEl: HTMLDivElement | undefined = $state();
  let composeEl: HTMLTextAreaElement | undefined = $state();
  let failedBadges = $state<Record<string, boolean>>({});

  const markingIds = new Set<string>();
  let unsubNewMsg: (() => void) | null = null;
  let threadSeq = 0;

  let activeUser = $derived(activeId ? usersMap[activeId] ?? null : null);

  async function ensureUser(id: string) {
    if (!id || usersMap[id] || !session.api) return;
    try {
      const res = await session.api.userFind({ id });
      if (res?.user?._id) {
        usersMap = { ...usersMap, [res.user._id]: res.user };
      }
    } catch {
      /* fallback to showing id */
    }
  }

  async function refreshUnreadCount() {
    if (!session.api) return;
    try {
      const r = await session.api.messagesUnreadCount();
      session.unreadMessages = Number(r?.count) || 0;
    } catch {
      /* ignore */
    }
  }

  async function loadIndex() {
    if (!session.api) return;
    indexLoading = true;
    indexError = '';
    try {
      const res = await session.api.messagesIndex();
      const incomingUsers: Record<string, ChatUser> = res?.users && typeof res.users === 'object' ? res.users : {};
      usersMap = { ...usersMap, ...incomingUsers };

      const rawList: any[] = Array.isArray(res?.messages) ? res.messages : [];
      const merged = new Map<string, ConversationItem>();
      const missingUsers: string[] = [];

      for (const entry of rawList) {
        const msg: ChatMessage | undefined = entry?.message;
        // Guard against @screeps/backend private-server bug where _id is message.user instead of message.respondent
        const respondentId: string =
          entry?._id === session.userId && msg?.respondent ? String(msg.respondent) : String(entry?._id || msg?.respondent || '');
        if (!respondentId) continue;
        if (!merged.has(respondentId)) {
          merged.set(respondentId, { respondentId, lastMessage: msg ?? null });
        }
        if (!usersMap[respondentId]) missingUsers.push(respondentId);
      }

      // Preserve any newly started (unsent) conversation currently open
      if (activeId && !merged.has(activeId)) {
        merged.set(activeId, { respondentId: activeId, lastMessage: null });
      }

      conversations = [...merged.values()].sort((a, b) => {
        const ta = a.lastMessage?.date ? new Date(a.lastMessage.date).getTime() : Date.now();
        const tb = b.lastMessage?.date ? new Date(b.lastMessage.date).getTime() : Date.now();
        return tb - ta;
      });

      if (missingUsers.length > 0) {
        await Promise.all(missingUsers.map((id) => ensureUser(id)));
      }
    } catch (e: any) {
      indexError = e?.message || 'Failed to load conversations';
    } finally {
      indexLoading = false;
    }
  }

  async function scrollToBottom() {
    await tick();
    if (msgListEl) {
      msgListEl.scrollTop = msgListEl.scrollHeight;
    }
  }

  async function markUnreadIncoming(list: ChatMessage[], respondentId: string) {
    if (!session.api) return;
    const toMark = list.filter((m) => m.type === 'in' && m.unread && m._id && !markingIds.has(m._id));
    if (toMark.length === 0) return;

    for (const m of toMark) markingIds.add(m._id);
    await Promise.allSettled(
      toMark.map(async (m) => {
        try {
          await session.api!.messagesMarkRead(m._id);
          m.unread = false;
        } finally {
          markingIds.delete(m._id);
        }
      }),
    );

    // Clear unread dot in conversation sidebar too
    const conv = conversations.find((c) => c.respondentId === respondentId);
    if (conv?.lastMessage && conv.lastMessage.type === 'in') {
      conv.lastMessage.unread = false;
    }
    await refreshUnreadCount();
  }

  async function loadThread(respondentId: string, silent = false) {
    if (!session.api) return;
    const seq = ++threadSeq;
    if (!silent) {
      threadLoading = true;
      threadError = '';
    }
    try {
      const res = await session.api.messagesList(respondentId);
      if (seq !== threadSeq || activeId !== respondentId) return;
      const list: ChatMessage[] = Array.isArray(res?.messages) ? res.messages : [];
      thread = list;
      await scrollToBottom();
      await markUnreadIncoming(thread, respondentId);
    } catch (e: any) {
      if (seq !== threadSeq) return;
      if (!silent) threadError = e?.message || 'Failed to load conversation';
    } finally {
      if (seq === threadSeq) threadLoading = false;
    }
  }

  function selectConversation(respondentId: string) {
    if (activeId === respondentId) return;
    activeId = respondentId;
    thread = [];
    sendError = '';
    loadThread(respondentId);
  }

  async function startNewConversation(e: Event) {
    e.preventDefault();
    const name = newUsername.trim();
    if (!name || !session.api || lookingUp) return;
    lookingUp = true;
    lookupError = '';
    try {
      const res = await session.api.userFind({ username: name });
      const user: ChatUser | undefined = res?.user;
      if (!user?._id) {
        lookupError = `User "${name}" not found.`;
        return;
      }
      usersMap = { ...usersMap, [user._id]: user };
      if (!conversations.some((c) => c.respondentId === user._id)) {
        conversations = [{ respondentId: user._id, lastMessage: null }, ...conversations];
      }
      newUsername = '';
      activeId = user._id;
      await loadThread(user._id);
      await tick();
      composeEl?.focus();
    } catch (e: any) {
      lookupError = e?.message === 'user not found' ? `User "${name}" not found.` : e?.message || 'Lookup failed';
    } finally {
      lookingUp = false;
    }
  }

  async function sendMessage(e?: Event) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || !activeId || !session.api || sending) return;
    sending = true;
    sendError = '';
    const targetId = activeId;
    try {
      await session.api.messagesSend(targetId, text);
      draft = '';
      await Promise.all([loadThread(targetId, true), loadIndex()]);
    } catch (e: any) {
      sendError = e?.message || 'Failed to send message';
      ui.showToast(sendError, 'error');
    } finally {
      sending = false;
    }
  }

  function onComposerKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  // Subscribe to per-respondent channel while a thread is open for live delivery & read receipts
  $effect(() => {
    const rid = activeId;
    const uid = session.userId;
    const sock = session.socket;
    if (!rid || !uid || !sock) return;

    const unsub = sock.subscribe(`user:${uid}/message:${rid}`, (payload: any) => {
      const msg: ChatMessage | undefined = payload?.message;
      if (!msg || !msg._id) return;
      const existing = thread.find((m) => m._id === msg._id);
      if (existing) {
        Object.assign(existing, msg);
      } else {
        thread = [...thread, msg];
        scrollToBottom();
        if (msg.type === 'in' && msg.unread) {
          markUnreadIncoming(thread, rid);
        }
      }
      // Update sidebar preview
      const conv = conversations.find((c) => c.respondentId === rid);
      if (conv && (!conv.lastMessage || !existing || conv.lastMessage._id === msg._id)) {
        conv.lastMessage = existing ? { ...conv.lastMessage, ...msg } : msg;
      }
    });

    return () => unsub();
  });

  onMount(async () => {
    await loadIndex();
    await refreshUnreadCount();
    if (session.userId && session.socket) {
      unsubNewMsg = session.socket.subscribe(`user:${session.userId}/newMessage`, () => {
        loadIndex();
        if (activeId) loadThread(activeId, true);
        refreshUnreadCount();
      });
    }
  });

  onDestroy(() => {
    unsubNewMsg?.();
    unsubNewMsg = null;
  });

  function displayName(id: string): string {
    return usersMap[id]?.username ?? id;
  }
</script>

<div class="page">
  <PageBar
    title="Messages"
    subtitle={session.unreadMessages > 0 ? `${session.unreadMessages} unread` : 'Private player messaging'}
    maxWidth="960px"
  >
    {#snippet actions()}
      <button
        class="ui-ghost-btn"
        onclick={() => {
          loadIndex();
          if (activeId) loadThread(activeId);
        }}
      >
        ↻ Refresh
      </button>
    {/snippet}
  </PageBar>

  <div class="split-shell">
  <div class="split">
    <!-- Left Pane: New Message + Conversation Index -->
    <aside class="sidebar">
      <form class="new-msg-form" onsubmit={startNewConversation}>
        <div class="form-label">New message</div>
        <div class="lookup-row">
          <input
            class="ui-input"
            type="text"
            placeholder="Username…"
            bind:value={newUsername}
            disabled={lookingUp}
          />
          <button class="ui-accent-btn" type="submit" disabled={lookingUp || !newUsername.trim()}>
            {lookingUp ? '…' : 'Chat'}
          </button>
        </div>
        {#if lookupError}
          <div class="lookup-err">{lookupError}</div>
        {/if}
      </form>

      <div class="conv-list">
        {#if indexLoading && conversations.length === 0}
          <div class="side-empty">Loading conversations…</div>
        {:else if indexError}
          <div class="side-empty err">{indexError}</div>
        {:else if conversations.length === 0}
          <div class="side-empty">
            No conversations yet. Enter a player's username above to send a message.
          </div>
        {:else}
          {#each conversations as conv (conv.respondentId)}
            {@const uname = displayName(conv.respondentId)}
            {@const bUrl = usersMap[conv.respondentId]?.username && usersMap[conv.respondentId]?.badge ? badgeUrl(uname) : ''}
            {@const isUnread = conv.lastMessage?.type === 'in' && Boolean(conv.lastMessage?.unread)}
            <button
              class="conv-item"
              class:active={activeId === conv.respondentId}
              class:unread={isUnread}
              onclick={() => selectConversation(conv.respondentId)}
            >
              <div class="avatar">
                {#if bUrl && !failedBadges[uname]}
                  <img src={bUrl} alt={uname} onerror={() => (failedBadges[uname] = true)} />
                {:else}
                  <span>{uname.slice(0, 2).toUpperCase()}</span>
                {/if}
              </div>
              <div class="conv-meta">
                <div class="conv-top">
                  <span class="conv-name">{uname}</span>
                  {#if conv.lastMessage?.date}
                    <span class="conv-time">{fmtRelTime(conv.lastMessage.date)}</span>
                  {/if}
                </div>
                <div class="conv-preview">
                  {#if conv.lastMessage}
                    {#if conv.lastMessage.type === 'out'}<span class="you-prefix">You: </span>{/if}
                    {conv.lastMessage.text}
                  {:else}
                    <span class="draft-note">New conversation</span>
                  {/if}
                </div>
              </div>
              {#if isUnread}
                <span class="unread-dot" title="Unread"></span>
              {/if}
            </button>
          {/each}
        {/if}
      </div>
    </aside>

    <!-- Right Pane: Active Thread -->
    <main class="thread-pane">
      {#if !activeId}
        <div class="empty-thread">
          <div class="empty-icon">✉</div>
          <div class="empty-title">Select a conversation</div>
          <div class="empty-sub">Choose an existing thread on the left or look up a player username to start chatting.</div>
        </div>
      {:else}
        {@const uname = displayName(activeId)}
        {@const bUrl = activeUser?.username && activeUser?.badge ? badgeUrl(activeUser.username) : ''}
        <div class="thread-head">
          <div class="thread-user">
            <div class="avatar">
              {#if bUrl && !failedBadges[uname]}
                <img src={bUrl} alt={uname} onerror={() => (failedBadges[uname] = true)} />
              {:else}
                <span>{uname.slice(0, 2).toUpperCase()}</span>
              {/if}
            </div>
            <div>
              <div class="thread-name">{uname}</div>
              <div class="thread-sub">{thread.length} {thread.length === 1 ? 'message' : 'messages'}</div>
            </div>
          </div>
          <button class="ui-ghost-btn small" onclick={() => activeId && loadThread(activeId)} disabled={threadLoading}>
            {threadLoading ? 'Loading…' : 'Reload'}
          </button>
        </div>

        <div class="messages-scroll" bind:this={msgListEl}>
          {#if threadError}
            <div class="banner warn">{threadError}</div>
          {/if}
          {#if threadLoading && thread.length === 0}
            <div class="thread-empty-note">Loading messages…</div>
          {:else if thread.length === 0}
            <div class="thread-empty-note">No messages with {uname} yet. Say hello below!</div>
          {:else}
            {#each thread as msg (msg._id)}
              <div class="bubble-row" class:out={msg.type === 'out'} class:in={msg.type === 'in'}>
                <div class="bubble">
                  <div class="bubble-text">{msg.text}</div>
                  <div class="bubble-meta">
                    <span>{fmtDate(msg.date)}</span>
                    {#if msg.type === 'out'}
                      <span class="read-state" class:seen={!msg.unread}>
                        {msg.unread ? '· Sent' : '· Read'}
                      </span>
                    {/if}
                  </div>
                </div>
              </div>
            {/each}
          {/if}
        </div>

        <form class="composer" onsubmit={sendMessage}>
          {#if sendError}
            <div class="send-err">{sendError}</div>
          {/if}
          <div class="composer-row">
            <textarea
              bind:this={composeEl}
              bind:value={draft}
              rows="2"
              placeholder="Write a message to {uname}… (Enter to send, Shift+Enter for newline)"
              disabled={sending}
              onkeydown={onComposerKeydown}
            ></textarea>
            <button class="ui-accent-btn send-btn" type="submit" disabled={sending || !draft.trim()}>
              {sending ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      {/if}
    </main>
  </div>
  </div>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .split-shell {
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: 960px;
    margin: 16px auto 24px auto;
    padding: 0 24px;
    display: flex;
  }

  .split {
    flex: 1;
    min-height: 0;
    display: flex;
    background: #222;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
    border: 1px solid #2e2e2e;
    overflow: hidden;
  }

  .sidebar {
    width: 300px;
    flex: 0 0 300px;
    background: rgba(19, 20, 22, 0.68);
    border-right: 1px solid rgba(236, 239, 255, 0.08);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .new-msg-form {
    padding: 12px;
    border-bottom: 1px solid rgba(236, 239, 255, 0.08);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .form-label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: var(--ui-text-40);
    font-weight: 600;
  }
  .lookup-row {
    display: flex;
    gap: 6px;
  }
  .ui-input {
    flex: 1;
    min-width: 0;
    height: 32px;
    background: #17191f;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    padding: 0 10px;
    color: var(--ui-text);
    font-size: 12px;
  }
  .ui-input:focus {
    border-color: var(--ui-accent);
    box-shadow: none;
  }
  .lookup-err {
    font-size: 11px;
    color: var(--ui-warning);
  }

  .conv-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .side-empty {
    padding: 24px 14px;
    text-align: center;
    font-size: 12px;
    color: var(--ui-text-40);
    line-height: 1.5;
  }
  .side-empty.err {
    color: var(--ui-warning);
  }
  .conv-item {
    width: 100%;
    text-align: left;
    background: none;
    border: 1px solid transparent;
    border-radius: 4px;
    padding: 9px 10px;
    display: flex;
    align-items: center;
    gap: 10px;
    cursor: pointer;
    position: relative;
    transition: background 0.15s, border-color 0.15s;
  }
  .conv-item:hover {
    background: rgba(236, 239, 255, 0.05);
  }
  .conv-item.active {
    background: rgba(89, 115, 255, 0.16);
    border-color: rgba(89, 115, 255, 0.45);
  }
  .conv-item.unread .conv-name {
    color: var(--ui-text);
    font-weight: 600;
  }
  .conv-item.unread .conv-preview {
    color: var(--ui-text-80);
  }
  .avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    overflow: hidden;
    background: #131416;
    border: 1px solid rgba(236, 239, 255, 0.14);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    font-weight: 600;
    color: var(--ui-accent);
    flex-shrink: 0;
  }
  .avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .conv-meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .conv-top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 6px;
  }
  .conv-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--ui-text-80);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .conv-time {
    font-size: 10px;
    color: var(--ui-text-40);
    flex-shrink: 0;
  }
  .conv-preview {
    font-size: 11px;
    color: var(--ui-text-40);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .you-prefix {
    color: var(--ui-accent);
  }
  .draft-note {
    font-style: italic;
    color: var(--amber);
  }
  .unread-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ui-dot);
    flex-shrink: 0;
  }

  /* Thread pane */
  .thread-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .empty-thread {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 32px;
    text-align: center;
  }
  .empty-icon {
    font-size: 38px;
    color: rgba(89, 115, 255, 0.35);
    line-height: 1;
  }
  .empty-title {
    font-size: 16px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .empty-sub {
    max-width: 380px;
    font-size: 13px;
    color: var(--ui-text-40);
    line-height: 1.5;
  }

  .thread-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 20px;
    background: rgba(19, 20, 22, 0.5);
    border-bottom: 1px solid rgba(236, 239, 255, 0.07);
  }
  .thread-user {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .thread-name {
    font-size: 15px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .thread-sub {
    font-size: 11px;
    color: var(--ui-text-40);
  }

  .messages-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 20px 24px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .thread-empty-note {
    margin: auto;
    color: var(--ui-text-40);
    font-size: 13px;
    text-align: center;
  }
  .bubble-row {
    display: flex;
  }
  .bubble-row.in {
    justify-content: flex-start;
  }
  .bubble-row.out {
    justify-content: flex-end;
  }
  .bubble {
    max-width: min(640px, 78%);
    padding: 10px 14px 8px;
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .bubble-row.in .bubble {
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.07);
    border-bottom-left-radius: 2px;
  }
  .bubble-row.out .bubble {
    background: rgba(63, 68, 202, 0.38);
    border: 1px solid rgba(89, 115, 255, 0.42);
    border-bottom-right-radius: 2px;
  }
  .bubble-text {
    font-size: 13px;
    line-height: 1.5;
    color: var(--ui-text);
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
  }
  .bubble-meta {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    font-size: 10px;
    color: var(--ui-text-40);
  }
  .read-state.seen {
    color: var(--ui-success);
  }

  .composer {
    flex: 0 0 auto;
    padding: 12px 20px 16px;
    background: rgba(19, 20, 22, 0.72);
    border-top: 1px solid rgba(236, 239, 255, 0.08);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .send-err {
    font-size: 11px;
    color: var(--ui-warning);
  }
  .composer-row {
    display: flex;
    gap: 10px;
    align-items: flex-end;
  }
  .composer textarea {
    flex: 1;
    resize: none;
    min-height: 44px;
    max-height: 140px;
    background: #17191f;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 4px;
    padding: 10px 12px;
    color: var(--ui-text);
    font-size: 13px;
    line-height: 1.45;
  }
  .composer textarea:focus {
    border-color: var(--ui-accent);
    box-shadow: none;
  }
  .send-btn {
    height: 44px;
    padding: 0 20px;
  }

  .banner.warn {
    padding: 10px 14px;
    border-radius: 4px;
    font-size: 12px;
    background: rgba(255, 115, 120, 0.12);
    border: 1px solid rgba(255, 115, 120, 0.3);
    color: var(--ui-warning);
  }

  .ui-ghost-btn,
  .ui-accent-btn {
    height: 32px;
    padding: 0 12px;
    border-radius: 3px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  .ui-ghost-btn.small {
    height: 28px;
    padding: 0 10px;
    font-size: 11px;
  }
  .ui-ghost-btn {
    border: 1px solid rgba(236, 239, 255, 0.14);
    background: rgba(236, 239, 255, 0.04);
    color: var(--ui-text-80);
  }
  .ui-ghost-btn:hover:not(:disabled) {
    background: rgba(236, 239, 255, 0.1);
  }
  .ui-accent-btn {
    border: 1px solid var(--ui-accent);
    background: var(--ui-primary);
    color: #fff;
  }
  .ui-accent-btn:hover:not(:disabled) {
    background: #4a50db;
    box-shadow: 0 0 16px rgba(89, 115, 255, 0.32);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
