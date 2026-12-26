<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { fmtDate } from '../../lib/game/format';
  import { i18n, t } from '../../lib/i18n/index.svelte';
  import PageBar from './PageBar.svelte';
  import { badgeUrl } from './helpers';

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
  let myUsername = $derived(session.user?.username ?? '');
  let myBadgeUrl = $derived(myUsername ? badgeUrl(myUsername) : '');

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
      indexError = e?.message || t('pages.messages.errLoadConversations');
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
      if (!silent) threadError = e?.message || t('pages.messages.errLoadThread');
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

  async function openTargetUser(target: { id?: string; username?: string }) {
    if (!session.api) return;
    let user: ChatUser | undefined;
    if (target.id && usersMap[target.id]) {
      user = usersMap[target.id];
    } else if (target.id) {
      const res = await session.api.userFind({ id: target.id }).catch(() => null);
      user = res?.user;
    } else if (target.username) {
      const res = await session.api.userFind({ username: target.username }).catch(() => null);
      user = res?.user;
    }
    if (!user?._id) return;
    usersMap = { ...usersMap, [user._id]: user };
    if (!conversations.some((c) => c.respondentId === user!._id)) {
      conversations = [{ respondentId: user._id, lastMessage: null }, ...conversations];
    }
    activeId = user._id;
    await loadThread(user._id);
    await tick();
    composeEl?.focus();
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
        lookupError = t('pages.messages.errUserNotFound', { name });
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
      lookupError =
        e?.message === 'user not found'
          ? t('pages.messages.errUserNotFound', { name })
          : e?.message || t('pages.messages.errLookupFailed');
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
      sendError = e?.message || t('pages.messages.errSendFailed');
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
    if (ui.messageTarget) {
      const target = ui.messageTarget;
      ui.messageTarget = null;
      await openTargetUser(target);
    }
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

  function fmtMsgRelTime(ts: number | string | Date | undefined | null): string {
    if (!ts) return '';
    const d = ts instanceof Date ? ts : new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const diff = Date.now() - d.getTime();
    if (diff < 60_000 && diff >= 0) return t('pages.messages.justNow');
    if (diff < 3_600_000 && diff >= 0) return t('pages.messages.minsAgo', { n: Math.floor(diff / 60_000) });
    if (diff < 86_400_000 && diff >= 0) return t('pages.messages.hoursAgo', { n: Math.floor(diff / 3_600_000) });
    const sameYear = d.getFullYear() === new Date().getFullYear();
    const loc = i18n.locale === 'zh-CN' ? 'zh-CN' : i18n.locale === 'zh-TW' ? 'zh-TW' : 'en-US';
    return d.toLocaleDateString(loc, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
  }
</script>

<div class="messages-page">
  <PageBar
    title={t('pages.messages.title')}
    subtitle={session.unreadMessages > 0
      ? t('pages.messages.subtitleUnread', { count: session.unreadMessages })
      : t('pages.messages.subtitleDefault')}
    maxWidth="900px"
  >
    {#snippet actions()}
      <button
        type="button"
        class="md-btn"
        onclick={() => {
          loadIndex();
          if (activeId) loadThread(activeId);
        }}
      >
        ↻ {t('pages.refresh')}
      </button>
    {/snippet}
  </PageBar>

  <div class="split-shell">
    <div class="split" class:mobile-has-thread={ui.isMobile && Boolean(activeId)}>
      <!-- Left Pane: Official section.messages-index conversation list -->
      <aside class="sidebar">
        <form class="new-msg-form" onsubmit={startNewConversation}>
          <div class="form-label">{t('pages.messages.newConversation')}</div>
          <div class="lookup-row">
            <input
              class="off-input"
              type="text"
              placeholder={t('pages.messages.usernamePlaceholder')}
              bind:value={newUsername}
              disabled={lookingUp}
            />
            <button class="md-btn primary sm" type="submit" disabled={lookingUp || !newUsername.trim()}>
              {lookingUp ? '…' : t('pages.messages.open')}
            </button>
          </div>
          {#if lookupError}
            <div class="lookup-err">{lookupError}</div>
          {/if}
        </form>

        <div class="conv-list">
          {#if indexLoading && conversations.length === 0}
            <div class="side-empty">{t('pages.messages.loadingConversations')}</div>
          {:else if indexError}
            <div class="side-empty err">{indexError}</div>
          {:else if conversations.length === 0}
            <div class="side-empty">
              {t('pages.messages.emptySidebar')}
            </div>
          {:else}
            {#each conversations as conv (conv.respondentId)}
              {@const uname = displayName(conv.respondentId)}
              {@const bUrl = usersMap[conv.respondentId]?.username ? badgeUrl(uname) : ''}
              {@const isUnread = conv.lastMessage?.type === 'in' && Boolean(conv.lastMessage?.unread)}
              <button
                type="button"
                class="conv-item"
                class:active={activeId === conv.respondentId}
                class:unread={isUnread}
                onclick={() => selectConversation(conv.respondentId)}
              >
                <div class="message-badge">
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
                      <span class="message-date">{fmtMsgRelTime(conv.lastMessage.date)}</span>
                    {/if}
                  </div>
                  <div class="conv-preview">
                    {#if conv.lastMessage}
                      {#if conv.lastMessage.type === 'out'}
                        {#if myBadgeUrl && !failedBadges[myUsername]}
                          <img class="out-mini-badge" src={myBadgeUrl} alt="" onerror={() => (failedBadges[myUsername] = true)} />
                        {/if}
                      {/if}
                      <span>{conv.lastMessage.text}</span>
                    {:else}
                      <span class="draft-note">{t('pages.messages.newConversation')}</span>
                    {/if}
                  </div>
                </div>
                {#if isUnread}
                  <span class="unread-dot" title={t('pages.messages.unread')}></span>
                {/if}
              </button>
            {/each}
          {/if}
        </div>
      </aside>

      <!-- Right Pane: Official section.messages-respondent thread -->
      <main class="thread-pane">
        {#if !activeId}
          <div class="empty-thread">
            <div class="empty-icon">✉</div>
            <div class="empty-title">{t('pages.messages.selectTitle')}</div>
            <div class="empty-sub">{t('pages.messages.selectSub')}</div>
          </div>
        {:else}
          {@const uname = displayName(activeId)}
          {@const bUrl = activeUser?.username ? badgeUrl(activeUser.username) : ''}
          <div class="thread-head">
            <div class="thread-user">
              {#if ui.isMobile}
                <button
                  type="button"
                  class="mobile-back-btn"
                  onclick={() => (activeId = null)}
                  aria-label={t('common.close')}
                >
                  ←
                </button>
              {/if}
              <div class="message-badge sm">
                {#if bUrl && !failedBadges[uname]}
                  <img src={bUrl} alt={uname} onerror={() => (failedBadges[uname] = true)} />
                {:else}
                  <span>{uname.slice(0, 2).toUpperCase()}</span>
                {/if}
              </div>
              <div>
                <button type="button" class="thread-name-btn" onclick={() => ui.openProfile(uname)}>
                  {uname}
                </button>
                <div class="thread-sub">
                  {thread.length === 1
                    ? t('pages.messages.msgCountOne', { count: 1 })
                    : t('pages.messages.msgCountMany', { count: thread.length })}
                </div>
              </div>
            </div>
            <div class="thread-head-actions">
              <button type="button" class="md-btn sm" onclick={() => ui.openProfile(uname)}>{t('pages.messages.profile')}</button>
              <button type="button" class="md-btn sm" onclick={() => activeId && loadThread(activeId)} disabled={threadLoading}>
                {threadLoading ? t('pages.loading') : t('pages.reload')}
              </button>
            </div>
          </div>

          <div class="messages-list" bind:this={msgListEl}>
            {#if threadError}
              <div class="banner warn">{threadError}</div>
            {/if}
            {#if threadLoading && thread.length === 0}
              <div class="thread-empty-note">{t('pages.messages.loadingMessages')}</div>
            {:else if thread.length === 0}
              <div class="thread-empty-note">{t('pages.messages.noMessagesYet', { username: uname })}</div>
            {:else}
              {#each thread as msg (msg._id)}
                {@const isOut = msg.type === 'out'}
                {@const senderName = isOut ? (myUsername || t('pages.messages.you')) : uname}
                {@const senderBadge = isOut ? myBadgeUrl : bUrl}
                <div class="message-item" class:is-out={isOut} class:is-unread={msg.type === 'in' && msg.unread}>
                  <div class="item-badge">
                    {#if senderBadge && !failedBadges[senderName]}
                      <img src={senderBadge} alt="" onerror={() => (failedBadges[senderName] = true)} />
                    {:else}
                      <span>{senderName.slice(0, 1).toUpperCase()}</span>
                    {/if}
                  </div>
                  <div class="item-body">
                    <div class="item-head">
                      <span class="item-sender" class:me={isOut}>{senderName}</span>
                      <span class="item-date">{fmtDate(msg.date)}</span>
                      {#if isOut}
                        <span class="read-state" class:seen={!msg.unread}>
                          {msg.unread ? t('pages.messages.sent') : t('pages.messages.read')}
                        </span>
                      {/if}
                    </div>
                    <div class="message-text">{msg.text}</div>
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
                placeholder={t('pages.messages.composePlaceholder', { username: uname })}
                disabled={sending}
                onkeydown={onComposerKeydown}
              ></textarea>
              <button class="md-btn primary send-btn" type="submit" disabled={sending || !draft.trim()}>
                {sending ? t('pages.messages.sending') : t('pages.messages.send')}
              </button>
            </div>
          </form>
        {/if}
      </main>
    </div>
  </div>
</div>

<style>
  .messages-page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }

  .split-shell {
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: 900px;
    margin: 18px auto 24px auto;
    padding: 0 24px;
    display: flex;
  }

  .split {
    flex: 1;
    min-height: 0;
    display: flex;
    background: #222;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.35);
    border: 1px solid #303030;
    overflow: hidden;
  }

  /* Left sidebar — official section.messages-index */
  .sidebar {
    width: 300px;
    flex: 0 0 300px;
    background: #1e1e1e;
    border-right: 1px solid #333;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .new-msg-form {
    padding: 12px;
    border-bottom: 1px solid #333;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .form-label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #888;
    font-weight: 500;
  }
  .lookup-row {
    display: flex;
    gap: 6px;
  }
  .off-input {
    flex: 1;
    min-width: 0;
    height: 30px;
    background: #161616;
    border: 1px solid #3a3a3a;
    border-radius: 2px;
    padding: 0 9px;
    color: #ddd;
    font-size: 12.5px;
  }
  .off-input:focus {
    outline: none;
    border-color: #3f51b5;
  }
  .lookup-err {
    font-size: 11px;
    color: #ef9a9a;
  }

  .conv-list {
    flex: 1;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
  }
  .side-empty {
    padding: 26px 14px;
    text-align: center;
    font-size: 13px;
    color: #777;
    line-height: 1.5;
  }
  .side-empty.err {
    color: #ef9a9a;
  }
  .conv-item {
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    border-bottom: 1px solid #2e2e2e;
    padding: 10px 12px;
    display: flex;
    align-items: center;
    gap: 12px;
    cursor: pointer;
    position: relative;
    transition: background 0.12s;
  }
  .conv-item:hover {
    background: #262626;
  }
  .conv-item.unread {
    background: rgba(255, 209, 128, 0.06);
  }
  .conv-item.active {
    background: #2c2f3f;
    border-left: 3px solid #3f51b5;
    padding-left: 9px;
  }
  /* Exact official 40x40 circular badge */
  .message-badge {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    overflow: hidden;
    background: #333;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 600;
    color: #ddd;
    flex-shrink: 0;
  }
  .message-badge.sm {
    width: 34px;
    height: 34px;
  }
  .message-badge img {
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
    gap: 4px;
  }
  .conv-top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .conv-name {
    font-size: 13.5px;
    font-weight: 500;
    color: #ddd;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .conv-item.unread .conv-name {
    color: #ffd180;
    font-weight: 600;
  }
  .message-date {
    font-size: 11px;
    color: #666;
    flex-shrink: 0;
  }
  .conv-preview {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 300;
    color: #999;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .conv-preview span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .out-mini-badge {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
    flex-shrink: 0;
  }
  .draft-note {
    font-style: italic;
    color: #ffd180;
  }
  .unread-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #ffd180;
    flex-shrink: 0;
  }

  /* Right thread pane — official section.messages-respondent */
  .thread-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: #222;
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
    color: #444;
    line-height: 1;
  }
  .empty-title {
    font-size: 16px;
    font-weight: 400;
    color: #ccc;
  }
  .empty-sub {
    max-width: 360px;
    font-size: 13px;
    color: #777;
    line-height: 1.5;
  }

  .thread-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 18px;
    background: #292929;
    border-bottom: 1px solid #353535;
  }
  .thread-user {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .thread-name-btn {
    background: none;
    border: none;
    padding: 0;
    color: #ffd180;
    font-size: 16px;
    font-weight: 400;
    cursor: pointer;
    text-align: left;
  }
  .thread-name-btn:hover {
    text-decoration: underline;
  }
  .thread-sub {
    font-size: 11px;
    color: #777;
  }
  .thread-head-actions {
    display: flex;
    gap: 6px;
  }

  /* Official message feed list */
  .messages-list {
    flex: 1;
    overflow-y: auto;
    padding: 14px 20px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .thread-empty-note {
    margin: auto;
    color: #777;
    font-size: 13px;
    text-align: center;
  }
  .message-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 7px 10px;
    border-radius: 2px;
    transition: background 0.1s;
  }
  .message-item:hover {
    background: rgba(255, 255, 255, 0.025);
  }
  .message-item.is-out {
    background: rgba(255, 255, 255, 0.015);
  }
  .message-item.is-unread {
    background: rgba(255, 209, 128, 0.06);
  }
  /* Exact official 16x16 inline sender badge */
  .item-badge {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    overflow: hidden;
    background: #333;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.4);
    margin-top: 2px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 9px;
    color: #bbb;
  }
  .item-badge img {
    width: 100%;
    height: 100%;
    display: block;
  }
  .item-body {
    flex: 1;
    min-width: 0;
  }
  .item-head {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin-bottom: 2px;
  }
  .item-sender {
    font-size: 12.5px;
    font-weight: 500;
    color: #ddd;
  }
  .item-sender.me {
    color: #a7ffeb;
  }
  .item-date {
    font-size: 11px;
    color: #575757;
  }
  .read-state {
    font-size: 10px;
    color: #666;
  }
  .read-state.seen {
    color: #4db6ac;
  }
  .message-text {
    font-size: 13.5px;
    line-height: 1.5;
    color: #ccc;
    font-weight: 300;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
  }

  /* Official #1A1A1A composer */
  .composer {
    flex: 0 0 auto;
    padding: 12px 18px 14px;
    background: #1e1e1e;
    border-top: 1px solid #333;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .send-err {
    font-size: 11.5px;
    color: #ef9a9a;
  }
  .composer-row {
    display: flex;
    gap: 10px;
    align-items: flex-end;
  }
  .composer textarea {
    flex: 1;
    resize: none;
    min-height: 54px;
    max-height: 140px;
    padding: 9px 11px;
    background: #1a1a1a;
    border: 1px solid #383838;
    border-radius: 2px;
    color: #ddd;
    font-family: Roboto, sans-serif;
    font-size: 13px;
    line-height: 1.45;
  }
  .composer textarea:focus {
    outline: none;
    border-color: #3f51b5;
  }
  .send-btn {
    height: 36px;
    padding: 0 18px;
  }

  .banner.warn {
    padding: 8px 12px;
    margin-bottom: 8px;
    background: rgba(244, 67, 54, 0.14);
    border-left: 3px solid #ef5350;
    color: #ff9e9e;
    font-size: 12px;
  }

  .md-btn {
    padding: 7px 14px;
    border: none;
    border-radius: 2px;
    background: #3a3a3a;
    color: #ddd;
    font-size: 12px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    cursor: pointer;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  }
  .md-btn.sm {
    padding: 5px 10px;
    font-size: 11px;
  }
  .md-btn:hover:not(:disabled) {
    background: #484848;
  }
  .md-btn.primary {
    background: #3f51b5;
    color: #fff;
  }
  .md-btn.primary:hover:not(:disabled) {
    background: #4d5ec1;
  }
  .md-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .mobile-back-btn {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.08);
    color: #eee;
    font-size: 16px;
    cursor: pointer;
    flex-shrink: 0;
  }
  :global(html.is-mobile) .split-shell {
    margin: 8px auto calc(var(--sab) + 8px);
    padding: 0 8px;
  }
  :global(html.is-mobile) .conv-item {
    padding: 8px 10px;
    gap: 10px;
  }
  :global(html.is-mobile) .message-badge {
    width: 34px;
    height: 34px;
  }
  :global(html.is-mobile) .split .sidebar {
    width: 100%;
    flex: 1 1 100%;
    border-right: none;
  }
  :global(html.is-mobile) .split .thread-pane {
    display: none;
  }
  :global(html.is-mobile) .split.mobile-has-thread .sidebar {
    display: none;
  }
  :global(html.is-mobile) .split.mobile-has-thread .thread-pane {
    display: flex;
  }
  :global(html.is-mobile) .thread-head {
    padding: 10px 12px;
    gap: 8px;
  }
  :global(html.is-mobile) .messages-list {
    padding: 10px 12px;
  }
  :global(html.is-mobile) .composer {
    padding: 8px 10px calc(var(--sab) + 10px);
  }
</style>
