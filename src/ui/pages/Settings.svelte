<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { DEFAULT_SETTINGS, normalizeServerUrl, type ServerConfig } from '../../lib/state/config';
  import { isTauri } from '../../lib/api/http';
  import { idbClear } from '../../lib/game/idb';
  import PageBar from './PageBar.svelte';
  import { badgeUrl } from './helpers';

  // Server manager state
  let addingServer = $state(false);
  let newName = $state('');
  let newUrl = $state('');
  let editingId = $state<string | null>(null);
  let editName = $state('');
  let editUrl = $state('');

  // Cache clearing state
  let clearingCache = $state(false);
  let cacheStatus = $state('');
  let badgeFailed = $state(false);

  let myBadge = $derived(session.user?.badge ? badgeUrl(session.user?.username) : '');

  function save() {
    session.saveSettings();
  }

  function resetDefaults() {
    Object.assign(session.settings, DEFAULT_SETTINGS);
    session.saveSettings();
    ui.showToast('Settings reset to defaults');
  }

  function addCustomServer(e: Event) {
    e.preventDefault();
    if (!newUrl.trim()) return;
    const url = normalizeServerUrl(newUrl);
    const id = 'srv-' + Math.random().toString(36).slice(2, 9);
    const name = newName.trim() || url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    const entry: ServerConfig = { id, name, url, kind: 'private' };
    session.servers.push(entry);
    session.saveServers();
    newName = '';
    newUrl = '';
    addingServer = false;
    ui.showToast(`Added server "${name}"`);
  }

  function startEdit(s: ServerConfig) {
    if (s.builtin) return;
    editingId = s.id;
    editName = s.name;
    editUrl = s.url;
  }

  function commitEdit(e: Event, s: ServerConfig) {
    e.preventDefault();
    if (s.builtin || !editUrl.trim()) return;
    const url = normalizeServerUrl(editUrl);
    const name = editName.trim() || url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    s.name = name;
    s.url = url;
    session.saveServers();
    editingId = null;
    ui.showToast(`Updated server "${name}"`);
  }

  function deleteServer(s: ServerConfig) {
    if (s.builtin) return;
    if (session.server?.id === s.id) {
      ui.showToast('Disconnect before deleting the active server', 'error');
      return;
    }
    session.servers = session.servers.filter((x) => x.id !== s.id);
    session.saveServers();
    if (editingId === s.id) editingId = null;
    ui.showToast(`Removed server "${s.name}"`);
  }

  async function clearAllCaches() {
    if (clearingCache) return;
    clearingCache = true;
    cacheStatus = '';
    try {
      await idbClear();
      if (isTauri) {
        await invoke('clear_proxy_cache');
        cacheStatus = 'Terrain IndexedDB and native HTTP proxy cache cleared.';
      } else {
        cacheStatus = 'Terrain IndexedDB cache cleared.';
      }
      ui.showToast('Cache cleared');
    } catch (e: any) {
      cacheStatus = 'Failed to clear cache: ' + (e?.message || String(e));
      ui.showToast('Failed to clear cache', 'error');
    } finally {
      clearingCache = false;
    }
  }
</script>

<div class="page">
  <PageBar title="Settings" subtitle="Preferences are saved automatically">
    {#snippet actions()}
      <button class="ui-ghost-btn" onclick={resetDefaults}>Reset defaults</button>
    {/snippet}
  </PageBar>

  <div class="scroll">
    <div class="grid">
      <!-- Unified World View -->
      <section class="card">
        <div class="card-header">
          <h2>Unified World View</h2>
          <span class="hint-tag">LOD & Camera</span>
        </div>

        <div class="row col">
          <div class="row-top">
            <label for="max-detail">Max detailed rooms</label>
            <span class="val-pill">{session.settings.maxDetailRooms}</span>
          </div>
          <input
            id="max-detail"
            type="range"
            min="1"
            max="9"
            step="1"
            bind:value={session.settings.maxDetailRooms}
            onchange={save}
            oninput={save}
          />
          <p class="help">
            Maximum number of nearby rooms rendered in full live detail at once. Private servers (default limit: 2) and
            official servers may throttle concurrent room subscriptions.
          </p>
        </div>

        <div class="row col">
          <div class="row-top">
            <label for="detail-px">Detail zoom threshold</label>
            <span class="val-pill">{session.settings.detailMinRoomPx} px</span>
          </div>
          <input
            id="detail-px"
            type="range"
            min="120"
            max="600"
            step="10"
            bind:value={session.settings.detailMinRoomPx}
            onchange={save}
            oninput={save}
          />
          <p class="help">Minimum on-screen room size before switching from map overview to full live rendering.</p>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Show room names</div>
            <div class="sub">Display room coordinate labels over map tiles</div>
          </div>
          <label class="switch">
            <input type="checkbox" bind:checked={session.settings.showRoomNames} onchange={save} />
            <span class="slider"></span>
          </label>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Map overlay</div>
            <div class="sub">Information layer shown on zoomed-out map rooms</div>
          </div>
          <select class="ui-select" bind:value={session.settings.mapOverlay} onchange={save}>
            <option value="owner">Owner control level</option>
            <option value="minerals">Minerals</option>
            <option value="none">None</option>
          </select>
        </div>
      </section>

      <!-- Graphics & Shaders -->
      <section class="card">
        <div class="card-header">
          <h2>Graphics & Shaders</h2>
          <span class="hint-tag">PixiJS / WebGL</span>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Lighting</div>
            <div class="sub">Shader lighting quality on room structures</div>
          </div>
          <select class="ui-select" bind:value={session.settings.lighting} onchange={save}>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Swamp texture</div>
            <div class="sub">Animated shader ripples on swamp terrain</div>
          </div>
          <select class="ui-select" bind:value={session.settings.swampTexture} onchange={save}>
            <option value="animated">Animated</option>
            <option value="static">Static</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Terrain texture resolution</div>
            <div class="sub">Baked terrain texture size per detailed room</div>
          </div>
          <select class="ui-select" bind:value={session.settings.terrainResolution} onchange={save}>
            <option value={768}>768 × 768</option>
            <option value={1024}>1024 × 1024</option>
            <option value={1536}>1536 × 1536</option>
            <option value={2048}>2048 × 2048</option>
          </select>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Max FPS</div>
            <div class="sub">Frame rate cap to save CPU/GPU</div>
          </div>
          <select class="ui-select" bind:value={session.settings.maxFPS} onchange={save}>
            <option value={0}>VSync (Auto)</option>
            <option value={30}>30 FPS</option>
            <option value={60}>60 FPS</option>
            <option value={120}>120 FPS</option>
          </select>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Resolution scale</div>
            <div class="sub">Canvas render scale multiplier (DPR × scale)</div>
          </div>
          <select class="ui-select" bind:value={session.settings.resolutionScale} onchange={save}>
            <option value={0.5}>0.5×</option>
            <option value={0.75}>0.75×</option>
            <option value={1}>1.0× (Native)</option>
            <option value={1.25}>1.25×</option>
            <option value={1.5}>1.5×</option>
          </select>
        </div>
      </section>

      <!-- Room Display -->
      <section class="card">
        <div class="card-header">
          <h2>Room Display</h2>
          <span class="hint-tag">Overlays & Labels</span>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Show my creep names</div>
            <div class="sub">Render name labels above your own creeps</div>
          </div>
          <label class="switch">
            <input type="checkbox" bind:checked={session.settings.showMyNames} onchange={save} />
            <span class="slider"></span>
          </label>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Show enemy names</div>
            <div class="sub">Render name labels above hostile creeps</div>
          </div>
          <label class="switch">
            <input type="checkbox" bind:checked={session.settings.showEnemyNames} onchange={save} />
            <span class="slider"></span>
          </label>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Show flag names</div>
            <div class="sub">Display flag name captions inside rooms</div>
          </div>
          <label class="switch">
            <input type="checkbox" bind:checked={session.settings.showFlagsNames} onchange={save} />
            <span class="slider"></span>
          </label>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Show creep speech</div>
            <div class="sub">Display creep.say() speech bubbles</div>
          </div>
          <label class="switch">
            <input type="checkbox" bind:checked={session.settings.showCreepSpeech} onchange={save} />
            <span class="slider"></span>
          </label>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Show RoomVisuals</div>
            <div class="sub">Draw custom RoomVisual overlays from scripts</div>
          </div>
          <label class="switch">
            <input type="checkbox" bind:checked={session.settings.showRoomVisuals} onchange={save} />
            <span class="slider"></span>
          </label>
        </div>

        <div class="row">
          <div>
            <div class="lbl">Show MapVisuals</div>
            <div class="sub">Draw Game.map.visual overlays on the world map</div>
          </div>
          <label class="switch">
            <input type="checkbox" bind:checked={session.settings.showMapVisuals} onchange={save} />
            <span class="slider"></span>
          </label>
        </div>
      </section>

      <!-- Console & Account/Cache -->
      <div class="col-stack">
        <section class="card">
          <div class="card-header">
            <h2>Console</h2>
            <span class="hint-tag">Buffer</span>
          </div>

          <div class="row">
            <div>
              <div class="lbl">Max lines</div>
              <div class="sub">Number of console output lines retained in memory</div>
            </div>
            <select class="ui-select" bind:value={session.settings.consoleMaxLines} onchange={save}>
              <option value={200}>200 lines</option>
              <option value={500}>500 lines</option>
              <option value={1000}>1,000 lines</option>
              <option value={2000}>2,000 lines</option>
            </select>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2>Account & Cache</h2>
            <span class="hint-tag">{isTauri ? 'Desktop App' : 'Browser Mode'}</span>
          </div>

          <div class="acct-box">
            <div class="acct-avatar">
              {#if myBadge && !badgeFailed}
                <img src={myBadge} alt={session.user?.username ?? ''} onerror={() => (badgeFailed = true)} />
              {:else}
                <span>{(session.user?.username || '?').slice(0, 2).toUpperCase()}</span>
              {/if}
            </div>
            <div class="acct-info">
              <div class="acct-user">{session.user?.username ?? 'Not signed in'}</div>
              <div class="acct-srv">{session.server?.name ?? '—'}</div>
              <div class="acct-url mono">{session.server?.url ?? ''}</div>
            </div>
          </div>

          <div class="btn-row">
            <button class="ui-ghost-btn" onclick={clearAllCaches} disabled={clearingCache}>
              {clearingCache ? 'Clearing…' : 'Clear terrain & HTTP cache'}
            </button>
            <button class="ui-danger-btn" onclick={() => session.logout()}>Sign out</button>
          </div>
          {#if cacheStatus}
            <div class="cache-msg">{cacheStatus}</div>
          {/if}
        </section>
      </div>

      <!-- Servers management (full width) -->
      <section class="card span-all">
        <div class="card-header">
          <div class="head-left">
            <h2>Servers</h2>
            <span class="hint-tag">{session.servers.length} configured</span>
          </div>
          <div class="head-actions">
            <button class="ui-ghost-btn" onclick={() => (addingServer = !addingServer)}>
              {addingServer ? 'Cancel' : '+ Add custom server'}
            </button>
            <button class="ui-accent-btn" onclick={() => session.disconnect()}>Switch server</button>
          </div>
        </div>

        {#if addingServer}
          <form class="add-form" onsubmit={addCustomServer}>
            <input class="ui-input" placeholder="Server name (optional)" bind:value={newName} />
            <input
              class="ui-input grow"
              placeholder="Server URL, e.g. http://localhost:21025 or https://my-screeps.example.com"
              bind:value={newUrl}
              required
            />
            <button class="ui-accent-btn" type="submit">Add Server</button>
          </form>
        {/if}

        <div class="server-list">
          {#each session.servers as srv (srv.id)}
            {@const isCurrent = session.server?.id === srv.id}
            <div class="srv-row" class:current={isCurrent}>
              {#if editingId === srv.id}
                <form class="edit-form" onsubmit={(e) => commitEdit(e, srv)}>
                  <input class="ui-input" placeholder="Name" bind:value={editName} />
                  <input class="ui-input grow" placeholder="URL" bind:value={editUrl} required />
                  <button class="ui-accent-btn small" type="submit">Save</button>
                  <button class="ui-ghost-btn small" type="button" onclick={() => (editingId = null)}>Cancel</button>
                </form>
              {:else}
                <div class="srv-main">
                  <div class="srv-title">
                    <span class="srv-name">{srv.name}</span>
                    {#if isCurrent}
                      <span class="tag active">Connected</span>
                    {/if}
                    {#if srv.builtin}
                      <span class="tag builtin">Built-in</span>
                    {:else}
                      <span class="tag custom">Custom</span>
                    {/if}
                  </div>
                  <div class="srv-meta">
                    <span class="mono">{srv.url}</span>
                    {#if srv.username}
                      <span>· saved user: <b class="amber">{srv.username}</b></span>
                    {/if}
                  </div>
                </div>
                <div class="srv-actions">
                  {#if !srv.builtin}
                    <button class="ui-ghost-btn small" onclick={() => startEdit(srv)}>Edit</button>
                    <button
                      class="ui-danger-btn small"
                      disabled={isCurrent}
                      title={isCurrent ? 'Disconnect before deleting the active server' : 'Delete server'}
                      onclick={() => deleteServer(srv)}
                    >
                      Delete
                    </button>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </section>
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
  .scroll {
    flex: 1;
    overflow-y: auto;
    padding: 24px;
  }
  .grid {
    max-width: 1120px;
    margin: 0 auto;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(440px, 1fr));
    gap: 16px;
    align-items: start;
  }
  @media (max-width: 540px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
  .col-stack {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .span-all {
    grid-column: 1 / -1;
  }

  .card {
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.06);
    border-radius: 4px;
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 10px;
    border-bottom: 1px solid rgba(236, 239, 255, 0.07);
    flex-wrap: wrap;
  }
  .head-left,
  .head-actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .hint-tag {
    font-size: 11px;
    color: var(--ui-text-40);
    background: rgba(236, 239, 255, 0.05);
    padding: 2px 8px;
    border-radius: 10px;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .row.col {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }
  .row-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .row-top label,
  .lbl {
    font-size: 13px;
    font-weight: 500;
    color: var(--ui-text-80);
  }
  .sub,
  .help {
    font-size: 11px;
    color: var(--ui-text-40);
    margin: 2px 0 0;
    line-height: 1.45;
  }
  .val-pill {
    font-size: 12px;
    font-family: var(--font-mono);
    font-weight: 600;
    color: var(--amber);
    background: rgba(255, 209, 128, 0.12);
    padding: 2px 8px;
    border-radius: 3px;
  }
  input[type='range'] {
    width: 100%;
    accent-color: var(--ui-accent);
    cursor: pointer;
    margin: 2px 0;
  }

  .ui-select {
    min-width: 160px;
    height: 32px;
    background: #17191f;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    color: var(--ui-text-80);
    padding: 0 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .ui-select:focus {
    border-color: var(--ui-accent);
    box-shadow: none;
  }
  .ui-input {
    height: 34px;
    background: #17191f;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    color: var(--ui-text);
    padding: 0 10px;
    font-size: 12px;
  }
  .ui-input:focus {
    border-color: var(--ui-accent);
    box-shadow: none;
  }
  .ui-input.grow {
    flex: 1;
    min-width: 200px;
  }

  /* Toggle switch */
  .switch {
    position: relative;
    display: inline-block;
    width: 38px;
    height: 20px;
    flex-shrink: 0;
    cursor: pointer;
  }
  .switch input {
    opacity: 0;
    width: 0;
    height: 0;
  }
  .slider {
    position: absolute;
    inset: 0;
    background: rgba(236, 239, 255, 0.15);
    border-radius: 20px;
    transition: background 0.2s;
  }
  .slider::before {
    content: '';
    position: absolute;
    width: 14px;
    height: 14px;
    left: 3px;
    top: 3px;
    background: #ecefff;
    border-radius: 50%;
    transition: transform 0.2s;
  }
  .switch input:checked + .slider {
    background: var(--ui-accent);
  }
  .switch input:checked + .slider::before {
    transform: translateX(18px);
  }

  /* Account box */
  .acct-box {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    background: rgba(15, 16, 18, 0.4);
    border-radius: 4px;
  }
  .acct-avatar {
    width: 42px;
    height: 42px;
    border-radius: 50%;
    overflow: hidden;
    background: #131416;
    border: 1px solid rgba(89, 115, 255, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ui-accent);
    font-weight: 600;
    flex-shrink: 0;
  }
  .acct-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .acct-info {
    min-width: 0;
  }
  .acct-user {
    font-size: 14px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .acct-srv {
    font-size: 12px;
    color: var(--ui-text-60);
  }
  .acct-url {
    font-size: 11px;
    color: var(--ui-text-40);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .btn-row {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }
  .cache-msg {
    font-size: 12px;
    color: var(--ui-success);
  }

  /* Servers */
  .add-form,
  .edit-form {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
    width: 100%;
  }
  .add-form {
    padding: 12px;
    background: rgba(15, 16, 18, 0.45);
    border-radius: 4px;
  }
  .server-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .srv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    background: rgba(15, 16, 18, 0.35);
    border: 1px solid rgba(236, 239, 255, 0.06);
    border-radius: 4px;
  }
  .srv-row.current {
    border-color: rgba(89, 115, 255, 0.45);
    background: rgba(63, 68, 202, 0.12);
  }
  .srv-main {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .srv-title {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .srv-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .srv-meta {
    font-size: 11px;
    color: var(--ui-text-40);
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .tag {
    font-size: 10px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    padding: 1px 6px;
    border-radius: 3px;
  }
  .tag.active {
    background: rgba(128, 212, 123, 0.18);
    color: var(--ui-success);
  }
  .tag.builtin {
    background: rgba(89, 115, 255, 0.16);
    color: var(--ui-accent);
  }
  .tag.custom {
    background: rgba(236, 239, 255, 0.1);
    color: var(--ui-text-60);
  }
  .srv-actions {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
  }

  /* Buttons */
  .ui-ghost-btn,
  .ui-accent-btn,
  .ui-danger-btn {
    height: 34px;
    padding: 0 14px;
    border-radius: 3px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
    white-space: nowrap;
  }
  .ui-ghost-btn.small,
  .ui-accent-btn.small,
  .ui-danger-btn.small {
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
    box-shadow: 0 0 18px rgba(89, 115, 255, 0.35);
  }
  .ui-danger-btn {
    border: 1px solid rgba(255, 115, 120, 0.4);
    background: rgba(255, 115, 120, 0.12);
    color: var(--ui-warning);
  }
  .ui-danger-btn:hover:not(:disabled) {
    background: rgba(236, 58, 60, 0.28);
    color: #fff;
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
