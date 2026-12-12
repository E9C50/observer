<script lang="ts">
  import { session } from '../lib/state/session.svelte';
  import { type ServerConfig, normalizeServerUrl } from '../lib/state/config';
  import { ScreepsApi } from '../lib/api/api';

  let selectedId = $state(session.server?.id || session.servers[0]?.id);
  let selected = $derived(session.servers.find((s) => s.id === selectedId) || session.servers[0]);

  let mode = $state<'token' | 'password'>('token');
  let token = $state('');
  let email = $state('');
  let password = $state('');
  let serverPassword = $state('');
  let savePassword = $state(true);
  let busy = $state(false);
  let message = $state('');
  let registering = $state(false);

  // add-server form
  let adding = $state(false);
  let newName = $state('');
  let newUrl = $state('');
  let serverStatus = $state<Record<string, { ok: boolean; users?: number; version?: string } | null>>({});

  $effect(() => {
    const s = selected;
    if (!s) return;
    mode = s.kind === 'official' ? (s.email && !s.token ? 'password' : 'token') : 'password';
    token = s.token || '';
    email = s.email || s.username || '';
    password = s.password || '';
    serverPassword = s.serverPassword || '';
    savePassword = s.savePassword ?? true;
    message = session.status === 'error' && session.server?.id === s.id ? session.error : '';
  });

  async function probe(s: ServerConfig) {
    try {
      const api = new ScreepsApi(s.url);
      const v = await api.version();
      serverStatus[s.id] = { ok: true, users: v?.users, version: v?.serverData?.version || (v?.package ? `pkg ${v.package}` : '') };
    } catch {
      serverStatus[s.id] = { ok: false };
    }
  }

  $effect(() => {
    for (const s of session.servers) if (!(s.id in serverStatus)) {
      serverStatus[s.id] = null;
      probe(s);
    }
  });

  async function submit(e: Event) {
    e.preventDefault();
    if (!selected) return;
    busy = true;
    message = '';
    const s = session.servers.find((x) => x.id === selected.id)!;
    s.savePassword = savePassword;
    s.serverPassword = serverPassword.trim() || undefined;
    const ok = await session.connect(
      s,
      mode === 'token' ? { token: token.trim() } : { email: email.trim(), password },
    );
    busy = false;
    if (!ok) message = session.error || 'Sign in failed';
  }

  async function register() {
    if (!selected) return;
    busy = true;
    message = '';
    try {
      const api = new ScreepsApi(selected.url);
      await api.register(email.trim(), password, undefined);
      message = 'Account created, signing in…';
      const ok = await session.connect(selected, { email: email.trim(), password });
      if (!ok) message = session.error;
    } catch (e: any) {
      message = e?.message || String(e);
    }
    busy = false;
    registering = false;
  }

  function addServer(e: Event) {
    e.preventDefault();
    if (!newUrl.trim()) return;
    const url = normalizeServerUrl(newUrl);
    const id = 'srv-' + Math.random().toString(36).slice(2, 9);
    const s: ServerConfig = { id, name: newName.trim() || url.replace(/^https?:\/\//, '').replace(/\/$/, ''), url, kind: 'private' };
    session.servers.push(s);
    session.saveServers();
    selectedId = id;
    adding = false;
    newName = '';
    newUrl = '';
  }

  function removeServer(s: ServerConfig) {
    if (s.builtin) return;
    session.servers = session.servers.filter((x) => x.id !== s.id);
    session.saveServers();
    if (selectedId === s.id) selectedId = session.servers[0]?.id;
  }
</script>

<div class="login-screen">
  <div class="brand">
    <div class="logo">SCREEPS</div>
    <div class="sub">Cross-platform client · unified world view</div>
  </div>

  <div class="panels fade-in">
    <div class="servers">
      <div class="servers-head">
        <span>Servers</span>
        <button class="btn small flat" onclick={() => (adding = !adding)}>{adding ? 'Cancel' : '+ Add server'}</button>
      </div>
      {#if adding}
        <form class="add" onsubmit={addServer}>
          <input placeholder="Name (optional)" bind:value={newName} />
          <input placeholder="Host, e.g. localhost:21025 or https://server.com" bind:value={newUrl} />
          <button class="btn primary" type="submit">Add</button>
        </form>
      {/if}
      <div class="list">
        {#each session.servers as s (s.id)}
          {@const st = serverStatus[s.id]}
          <div
            class="card"
            class:active={s.id === selectedId}
            class:official={s.kind === 'official'}
            role="button"
            tabindex="0"
            onclick={() => (selectedId = s.id)}
            onkeydown={(e) => e.key === 'Enter' && (selectedId = s.id)}
          >
            <div class="status" class:ok={st?.ok} class:down={st && !st.ok} class:loading={st === null}></div>
            <div class="info">
              <div class="name">{s.name}</div>
              <div class="host">
                {s.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                {#if st?.ok && st.users !== undefined}· {st.users} players{/if}
                {#if s.username}· <span class="user">{s.username}</span>{/if}
              </div>
            </div>
            {#if !s.builtin}
              <button
                class="remove"
                title="Remove server"
                onclick={(e) => {
                  e.stopPropagation();
                  removeServer(s);
                }}>×</button
              >
            {/if}
          </div>
        {/each}
      </div>
    </div>

    {#if selected}
      <form class="window" onsubmit={submit}>
        <h2>{registering ? 'Create account' : 'Sign in'}</h2>
        <div class="server-name">{selected.name}</div>

        {#if selected.kind === 'official' && !registering}
          <div class="tabs">
            <button type="button" class:active={mode === 'token'} onclick={() => (mode = 'token')}>Auth token</button>
            <button type="button" class:active={mode === 'password'} onclick={() => (mode = 'password')}>E-mail / password</button>
          </div>
        {/if}

        {#if mode === 'token' && selected.kind === 'official' && !registering}
          <label class="field">
            <span class="ico">🔑</span>
            <input type="password" placeholder="Auth token" bind:value={token} autocomplete="off" />
          </label>
          <div class="hint">
            Generate a token at <span class="amber">screeps.com → Account → Auth Tokens</span> (full access recommended).
          </div>
        {:else}
          <label class="field">
            <span class="ico">👤</span>
            <input placeholder={selected.kind === 'official' ? 'E-mail or username' : 'Username'} bind:value={email} autocomplete="username" />
          </label>
          <label class="field">
            <span class="ico">🔒</span>
            <input type="password" placeholder="Password" bind:value={password} autocomplete="current-password" />
          </label>
          {#if selected.kind === 'private' && !registering}
            <label class="field">
              <span class="ico">🛡</span>
              <input type="password" placeholder="Server password (optional)" bind:value={serverPassword} autocomplete="off" />
            </label>
          {/if}
          <label class="check"><input type="checkbox" bind:checked={savePassword} /> Remember password</label>
          {#if selected.kind === 'private'}
            <div class="hint">Private servers need <span class="amber">screepsmod-auth</span> for password sign-in.</div>
          {/if}
        {/if}

        {#if message}<div class="error">{message}</div>{/if}

        <div class="controls">
          {#if registering}
            <button class="btn primary" class:loading={busy} type="button" disabled={busy} onclick={register}>Register</button>
            <button class="btn flat" type="button" onclick={() => (registering = false)}>Back</button>
          {:else}
            <button class="btn primary" class:loading={busy} type="submit" disabled={busy}>Sign in</button>
            {#if selected.kind === 'private'}
              <button class="btn flat" type="button" onclick={() => (registering = true)}>Register</button>
            {/if}
          {/if}
        </div>
      </form>
    {/if}
  </div>
</div>

<style>
  .login-screen {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding-top: 7vh;
    background: radial-gradient(60% 40% at 20% 10%, rgba(89, 115, 255, 0.12), transparent),
      linear-gradient(to bottom, #222 0%, #111 100%);
    overflow: auto;
  }
  .brand {
    text-align: center;
    margin-bottom: 36px;
  }
  .logo {
    font-size: 42px;
    letter-spacing: 10px;
    font-weight: 300;
    color: var(--amber);
  }
  .sub {
    color: var(--text-muted);
    font-size: 12px;
    margin-top: 6px;
    letter-spacing: 1px;
  }
  .panels {
    display: flex;
    gap: 24px;
    align-items: flex-start;
  }
  .servers {
    width: 380px;
  }
  .servers-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    color: var(--ui-text-60);
    text-transform: uppercase;
    font-size: 11px;
    font-weight: bold;
    margin-bottom: 8px;
  }
  .add {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 10px;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .card {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 64px;
    padding: 0 16px;
    background: var(--ui-card);
    border-radius: 4px;
    cursor: pointer;
    transition: box-shadow 0.26s, background 0.26s;
    position: relative;
  }
  .card:hover {
    box-shadow: 0 0 0 1px rgba(89, 115, 255, 0.3), 0 0 30px rgba(89, 115, 255, 0.06);
  }
  .card.active {
    box-shadow: 0 0 0 1px var(--ui-accent), 0 0 20px rgba(89, 115, 255, 0.16);
  }
  .card.official.active {
    background: var(--ui-primary);
  }
  .status {
    width: 2px;
    height: 32px;
    background: #555;
    border-radius: 1px;
  }
  .status.ok {
    background: var(--ui-success);
  }
  .status.down {
    background: #ec3a3c;
  }
  .status.loading {
    animation: pulse 1s infinite alternate;
  }
  @keyframes pulse {
    to {
      opacity: 0.3;
    }
  }
  .info {
    flex: 1;
    min-width: 0;
  }
  .name {
    font-size: 15px;
    font-weight: 500;
    color: var(--ui-text-80);
  }
  .host {
    font-size: 12px;
    color: var(--ui-text-40);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card.official.active .host {
    color: rgba(255, 255, 255, 0.6);
  }
  .user {
    color: var(--amber);
  }
  .remove {
    background: none;
    border: none;
    color: #666;
    font-size: 18px;
    cursor: pointer;
  }
  .remove:hover {
    color: #ccc;
  }
  .window {
    width: 340px;
    background: #222;
    border-radius: 10px;
    padding: 20px 22px;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h2 {
    margin: 0;
    text-align: center;
    color: var(--amber);
    font-weight: 300;
    font-size: 24px;
  }
  .server-name {
    text-align: center;
    color: var(--text-muted);
    font-size: 12px;
    margin-top: -6px;
    margin-bottom: 6px;
  }
  .tabs {
    display: flex;
    border-bottom: 1px solid #444;
  }
  .tabs button {
    flex: 1;
    background: none;
    border: none;
    padding: 6px;
    color: var(--text-label);
    cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .tabs button.active {
    color: var(--text-bright);
    border-bottom-color: var(--primary);
  }
  .field {
    display: flex;
    align-items: center;
    gap: 10px;
    border-bottom: 1px solid #444;
  }
  .field:focus-within {
    border-bottom: 2px solid var(--primary);
  }
  .field .ico {
    width: 24px;
    text-align: center;
    opacity: 0.5;
    filter: grayscale(1);
  }
  .field input {
    flex: 1;
    background: transparent;
    font-size: 16px;
    padding: 8px 0;
    box-shadow: none !important;
  }
  .check {
    color: var(--text-label);
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .hint {
    font-size: 11px;
    color: var(--text-muted);
    line-height: 1.5;
  }
  .error {
    color: var(--warn);
    font-size: 12px;
  }
  .controls {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 4px;
  }
  .controls .btn.primary {
    min-width: 100px;
  }
</style>
