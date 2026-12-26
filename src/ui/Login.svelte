<script lang="ts">
  import { session } from '../lib/state/session.svelte';
  import { ui } from '../lib/state/ui.svelte';
  import { type ServerConfig, getLastServerId, normalizeServerUrl } from '../lib/state/config';
  import { ScreepsApi } from '../lib/api/api';
  import { badgeToDataUrl, randomBadge, type BadgeData } from '../lib/game/badgeSvg';
  import { t, LOCALE_OPTIONS, i18n, setLocale, type CommonKey } from '../lib/i18n/index.svelte';
  import BadgeEditor from './BadgeEditor.svelte';

  function initialSelectedId(): string {
    const preferred = session.server?.id || getLastServerId();
    const visible = session.servers.filter((s) => !s.hidden);
    if (preferred && visible.some((s) => s.id === preferred)) return preferred;
    return visible[0]?.id || session.servers[0]?.id || '';
  }

  let selectedId = $state(initialSelectedId());
  let manageMode = $state(false);
  let adding = $state(false);
  let editingId = $state<string | null>(null);
  let editName = $state('');
  let editUrl = $state('');

  let mode = $state<'token' | 'password'>('token');
  let token = $state('');
  let email = $state('');
  let password = $state('');
  let serverPassword = $state('');
  let showSecret = $state(false);
  let savePassword = $state(true);
  let busy = $state(false);
  let message = $state('');
  let messageKey = $state<CommonKey | null>(null);
  let displayMessage = $derived(messageKey ? t(messageKey) : message);
  let registering = $state(false);
  let regEmail = $state('');
  let regBadge = $state<BadgeData>(randomBadge());
  let regBadgeExpanded = $state(false);
  let regBadgePreview = $derived(badgeToDataUrl(regBadge, true));

  // Add-server form
  let newName = $state('');
  let newUrl = $state('');
  let serverStatus = $state<Record<string, { ok: boolean; users?: number; version?: string } | null>>({});

  // Drag-and-drop reorder state
  let dragId = $state<string | null>(null);
  let dragOverId = $state<string | null>(null);

  let visibleServers = $derived(session.servers.filter((s) => !s.hidden));
  let hiddenServers = $derived(session.servers.filter((s) => s.hidden));
  let displayedServers = $derived(manageMode ? session.servers : visibleServers.length ? visibleServers : session.servers);
  let selected = $derived(
    session.servers.find((s) => s.id === selectedId) || visibleServers[0] || session.servers[0] || null,
  );
  let hasVisiblePtrOrSeason = $derived(
    session.servers.some((s) => (s.id === 'ptr' || s.id === 'season') && !s.hidden),
  );

  // Keep selectedId pointing at a visible server when leaving manage mode
  $effect(() => {
    if (!manageMode && selected?.hidden && visibleServers.length > 0) {
      selectedId = visibleServers[0].id;
    }
  });

  $effect(() => {
    const s = selected;
    if (!s) return;
    mode = s.kind === 'official' ? (s.email && !s.token ? 'password' : 'token') : 'password';
    token = s.token || '';
    email = s.email || s.username || '';
    password = s.password || '';
    serverPassword = s.serverPassword || '';
    savePassword = s.savePassword ?? true;
    showSecret = false;
    registering = false;
    regEmail = '';
    regBadgeExpanded = false;
    messageKey = null;
    message = session.status === 'error' && session.server?.id === s.id ? session.error : '';
  });

  async function probe(s: ServerConfig) {
    serverStatus[s.id] = null;
    try {
      const api = new ScreepsApi(s.url);
      const v = await api.version();
      serverStatus[s.id] = {
        ok: true,
        users: v?.users,
        version: v?.serverData?.version || (v?.package ? `pkg ${v.package}` : ''),
      };
    } catch {
      serverStatus[s.id] = { ok: false };
    }
  }

  $effect(() => {
    for (const s of session.servers) {
      if (!s.hidden && !(s.id in serverStatus)) {
        probe(s);
      }
    }
  });

  async function submit(e: Event) {
    e.preventDefault();
    if (!selected) return;
    busy = true;
    message = '';
    messageKey = null;
    const s = session.servers.find((x) => x.id === selected.id)!;
    s.savePassword = savePassword;
    s.serverPassword = serverPassword.trim() || undefined;
    const ok = await session.connect(
      s,
      mode === 'token' ? { token: token.trim() } : { email: email.trim(), password },
    );
    busy = false;
    if (!ok) {
      if (session.error) {
        message = session.error;
      } else {
        messageKey = 'login.err.signInFailed';
      }
    }
  }

  async function register() {
    if (!selected) return;
    const uname = email.trim();
    const mail = regEmail.trim();
    if (!/^[a-zA-Z0-9_-]{3,}$/.test(uname)) {
      message = '';
      messageKey = 'login.err.invalidUsername';
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
      message = '';
      messageKey = 'login.err.invalidEmail';
      return;
    }
    if (!password) {
      message = '';
      messageKey = 'login.err.emptyPassword';
      return;
    }
    busy = true;
    message = '';
    messageKey = null;
    try {
      const api = new ScreepsApi(selected.url);
      if (serverPassword.trim()) api.serverPassword = serverPassword.trim();
      await api.register(uname, password, mail);
      messageKey = 'login.msg.accountCreated';
      const s = session.servers.find((x) => x.id === selected.id)!;
      s.savePassword = savePassword;
      s.serverPassword = serverPassword.trim() || undefined;
      const chosenBadge = $state.snapshot(regBadge) as BadgeData;
      const ok = await session.connect(s, { email: uname, password, initialBadge: chosenBadge });
      if (!ok) {
        messageKey = null;
        message = session.error;
      } else {
        messageKey = null;
        registering = false;
      }
    } catch (e: any) {
      messageKey = null;
      message = e?.message || String(e);
    }
    busy = false;
  }

  function addServer(e: Event) {
    e.preventDefault();
    if (!newUrl.trim()) return;
    const url = normalizeServerUrl(newUrl);
    const id = 'srv-' + Math.random().toString(36).slice(2, 9);
    const s: ServerConfig = {
      id,
      name: newName.trim() || url.replace(/^https?:\/\//, '').replace(/\/$/, ''),
      url,
      kind: 'private',
    };
    session.servers = [s, ...session.servers];
    session.saveServers();
    selectedId = id;
    adding = false;
    newName = '';
    newUrl = '';
    probe(s);
  }

  function startEditServer(s: ServerConfig) {
    if (s.builtin) return;
    editingId = s.id;
    editName = s.name;
    editUrl = s.url;
  }

  function commitEditServer(e: Event, s: ServerConfig) {
    e.preventDefault();
    if (s.builtin || !editUrl.trim()) return;
    const url = normalizeServerUrl(editUrl);
    s.name = editName.trim() || url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    s.url = url;
    session.saveServers();
    editingId = null;
    probe(s);
  }

  function removeServer(s: ServerConfig) {
    if (s.builtin) return;
    session.servers = session.servers.filter((x) => x.id !== s.id);
    session.saveServers();
    if (editingId === s.id) editingId = null;
    if (selectedId === s.id) selectedId = visibleServers[0]?.id || session.servers[0]?.id || '';
  }

  function toggleHide(s: ServerConfig) {
    if (!s.hidden && visibleServers.length <= 1) return; // keep at least 1 visible server
    s.hidden = !s.hidden;
    session.saveServers();
    if (!s.hidden && !(s.id in serverStatus)) probe(s);
    if (s.hidden && selectedId === s.id) {
      const next = session.servers.find((x) => !x.hidden);
      if (next) selectedId = next.id;
    }
  }

  function hidePtrAndSeason() {
    let changed = false;
    for (const s of session.servers) {
      if ((s.id === 'ptr' || s.id === 'season') && !s.hidden) {
        if (session.servers.filter((x) => !x.hidden).length > 1) {
          s.hidden = true;
          changed = true;
        }
      }
    }
    if (changed) {
      session.saveServers();
      if (selected?.hidden) {
        const next = session.servers.find((x) => !x.hidden);
        if (next) selectedId = next.id;
      }
    }
  }

  function moveServerById(id: string, delta: -1 | 1) {
    const list = session.servers;
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return;

    if (manageMode) {
      const target = idx + delta;
      if (target < 0 || target >= list.length) return;
      const copy = [...list];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      session.servers = copy;
      session.saveServers();
      return;
    }

    // Outside manageMode, step across hidden items to swap with the adjacent visible neighbor
    let target = idx + delta;
    while (target >= 0 && target < list.length && list[target].hidden) {
      target += delta;
    }
    if (target < 0 || target >= list.length) return;
    const copy = [...list];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    session.servers = copy;
    session.saveServers();
  }

  function onDragStart(e: DragEvent, id: string) {
    dragId = id;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    }
  }

  function onDragOver(e: DragEvent, id: string) {
    if (!dragId || dragId === id) return;
    e.preventDefault();
    dragOverId = id;
  }

  function onDrop(e: DragEvent, targetId: string) {
    e.preventDefault();
    const fromId = dragId;
    dragId = null;
    dragOverId = null;
    if (!fromId || fromId === targetId) return;
    const list = [...session.servers];
    const fromIdx = list.findIndex((s) => s.id === fromId);
    const toIdx = list.findIndex((s) => s.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [item] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, item);
    session.servers = list;
    session.saveServers();
  }

  function onDragEnd() {
    dragId = null;
    dragOverId = null;
  }

  function shortHost(url: string): string {
    return url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  }
</script>

<div class="login-screen">
  <!-- Compact top-right language switcher -->
  <div class="lang-switcher" role="group" aria-label={t('common.language')}>
    {#each LOCALE_OPTIONS as opt (opt.value)}
      <button
        type="button"
        class="lang-pill"
        class:active={i18n.locale === opt.value}
        title={opt.label}
        aria-label={opt.label}
        aria-pressed={i18n.locale === opt.value}
        onclick={() => setLocale(opt.value)}
      >
        <span class="lang-txt" class:cjk={opt.value !== 'en'}>{opt.short}</span>
      </button>
    {/each}
  </div>

  <div class="login-center fade-in">
    <!-- Centered Official Brand Header -->
    <div class="brand">
      <img class="brand-logo" src="/icons/logotype.svg" alt="Screeps" />
      <div class="brand-sub">{t('login.subtitle')}</div>
    </div>

    <!-- Centered Unified Two-Column Launcher Card -->
    <div class="launcher-card">
      <!-- Left Column: Customizable Server Selector -->
      <section class="col-servers">
        <header class="col-head">
          <div class="col-title">
            <span>{t('login.servers')}</span>
            <span class="srv-count">{visibleServers.length}</span>
          </div>
          <div class="head-actions">
            {#if manageMode && hasVisiblePtrOrSeason}
              <button
                type="button"
                class="pill-btn subtle"
                title={t('login.hidePtrSeasonTitle')}
                onclick={hidePtrAndSeason}
              >
                {t('login.hidePtrSeason')}
              </button>
            {/if}
            <button
              type="button"
              class="pill-btn"
              class:active={manageMode}
              title={t('login.manageTitle')}
              onclick={() => {
                manageMode = !manageMode;
                editingId = null;
              }}
            >
              {manageMode ? t('common.done') : t('login.manage')}
            </button>
            <button
              type="button"
              class="pill-btn accent"
              onclick={() => (adding = !adding)}
            >
              {adding ? t('common.cancel') : t('login.addBtn')}
            </button>
          </div>
        </header>

        {#if adding}
          <form class="add-form" onsubmit={addServer}>
            <input type="text" placeholder={t('login.serverNameOptional')} bind:value={newName} />
            <input type="text" placeholder={t('login.serverHostPlaceholder')} bind:value={newUrl} required />
            <div class="add-form-foot">
              <button class="btn-primary sm" type="submit">{t('login.addServer')}</button>
            </div>
          </form>
        {/if}

        <div class="srv-list">
          {#each displayedServers as s, idx (s.id)}
            {@const st = serverStatus[s.id]}
            {@const isSelected = selected?.id === s.id}
            {#if editingId === s.id}
              <form class="edit-row" onsubmit={(e) => commitEditServer(e, s)}>
                <input type="text" placeholder={t('login.serverNamePlaceholder')} bind:value={editName} />
                <input type="text" placeholder={t('login.serverUrlPlaceholder')} bind:value={editUrl} required />
                <div class="edit-row-btns">
                  <button type="submit" class="pill-btn accent">{t('common.save')}</button>
                  <button type="button" class="pill-btn" onclick={() => (editingId = null)}>{t('common.cancel')}</button>
                </div>
              </form>
            {:else}
              <div
                class="srv-item"
                class:active={isSelected}
                class:is-hidden={s.hidden}
                class:dragging={dragId === s.id}
                class:drag-over={dragOverId === s.id}
                draggable={!ui.isMobile}
                role="button"
                tabindex="0"
                onclick={() => (selectedId = s.id)}
                onkeydown={(e) => e.key === 'Enter' && (selectedId = s.id)}
                ondragstart={(e) => !ui.isMobile && onDragStart(e, s.id)}
                ondragover={(e) => !ui.isMobile && onDragOver(e, s.id)}
                ondragleave={() => dragOverId === s.id && (dragOverId = null)}
                ondrop={(e) => !ui.isMobile && onDrop(e, s.id)}
                ondragend={onDragEnd}
              >
                <span class="drag-grip" title={t('login.dragToReorder')} aria-hidden="true">⋮⋮</span>
                <span
                  class="status-bar"
                  class:ok={st?.ok}
                  class:down={st && !st.ok}
                  class:probing={st === null}
                  title={st?.ok ? t('common.online') : st === null ? t('common.checking') : t('common.offline')}
                ></span>

                <div class="srv-main">
                  <div class="srv-name-line">
                    <span class="srv-name">{s.name}</span>
                    {#if s.hidden}
                      <span class="tag hidden-tag">{t('login.tagHidden')}</span>
                    {:else if s.kind === 'official'}
                      <span class="tag off-tag">{t('login.tagOfficial')}</span>
                    {/if}
                  </div>
                  <div class="srv-meta">
                    <span class="srv-host">{shortHost(s.url)}</span>
                    {#if st?.ok && st.users !== undefined}
                      <span class="sep">·</span>
                      <span>{t('login.players', { count: st.users })}</span>
                    {/if}
                    {#if s.username}
                      <span class="sep">·</span>
                      <span class="srv-user">{s.username}</span>
                    {/if}
                  </div>
                </div>

                <!-- Reorder & visibility / edit controls -->
                <div
                  class="srv-ops"
                  class:always-show={manageMode}
                  role="presentation"
                  onclick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    class="op-ico"
                    title={t('login.moveUp')}
                    disabled={idx === 0}
                    onclick={() => moveServerById(s.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="op-ico"
                    title={t('login.moveDown')}
                    disabled={idx === displayedServers.length - 1}
                    onclick={() => moveServerById(s.id, 1)}
                  >
                    ↓
                  </button>
                  {#if manageMode || s.id === 'ptr' || s.id === 'season'}
                    <button
                      type="button"
                      class="op-ico"
                      class:muted-eye={s.hidden}
                      title={s.hidden ? t('login.showServer', { name: s.name }) : t('login.hideServer', { name: s.name })}
                      disabled={!s.hidden && visibleServers.length <= 1}
                      onclick={() => toggleHide(s)}
                    >
                      {s.hidden ? t('common.show') : t('common.hide')}
                    </button>
                  {/if}
                  {#if !s.builtin && manageMode}
                    <button type="button" class="op-ico" title={t('login.editServer')} onclick={() => startEditServer(s)}>✎</button>
                    <button type="button" class="op-ico danger" title={t('login.removeServer')} onclick={() => removeServer(s)}>×</button>
                  {/if}
                </div>
              </div>
            {/if}
          {/each}
        </div>

        <footer class="srv-footer">
          {#if hiddenServers.length > 0 && !manageMode}
            <span class="hidden-summary">
              {t('login.hiddenSummary', {
                count: hiddenServers.length,
                names: hiddenServers.map((s) => s.name.replace(/^Official — /, '')).join(', '),
              })}
            </span>
            <button type="button" class="foot-link" onclick={() => (manageMode = true)}>{t('login.showManage')}</button>
          {:else}
            <span class="hidden-summary">{t('login.reorderHint')}</span>
          {/if}
        </footer>
      </section>

      <!-- Right Column: Sign In / Register Form -->
      <section class="col-auth">
        {#if selected}
          {@const st = serverStatus[selected.id]}
          <form
            class="auth-form"
            onsubmit={(e) => {
              if (registering) {
                e.preventDefault();
                void register();
              } else {
                void submit(e);
              }
            }}
          >
            <div class="auth-head">
              <h2>{registering ? t('login.createAccount') : t('login.signIn')}</h2>
              <div class="auth-srv-row">
                <span class="auth-srv-name">{selected.name}</span>
                <span
                  class="status-pill"
                  class:ok={st?.ok}
                  class:down={st && !st.ok}
                  class:probing={st === null}
                >
                  {#if st?.ok}
                    {t('common.online')}{st.users !== undefined ? ` · ${st.users}` : ''}
                  {:else if st === null}
                    {t('common.checking')}
                  {:else}
                    {t('common.offline')}
                  {/if}
                </span>
                <button
                  type="button"
                  class="reprobe-btn"
                  title={t('login.recheckStatus')}
                  onclick={() => probe(selected)}
                >
                  ↻
                </button>
              </div>
              <div class="auth-srv-url">{selected.url}</div>
            </div>

            {#if selected.kind === 'official' && !registering}
              <div class="mode-seg" role="tablist">
                <button type="button" class:active={mode === 'token'} onclick={() => (mode = 'token')}>
                  {t('login.tabToken')}
                </button>
                <button type="button" class:active={mode === 'password'} onclick={() => (mode = 'password')}>
                  {t('login.tabPassword')}
                </button>
              </div>
            {/if}

            <div class="fields">
              {#if mode === 'token' && selected.kind === 'official' && !registering}
                <div class="field-group">
                  <label for="login-token">{t('login.authTokenLabel')}</label>
                  <div class="input-box">
                    <svg class="f-ico" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12.65 10A5.99 5.99 0 007 6a6 6 0 100 12 5.99 5.99 0 005.65-4H17v4h4v-4h2v-4H12.65zM7 14a2 2 0 110-4 2 2 0 010 4z" />
                    </svg>
                    <input
                      id="login-token"
                      type={showSecret ? 'text' : 'password'}
                      placeholder={t('login.authTokenPlaceholder')}
                      bind:value={token}
                      autocomplete="off"
                    />
                    <button
                      type="button"
                      class="vis-btn"
                      title={showSecret ? t('common.hide') : t('common.show')}
                      onclick={() => (showSecret = !showSecret)}
                    >
                      {showSecret ? t('common.hide') : t('common.show')}
                    </button>
                  </div>
                </div>
                <div class="hint">
                  {t('login.tokenHintBefore')}<span class="amber">{t('login.tokenHintPath')}</span>{t('login.tokenHintAfter')}
                </div>
              {:else}
                <div class="field-group">
                  <label for="login-email">{selected.kind === 'official' ? t('login.emailOrUsername') : t('login.username')}</label>
                  <div class="input-box">
                    <svg class="f-ico" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 12c2.7 0 5-2.3 5-5s-2.3-5-5-5-5 2.3-5 5 2.3 5 5 5zm0 2c-3.3 0-10 1.7-10 5v3h20v-3c0-3.3-6.7-5-10-5z" />
                    </svg>
                    <input
                      id="login-email"
                      type="text"
                      placeholder={registering
                        ? t('login.usernameRegPlaceholder')
                        : selected.kind === 'official'
                          ? t('login.emailOrUsernamePlaceholder')
                          : t('login.usernamePlaceholder')}
                      bind:value={email}
                      autocomplete="username"
                    />
                  </div>
                </div>

                {#if registering}
                  <div class="field-group">
                    <label for="reg-email">{t('login.emailLabel')}</label>
                    <div class="input-box">
                      <svg class="f-ico" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z" />
                      </svg>
                      <input
                        id="reg-email"
                        type="email"
                        placeholder={t('login.emailPlaceholder')}
                        bind:value={regEmail}
                        autocomplete="email"
                      />
                    </div>
                  </div>
                {/if}

                <div class="field-group">
                  <label for="login-pass">{t('login.passwordLabel')}</label>
                  <div class="input-box">
                    <svg class="f-ico" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M18 8h-1V6a5 5 0 00-10 0v2H6a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V10a2 2 0 00-2-2zm-6 9a2 2 0 110-4 2 2 0 010 4zm3.1-9H8.9V6a3.1 3.1 0 116.2 0v2z" />
                    </svg>
                    <input
                      id="login-pass"
                      type={showSecret ? 'text' : 'password'}
                      placeholder={t('login.passwordPlaceholder')}
                      bind:value={password}
                      autocomplete="current-password"
                    />
                    <button
                      type="button"
                      class="vis-btn"
                      title={showSecret ? t('common.hide') : t('common.show')}
                      onclick={() => (showSecret = !showSecret)}
                    >
                      {showSecret ? t('common.hide') : t('common.show')}
                    </button>
                  </div>
                </div>

                {#if registering}
                  <div class="field-group">
                    <span class="reg-badge-label">{t('login.regBadgeLabel')}</span>
                    <div class="reg-badge-card">
                      <div class="reg-badge-summary">
                        <img class="reg-badge-img" src={regBadgePreview} alt={t('badge.previewAlt')} />
                        <div class="reg-badge-meta">
                          <div class="reg-badge-title">
                            {typeof regBadge.type === 'number'
                              ? t('login.regBadgeSymbol', { num: regBadge.type })
                              : t('login.regBadgeCustom')}
                          </div>
                          <div class="reg-badge-sub">{t('login.regBadgeSub')}</div>
                        </div>
                        <div class="reg-badge-btns">
                          <button type="button" class="mini-pill" onclick={() => (regBadge = randomBadge())}>
                            {t('common.random')}
                          </button>
                          <button
                            type="button"
                            class="mini-pill"
                            class:active={regBadgeExpanded}
                            onclick={() => (regBadgeExpanded = !regBadgeExpanded)}
                          >
                            {regBadgeExpanded ? t('common.hide') : t('login.regBadgeCustomize')}
                          </button>
                        </div>
                      </div>
                      {#if regBadgeExpanded}
                        <div class="reg-badge-body">
                          <BadgeEditor bind:badge={regBadge} compact={true} />
                        </div>
                      {/if}
                    </div>
                  </div>
                {/if}

                {#if selected.kind === 'private' && !registering}
                  <div class="field-group">
                    <label for="login-srv-pass">
                      {t('login.serverPasswordLabel')} <span class="opt">{t('login.optional')}</span>
                    </label>
                    <div class="input-box">
                      <svg class="f-ico" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z" />
                      </svg>
                      <input
                        id="login-srv-pass"
                        type="password"
                        placeholder={t('login.serverPasswordPlaceholder')}
                        bind:value={serverPassword}
                        autocomplete="off"
                      />
                    </div>
                  </div>
                {/if}

                <label class="check-row">
                  <input type="checkbox" bind:checked={savePassword} />
                  <span>{t('login.rememberPassword')}</span>
                </label>

                {#if selected.kind === 'private'}
                  <div class="hint">
                    {t('login.privateAuthHintBefore')}<span class="amber">screepsmod-auth</span>{t('login.privateAuthHintAfter')}
                  </div>
                {/if}
              {/if}
            </div>

            {#if displayMessage}
              <div class="err-box">{displayMessage}</div>
            {/if}

            <div class="auth-actions">
              {#if registering}
                <button class="btn-primary full" type="button" disabled={busy} onclick={register}>
                  {busy ? t('login.creatingAccount') : t('login.registerAndSignIn')}
                </button>
                <button
                  class="link-alt"
                  type="button"
                  onclick={() => {
                    registering = false;
                    message = '';
                    messageKey = null;
                  }}
                >
                  {t('login.backToSignIn')}
                </button>
              {:else}
                <button class="btn-primary full" type="submit" disabled={busy}>
                  {busy ? t('login.connecting') : t('login.signIn')}
                </button>
                {#if selected.kind === 'private'}
                  <button
                    class="link-alt"
                    type="button"
                    onclick={() => {
                      registering = true;
                      message = '';
                      messageKey = null;
                      regBadge = randomBadge();
                      regBadgeExpanded = false;
                    }}
                  >
                    {t('login.noAccountRegister')}
                  </button>
                {/if}
              {/if}
            </div>
          </form>
        {/if}
      </section>
    </div>
  </div>
</div>

<style>
  /* Full-screen centered dark Screeps backdrop */
  .login-screen {
    position: relative;
    height: 100%;
    width: 100%;
    overflow: auto;
    display: flex;
    flex-direction: column;
    background:
      radial-gradient(55% 45% at 50% 18%, rgba(89, 115, 255, 0.14), transparent 72%),
      radial-gradient(45% 40% at 50% 88%, rgba(255, 209, 128, 0.05), transparent 70%),
      linear-gradient(180deg, #1b1d24 0%, #14161b 100%);
    color: #ccc;
    font-family: Roboto, sans-serif;
  }

  /* Compact top-right language switcher */
  .lang-switcher {
    position: absolute;
    top: 16px;
    right: 20px;
    z-index: 10;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 999px;
    background: rgba(22, 24, 30, 0.84);
    border: 1px solid rgba(255, 255, 255, 0.09);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(8px);
  }
  .lang-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 32px;
    height: 24px;
    padding: 0 9px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: rgba(236, 239, 255, 0.55);
    font-size: 11px;
    font-weight: 500;
    line-height: 1;
    letter-spacing: 0.2px;
    cursor: pointer;
    transition: background 0.14s, color 0.14s, box-shadow 0.14s;
  }
  .lang-txt {
    display: inline-block;
    line-height: 1;
  }
  .lang-txt.cjk {
    transform: translateY(-1px);
  }
  .lang-pill:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.07);
  }
  .lang-pill.active {
    background: #3f51b5;
    color: #fff;
    box-shadow: 0 1px 6px rgba(89, 115, 255, 0.45);
  }

  /* Perfectly centered both vertically and horizontally */
  .login-center {
    margin: auto;
    width: 100%;
    max-width: 860px;
    padding: 32px 24px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 26px;
  }

  .brand {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .brand-logo {
    height: 44px;
    width: auto;
    display: block;
    filter: drop-shadow(0 4px 20px rgba(89, 115, 255, 0.32));
  }
  .brand-sub {
    margin-top: 9px;
    font-size: 12px;
    letter-spacing: 0.9px;
    color: rgba(255, 255, 255, 0.42);
  }

  /* Unified Two-Column Launcher Card */
  .launcher-card {
    width: 100%;
    display: flex;
    align-items: stretch;
    background: rgba(29, 32, 39, 0.94);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 10px;
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.65);
    overflow: hidden;
  }
  @media (max-width: 760px) {
    .launcher-card {
      flex-direction: column;
    }
  }

  /* Left Column: Servers */
  .col-servers {
    width: 430px;
    flex: 0 0 430px;
    display: flex;
    flex-direction: column;
    background: rgba(22, 24, 30, 0.65);
    border-right: 1px solid rgba(255, 255, 255, 0.06);
  }
  @media (max-width: 760px) {
    .col-servers {
      width: 100%;
      flex: none;
      border-right: none;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
  }
  .col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 14px 16px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }
  .col-title {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: rgba(255, 255, 255, 0.55);
  }
  .srv-count {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 9px;
    background: rgba(255, 255, 255, 0.07);
    color: rgba(255, 255, 255, 0.65);
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .pill-btn {
    padding: 4px 10px;
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.04);
    color: #ccc;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.12s, color 0.12s, border-color 0.12s;
  }
  .pill-btn:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }
  .pill-btn.active {
    background: rgba(255, 209, 128, 0.15);
    border-color: rgba(255, 209, 128, 0.45);
    color: #ffd180;
  }
  .pill-btn.accent {
    background: rgba(89, 115, 255, 0.18);
    border-color: rgba(89, 115, 255, 0.45);
    color: #b7c4ff;
  }
  .pill-btn.accent:hover {
    background: rgba(89, 115, 255, 0.3);
    color: #fff;
  }
  .pill-btn.subtle {
    font-size: 10.5px;
    color: rgba(255, 255, 255, 0.55);
  }

  .add-form,
  .edit-row {
    padding: 12px 14px;
    background: rgba(17, 19, 24, 0.8);
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .add-form input,
  .edit-row input {
    height: 32px;
    padding: 0 10px;
    background: #14161b;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 4px;
    color: #eee;
    font-size: 12.5px;
  }
  .add-form input:focus,
  .edit-row input:focus {
    outline: none;
    border-color: #5973ff;
  }
  .add-form-foot,
  .edit-row-btns {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .srv-list {
    flex: 1;
    min-height: 240px;
    max-height: 410px;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .srv-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 10px 10px 6px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.04);
    background: rgba(34, 36, 43, 0.72);
    cursor: pointer;
    position: relative;
    touch-action: manipulation;
    transition: background 0.14s, border-color 0.14s, opacity 0.14s;
  }
  @media (hover: hover) and (pointer: fine) {
    .srv-item:hover {
      background: rgba(42, 45, 56, 0.9);
      border-color: rgba(89, 115, 255, 0.25);
    }
    .srv-item.is-hidden:hover {
      opacity: 0.85;
    }
    .srv-item:hover .drag-grip {
      color: rgba(255, 255, 255, 0.5);
    }
    .srv-item:hover .srv-ops {
      opacity: 1;
    }
  }
  .srv-item.active {
    background: rgba(89, 115, 255, 0.14);
    border-color: rgba(89, 115, 255, 0.55);
    box-shadow: 0 0 20px rgba(89, 115, 255, 0.1);
  }
  .srv-item.is-hidden {
    opacity: 0.48;
  }
  .srv-item.dragging {
    opacity: 0.35;
  }
  .srv-item.drag-over {
    border-top: 2px solid #ffd180;
  }

  .drag-grip {
    font-size: 11px;
    color: rgba(255, 255, 255, 0.22);
    cursor: grab;
    user-select: none;
    padding: 0 2px;
    letter-spacing: -2px;
    flex-shrink: 0;
  }

  .status-bar {
    width: 3px;
    height: 30px;
    border-radius: 2px;
    background: #555;
    flex-shrink: 0;
  }
  .status-bar.ok { background: #47b165; }
  .status-bar.down { background: #ec3a3c; }
  .status-bar.probing { animation: pulse 1s infinite alternate; }
  @keyframes pulse {
    to { opacity: 0.25; }
  }

  .srv-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .srv-name-line {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .srv-name {
    font-size: 13.5px;
    font-weight: 500;
    color: #eee;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tag {
    font-size: 9px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    padding: 1px 5px;
    border-radius: 3px;
    flex-shrink: 0;
  }
  .off-tag {
    background: rgba(89, 115, 255, 0.2);
    color: #9fb0ff;
  }
  .hidden-tag {
    background: rgba(255, 255, 255, 0.08);
    color: #888;
  }
  .srv-meta {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: rgba(255, 255, 255, 0.42);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .srv-host {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sep {
    opacity: 0.4;
  }
  .srv-user {
    color: #ffd180;
    font-weight: 500;
  }

  /* Quick reorder / hide / edit controls */
  .srv-ops {
    display: flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .srv-ops.always-show {
    opacity: 1;
  }
  @media (hover: none) {
    .srv-ops {
      display: none;
    }
    .srv-ops.always-show {
      display: flex;
      opacity: 1;
    }
  }
  .op-ico {
    height: 22px;
    min-width: 22px;
    padding: 0 5px;
    border-radius: 3px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(20, 22, 27, 0.85);
    color: rgba(255, 255, 255, 0.65);
    font-size: 10.5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .op-ico:hover:not(:disabled) {
    background: #303444;
    color: #fff;
    border-color: rgba(89, 115, 255, 0.45);
  }
  .op-ico.muted-eye {
    color: #ffd180;
    border-color: rgba(255, 209, 128, 0.35);
  }
  .op-ico.danger:hover:not(:disabled) {
    background: rgba(236, 58, 60, 0.25);
    border-color: rgba(236, 58, 60, 0.55);
    color: #ff9e9e;
  }
  .op-ico:disabled {
    opacity: 0.25;
    cursor: not-allowed;
  }

  .srv-footer {
    padding: 10px 14px;
    border-top: 1px solid rgba(255, 255, 255, 0.05);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
    color: rgba(255, 255, 255, 0.36);
  }
  .hidden-summary {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .foot-link {
    background: none;
    border: none;
    padding: 0;
    color: #88a4ff;
    font-size: 11px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .foot-link:hover {
    text-decoration: underline;
    color: #b4c6ff;
  }

  /* Right Column: Auth Form */
  .col-auth {
    flex: 1;
    min-width: 0;
    padding: 28px 30px;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
  .auth-form {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .auth-head h2 {
    margin: 0;
    font-size: 22px;
    font-weight: 400;
    color: #fff;
  }
  .auth-srv-row {
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .auth-srv-name {
    font-size: 13.5px;
    font-weight: 500;
    color: #ffd180;
  }
  .status-pill {
    font-size: 10.5px;
    padding: 1px 7px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.06);
    color: #999;
  }
  .status-pill.ok {
    background: rgba(71, 177, 101, 0.16);
    color: #7ee098;
  }
  .status-pill.down {
    background: rgba(236, 58, 60, 0.16);
    color: #ff9a9a;
  }
  .reprobe-btn {
    background: none;
    border: none;
    padding: 0 3px;
    color: rgba(255, 255, 255, 0.4);
    font-size: 13px;
    cursor: pointer;
  }
  .reprobe-btn:hover {
    color: #fff;
  }
  .auth-srv-url {
    margin-top: 2px;
    font-size: 11px;
    font-family: var(--font-mono);
    color: rgba(255, 255, 255, 0.35);
  }

  .mode-seg {
    display: flex;
    background: #14161b;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 5px;
    padding: 3px;
    gap: 3px;
  }
  .mode-seg button {
    flex: 1;
    border: none;
    border-radius: 4px;
    padding: 7px 10px;
    background: transparent;
    color: rgba(255, 255, 255, 0.55);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.14s, color 0.14s;
  }
  .mode-seg button.active {
    background: #3f51b5;
    color: #fff;
  }

  .fields {
    display: flex;
    flex-direction: column;
    gap: 13px;
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .field-group label,
  .reg-badge-label {
    font-size: 11.5px;
    color: rgba(255, 255, 255, 0.6);
    font-weight: 500;
  }
  .reg-badge-card {
    background: #14161b;
    border: 1px solid rgba(236, 239, 255, 0.1);
    border-radius: 5px;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .reg-badge-summary {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .reg-badge-img {
    width: 42px;
    height: 42px;
    border-radius: 50%;
    flex-shrink: 0;
    display: block;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  }
  .reg-badge-meta {
    flex: 1;
    min-width: 0;
  }
  .reg-badge-title {
    font-size: 12px;
    font-weight: 600;
    color: #e4e8f7;
  }
  .reg-badge-sub {
    font-size: 11px;
    color: #7d85a0;
    margin-top: 2px;
  }
  .reg-badge-btns {
    display: flex;
    gap: 5px;
    flex-shrink: 0;
  }
  .mini-pill {
    padding: 4px 8px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.14);
    background: #232632;
    color: #cfd4e8;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }
  .mini-pill:hover,
  .mini-pill.active {
    background: #3f51b5;
    border-color: #5973ff;
    color: #fff;
  }
  .reg-badge-body {
    border-top: 1px solid rgba(236, 239, 255, 0.08);
    padding-top: 10px;
  }
  .field-group label .opt {
    font-weight: 400;
    color: rgba(255, 255, 255, 0.32);
  }
  .input-box {
    display: flex;
    align-items: center;
    gap: 9px;
    height: 38px;
    padding: 0 11px;
    background: #14161b;
    border: 1px solid rgba(255, 255, 255, 0.11);
    border-radius: 5px;
    transition: border-color 0.14s, box-shadow 0.14s;
  }
  .input-box:focus-within {
    border-color: #5973ff;
    box-shadow: 0 0 0 2px rgba(89, 115, 255, 0.18);
  }
  .f-ico {
    width: 16px;
    height: 16px;
    fill: rgba(255, 255, 255, 0.36);
    flex-shrink: 0;
  }
  .input-box input {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    color: #eee;
    font-size: 13.5px;
    padding: 0;
    box-shadow: none !important;
  }
  .input-box input:focus {
    outline: none;
  }
  .vis-btn {
    background: none;
    border: none;
    padding: 2px 4px;
    color: rgba(255, 255, 255, 0.42);
    font-size: 11px;
    cursor: pointer;
  }
  .vis-btn:hover {
    color: #fff;
  }

  .check-row {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
    color: rgba(255, 255, 255, 0.6);
    cursor: pointer;
  }
  .check-row input {
    accent-color: #5973ff;
  }
  .hint {
    font-size: 11.5px;
    color: rgba(255, 255, 255, 0.4);
    line-height: 1.5;
  }
  .amber {
    color: #ffd180;
  }
  .err-box {
    padding: 9px 12px;
    border-radius: 4px;
    background: rgba(236, 58, 60, 0.14);
    border-left: 3px solid #ec3a3c;
    color: #ff9e9e;
    font-size: 12.5px;
  }

  .auth-actions {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 2px;
  }
  .btn-primary {
    height: 40px;
    padding: 0 18px;
    border: none;
    border-radius: 5px;
    background: linear-gradient(186.7deg, #542fbf 0%, #2957d3 100%);
    box-shadow: 0 4px 18px rgba(89, 115, 255, 0.28);
    color: #fff;
    font-size: 14px;
    font-weight: 500;
    letter-spacing: 0.3px;
    cursor: pointer;
    transition: box-shadow 0.15s, opacity 0.15s;
  }
  .btn-primary.sm {
    height: 30px;
    font-size: 12px;
    padding: 0 12px;
  }
  .btn-primary.full {
    width: 100%;
  }
  .btn-primary:hover:not(:disabled) {
    box-shadow: 0 4px 24px rgba(89, 115, 255, 0.55);
  }
  .btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .link-alt {
    background: none;
    border: none;
    padding: 4px 0;
    color: #88a4ff;
    font-size: 12px;
    cursor: pointer;
    text-align: center;
  }
  .link-alt:hover {
    text-decoration: underline;
    color: #b4c6ff;
  }

  @media (max-width: 760px) {
    .lang-switcher {
      top: calc(var(--sat) + 8px);
      right: calc(var(--sar) + 10px);
    }
    .login-center {
      margin: 0 auto;
      padding: calc(var(--sat) + 40px) 10px calc(var(--sab) + 18px);
      gap: 10px;
    }
    .brand-logo {
      height: 30px;
    }
    .brand-sub {
      margin-top: 4px;
      font-size: 10.5px;
    }
    .col-servers {
      width: 100%;
      flex: 0 0 auto;
      border-right: none;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .col-head {
      padding: 7px 10px;
    }
    .pill-btn {
      padding: 3px 8px;
      font-size: 10.5px;
    }
    .srv-list {
      flex: none;
      min-height: 0;
      max-height: none;
      overflow-y: visible;
      padding: 6px 8px;
      gap: 4px;
    }
    .srv-item {
      padding: 7px 8px 7px 8px;
      gap: 7px;
      border-radius: 5px;
    }
    .drag-grip {
      display: none;
    }
    .srv-ops {
      display: none;
    }
    .srv-ops.always-show {
      display: flex;
      opacity: 1;
    }
    .status-bar {
      height: 22px;
    }
    .srv-main {
      gap: 1px;
    }
    .srv-name {
      font-size: 12.5px;
    }
    .srv-meta {
      font-size: 10.5px;
    }
    .srv-footer {
      padding: 5px 10px;
      font-size: 10px;
    }
    .col-auth {
      padding: 14px 12px 16px;
    }
    .auth-form {
      gap: 12px;
    }
    .auth-head h2 {
      font-size: 18px;
    }
    .auth-srv-row {
      margin-top: 4px;
    }
    .fields {
      gap: 10px;
    }
    .input-box {
      height: 40px;
    }
    .btn-primary {
      height: 42px;
    }
  }
</style>
