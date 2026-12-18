<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import {
    DEFAULT_CONSOLE_BUTTONS,
    DEFAULT_SETTINGS,
    normalizeServerUrl,
    type ConsoleButtonConfig,
    type ServerConfig,
  } from '../../lib/state/config';
  import { isTauri } from '../../lib/api/http';
  import { idbClear } from '../../lib/game/idb';
  import { terrainRepo } from '../../lib/game/terrain';
  import { clearBadgeCache } from '../../lib/world/badges';
  import { clearSelection } from '../actions';
  import { clearRoomThumbnailCache } from './RoomThumbnail.svelte';
  import PageBar from './PageBar.svelte';
  import { badgeUrl, fmtCredits } from './helpers';

  const BTN_COLORS = [
    { value: '', label: 'Default' },
    { value: '#3f51b5', label: 'Indigo' },
    { value: '#4db6ac', label: 'Teal' },
    { value: '#d98a2b', label: 'Amber' },
    { value: '#c54444', label: 'Crimson' },
    { value: '#4c9a57', label: 'Green' },
  ];

  const NOTIFY_INTERVALS = [
    { value: 0, label: 'Disabled' },
    { value: 5, label: '5 minutes' },
    { value: 10, label: '10 minutes' },
    { value: 30, label: '30 minutes' },
    { value: 60, label: '1 hour' },
    { value: 180, label: '3 hours' },
    { value: 360, label: '6 hours' },
    { value: 720, label: '12 hours' },
    { value: 1440, label: '24 hours' },
  ];

  // Official Account notification preferences (POST /api/user/notify-prefs)
  let notifySendOnline = $state(Boolean(session.user?.notifyPrefs?.sendOnline));
  let notifyErrorsInterval = $state<number>(Number(session.user?.notifyPrefs?.errorsInterval) || 0);
  let notifyDisabledOnMessages = $state(Boolean(session.user?.notifyPrefs?.disabledOnMessages));
  let savingNotify = $state(false);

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

  let myBadge = $derived(session.user?.username ? badgeUrl(session.user.username) : '');

  $effect(() => {
    void session.badgeVersion;
    badgeFailed = false;
  });

  function save() {
    session.saveSettings();
  }

  function resetDefaults() {
    Object.assign(session.settings, {
      ...DEFAULT_SETTINGS,
      consoleButtons: DEFAULT_CONSOLE_BUTTONS.map((b) => ({ ...b })),
    });
    session.saveSettings();
    ui.showToast('Settings reset to defaults');
  }

  function makeButton(index: number): ConsoleButtonConfig {
    return {
      id: 'btn-' + Math.random().toString(36).slice(2, 9),
      label: `Cmd ${index + 1}`,
      command: '',
      color: '',
    };
  }

  function setButtonCount(raw: number) {
    const target = Math.max(0, Math.min(20, Math.floor(Number(raw) || 0)));
    const cur = session.settings.consoleButtons;
    if (target > cur.length) {
      const next = [...cur];
      while (next.length < target) next.push(makeButton(next.length));
      session.settings.consoleButtons = next;
    } else if (target < cur.length) {
      session.settings.consoleButtons = cur.slice(0, target);
    }
    save();
  }

  function addConsoleButton() {
    if (session.settings.consoleButtons.length >= 20) return;
    session.settings.consoleButtons = [
      ...session.settings.consoleButtons,
      makeButton(session.settings.consoleButtons.length),
    ];
    save();
  }

  function removeConsoleButton(id: string) {
    session.settings.consoleButtons = session.settings.consoleButtons.filter((b) => b.id !== id);
    save();
  }

  function moveConsoleButton(index: number, delta: -1 | 1) {
    const nextIdx = index + delta;
    const list = session.settings.consoleButtons;
    if (nextIdx < 0 || nextIdx >= list.length) return;
    const copy = [...list];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    session.settings.consoleButtons = copy;
    save();
  }

  async function saveNotifyPrefs() {
    if (!session.api || savingNotify) return;
    savingNotify = true;
    try {
      const prefs = {
        sendOnline: notifySendOnline,
        errorsInterval: Number(notifyErrorsInterval) || 0,
        disabledOnMessages: notifyDisabledOnMessages,
      };
      await session.api.notifyPrefs(prefs);
      if (session.user) {
        session.user = { ...session.user, notifyPrefs: { ...(session.user.notifyPrefs || {}), ...prefs } };
      }
      ui.showToast('Notification preferences saved');
    } catch (e: any) {
      ui.showToast(e?.message || 'Failed to update notification preferences', 'error');
    } finally {
      savingNotify = false;
    }
  }

  onMount(async () => {
    session.api?.me().then((me) => {
      if (me) {
        session.user = me;
        notifySendOnline = Boolean(me.notifyPrefs?.sendOnline);
        notifyErrorsInterval = Number(me.notifyPrefs?.errorsInterval) || 0;
        notifyDisabledOnMessages = Boolean(me.notifyPrefs?.disabledOnMessages);
      }
    }).catch(() => {});
    const sec = ui.settingsFocusSection;
    if (sec) {
      ui.settingsFocusSection = null;
      await tick();
      document.getElementById(`settings-${sec}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  function setDetailRooms(n: number) {
    session.settings.maxDetailRooms = n;
    save();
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

  function moveServer(index: number, delta: -1 | 1) {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= session.servers.length) return;
    const copy = [...session.servers];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    session.servers = copy;
    session.saveServers();
  }

  function toggleHideServer(s: ServerConfig) {
    s.hidden = !s.hidden;
    session.saveServers();
    ui.showToast(s.hidden ? `Hidden "${s.name}" from login list` : `Restored "${s.name}" to login list`);
  }

  async function clearAllCaches() {
    if (clearingCache) return;
    clearingCache = true;
    cacheStatus = '';
    try {
      // 1. Destroy live map sectors, detail rooms & stats before clearing caches so nothing
      //    retains stale terrain textures or badge sprites.
      clearSelection();
      ui.world?.reloadAfterCacheClear();
      // 2. Wipe in-memory terrain (and cancel/invalidate any in-flight fetches before IDB clear),
      //    plus cross-shard thumbnail terrain & badge texture caches.
      terrainRepo.clear();
      clearRoomThumbnailCache();
      clearBadgeCache();
      // 3. Wipe persistent IndexedDB & native proxy disk cache.
      await idbClear();
      if (isTauri) {
        await invoke('clear_proxy_cache');
        cacheStatus = 'Cleared memory, terrain IndexedDB, badge, and native HTTP proxy caches. Map will reload fresh data.';
      } else {
        cacheStatus = 'Cleared memory, terrain IndexedDB, and badge caches. Map will reload fresh data.';
      }
      badgeFailed = false;
      ui.showToast('Cache cleared — map will reload');
    } catch (e: any) {
      cacheStatus = 'Failed to clear cache: ' + (e?.message || String(e));
      ui.showToast('Failed to clear cache', 'error');
    } finally {
      clearingCache = false;
    }
  }
</script>

<div class="page-scroll">
  <section class="account">
    <PageBar
      title="Account & Settings"
      subtitle="Official account management and client display preferences"
      maxWidth="760px"
    >
      {#snippet actions()}
        <button type="button" class="md-btn" onclick={resetDefaults}>Reset defaults</button>
      {/snippet}
    </PageBar>

    <div class="account-body">
      <!-- Official Account block -->
      <div class="account-block">
        <h2>Account</h2>

        <div class="account-option">
          <div class="opt-label">Username</div>
          <div class="opt-val">
            <span class="val-strong">{session.user?.username ?? '—'}</span>
            <button type="button" class="link-btn" onclick={() => ui.openProfile()}>View profile</button>
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Badge</div>
          <div class="opt-val">
            {#if myBadge && !badgeFailed}
              <img class="val-badge" src={myBadge} alt="" onerror={() => (badgeFailed = true)} />
            {:else}
              <span class="val-muted">None</span>
            {/if}
            <button type="button" class="md-btn small" onclick={() => (ui.badgeEditorOpen = true)}>
              Change badge
            </button>
          </div>
        </div>

        {#if session.user?.email}
          <div class="account-option">
            <div class="opt-label">Email</div>
            <div class="opt-val"><span class="val-muted">{session.user.email}</span></div>
          </div>
        {/if}

        <div class="account-option">
          <div class="opt-label">CPU Limit</div>
          <div class="opt-val"><span class="val-accent">{session.user?.cpu ?? 0}</span></div>
        </div>

        <div class="account-option">
          <div class="opt-label">Credits</div>
          <div class="opt-val"><span class="val-amber">{fmtCredits(session.user?.money ?? 0)}</span></div>
        </div>

        <div class="account-option">
          <div class="opt-label">Power Creeps</div>
          <div class="opt-val">
            <button type="button" class="md-btn primary small" onclick={() => (ui.page = 'power')}>
              Manage Power Creeps
            </button>
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Current Server</div>
          <div class="opt-val">
            <span class="val-muted">{session.server?.name ?? '—'}{session.shard ? ` (${session.shard})` : ''}</span>
            <div class="inline-btns">
              <button type="button" class="md-btn small" onclick={() => session.disconnect()}>Change server</button>
              <button type="button" class="md-btn danger small" onclick={() => session.logout()}>Sign out</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Official Notifications Preferences (section.account notifyPrefs) -->
      <div class="account-block">
        <h2>Notifications</h2>

        <div class="account-option">
          <div>
            <div class="opt-label">Send notifications when online</div>
            <p class="opt-help">Deliver email notifications even while you have an active game session.</p>
          </div>
          <div class="opt-val">
            <input
              type="checkbox"
              class="off-check"
              disabled={savingNotify}
              bind:checked={notifySendOnline}
              onchange={saveNotifyPrefs}
            />
          </div>
        </div>

        <div class="account-option">
          <div>
            <div class="opt-label">Script error notification interval</div>
            <p class="opt-help">How often uncaught script exception summaries are emailed.</p>
          </div>
          <div class="opt-val">
            <select
              class="off-select"
              disabled={savingNotify}
              bind:value={notifyErrorsInterval}
              onchange={saveNotifyPrefs}
            >
              {#each NOTIFY_INTERVALS as opt (opt.value)}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
          </div>
        </div>

        <div class="account-option">
          <div>
            <div class="opt-label">Disable notifications on incoming messages</div>
            <p class="opt-help">Mute email alerts when other players send you private messages.</p>
          </div>
          <div class="opt-val">
            <input
              type="checkbox"
              class="off-check"
              disabled={savingNotify}
              bind:checked={notifyDisabledOnMessages}
              onchange={saveNotifyPrefs}
            />
          </div>
        </div>
      </div>

      <!-- Unified World View -->
      <div class="account-block">
        <h2>Unified World View</h2>

        <div class="account-option col">
          <div class="opt-top">
            <label class="opt-label" for="max-detail">Max detailed rooms</label>
            <div class="preset-row">
              {#each [1, 4, 9, 16, 25] as n}
                <button
                  type="button"
                  class="preset-btn"
                  class:active={session.settings.maxDetailRooms === n}
                  onclick={() => setDetailRooms(n)}
                >
                  {n === 4 ? '2×2' : n === 9 ? '3×3' : n === 16 ? '4×4' : n === 25 ? '5×5' : '1'}
                </button>
              {/each}
              <span class="val-pill">{session.settings.maxDetailRooms}</span>
            </div>
          </div>
          <input
            id="max-detail"
            type="range"
            min="1"
            max="25"
            step="1"
            bind:value={session.settings.maxDetailRooms}
            onchange={save}
            oninput={save}
          />
          <p class="opt-help">
            Simultaneous live detailed rooms (supports up to 4×4 = 16 or 5×5 = 25 on private servers with lifted
            subscription limits; throttled rooms automatically fall back to simplified map view).
          </p>
        </div>

        <div class="account-option col">
          <div class="opt-top">
            <label class="opt-label" for="detail-px">Detail zoom threshold</label>
            <span class="val-pill">{session.settings.detailMinRoomPx} px</span>
          </div>
          <input
            id="detail-px"
            type="range"
            min="100"
            max="500"
            step="10"
            bind:value={session.settings.detailMinRoomPx}
            onchange={save}
            oninput={save}
          />
          <p class="opt-help">Minimum on-screen room size before activating full detail rendering.</p>
        </div>

        <div class="account-option">
          <div class="opt-label">Map overlay</div>
          <div class="opt-val">
            <select class="off-select" bind:value={session.settings.mapOverlay} onchange={save}>
              <option value="owner">Owner control level</option>
              <option value="minerals">Minerals</option>
              <option value="none">None</option>
            </select>
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Show room names</div>
          <div class="opt-val">
            <input type="checkbox" class="off-check" bind:checked={session.settings.showRoomNames} onchange={save} />
          </div>
        </div>
      </div>

      <!-- Display & Graphics -->
      <div class="account-block">
        <h2>Display &amp; Graphics</h2>

        <div class="account-option">
          <div class="opt-label">Lighting</div>
          <div class="opt-val">
            <select class="off-select" bind:value={session.settings.lighting} onchange={save}>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
              <option value="disabled">Disabled</option>
            </select>
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Swamp texture</div>
          <div class="opt-val">
            <select class="off-select" bind:value={session.settings.swampTexture} onchange={save}>
              <option value="animated">Animated</option>
              <option value="static">Static</option>
              <option value="disabled">Disabled</option>
            </select>
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Frame rate limit</div>
          <div class="opt-val">
            <select class="off-select" bind:value={session.settings.maxFPS} onchange={save}>
              <option value={0}>Native VSync (recommended)</option>
              <option value={60}>60 FPS</option>
              <option value={30}>30 FPS (power saving)</option>
            </select>
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Show my creep names</div>
          <div class="opt-val">
            <input type="checkbox" class="off-check" bind:checked={session.settings.showMyNames} onchange={save} />
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Show hostile creep names</div>
          <div class="opt-val">
            <input type="checkbox" class="off-check" bind:checked={session.settings.showEnemyNames} onchange={save} />
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Show flag names</div>
          <div class="opt-val">
            <input type="checkbox" class="off-check" bind:checked={session.settings.showFlagsNames} onchange={save} />
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Show creep speech</div>
          <div class="opt-val">
            <input type="checkbox" class="off-check" bind:checked={session.settings.showCreepSpeech} onchange={save} />
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Show RoomVisual overlays</div>
          <div class="opt-val">
            <input type="checkbox" class="off-check" bind:checked={session.settings.showRoomVisuals} onchange={save} />
          </div>
        </div>

        <div class="account-option">
          <div class="opt-label">Show MapVisual overlays</div>
          <div class="opt-val">
            <input type="checkbox" class="off-check" bind:checked={session.settings.showMapVisuals} onchange={save} />
          </div>
        </div>
      </div>

      <!-- Console & Custom Buttons -->
      <div class="account-block" id="settings-consoleButtons">
        <div class="block-head">
          <h2>Console &amp; Custom Buttons</h2>
          <button
            type="button"
            class="md-btn primary small"
            disabled={session.settings.consoleButtons.length >= 20}
            onclick={addConsoleButton}
          >
            + Add button
          </button>
        </div>

        <div class="account-option">
          <div class="opt-label">Console panel dock</div>
          <div class="opt-val">
            <div class="preset-row">
              {#each [
                { id: 'left', label: 'Left Split' },
                { id: 'bottom', label: 'Bottom' },
                { id: 'right', label: 'Right Split' },
              ] as opt (opt.id)}
                <button
                  type="button"
                  class="preset-btn"
                  class:active={session.settings.panelDock === opt.id}
                  onclick={() => {
                    session.settings.panelDock = opt.id as any;
                    save();
                  }}
                >
                  {opt.label}
                </button>
              {/each}
            </div>
          </div>
        </div>

        <div class="account-option col">
          <div class="opt-top">
            <label class="opt-label" for="console-lines">Console max lines</label>
            <span class="val-pill">{session.settings.consoleMaxLines}</span>
          </div>
          <input
            id="console-lines"
            type="range"
            min="100"
            max="2000"
            step="100"
            bind:value={session.settings.consoleMaxLines}
            onchange={save}
            oninput={save}
          />
        </div>

        <div class="account-option">
          <div class="opt-label">Custom button count (0–20)</div>
          <div class="opt-val count-ctrl">
            <button
              type="button"
              class="cnt-btn"
              disabled={session.settings.consoleButtons.length <= 0}
              onclick={() => setButtonCount(session.settings.consoleButtons.length - 1)}
            >
              −
            </button>
            <input
              type="number"
              class="cnt-input"
              min="0"
              max="20"
              value={session.settings.consoleButtons.length}
              onchange={(e) => setButtonCount(Number((e.currentTarget as HTMLInputElement).value))}
            />
            <button
              type="button"
              class="cnt-btn"
              disabled={session.settings.consoleButtons.length >= 20}
              onclick={() => setButtonCount(session.settings.consoleButtons.length + 1)}
            >
              +
            </button>
          </div>
        </div>

        {#if session.settings.consoleButtons.length === 0}
          <p class="opt-help" style="padding: 12px 0">
            No custom console buttons configured. Click "+ Add button" or raise the count above to add one-click command buttons to the left of Console.
          </p>
        {:else}
          <div class="cbtn-list">
            {#each session.settings.consoleButtons as btn, idx (btn.id)}
              <div class="cbtn-row">
                <span class="cbtn-idx">{idx + 1}</span>
                <input
                  type="text"
                  class="cbtn-label"
                  maxlength="18"
                  placeholder="Label"
                  bind:value={btn.label}
                  oninput={save}
                />
                <input
                  type="text"
                  class="cbtn-cmd"
                  placeholder="JavaScript command (e.g. Game.cpu.bucket)"
                  bind:value={btn.command}
                  oninput={save}
                />
                <select class="off-select cbtn-color" bind:value={btn.color} onchange={save} title="Button color">
                  {#each BTN_COLORS as c}
                    <option value={c.value}>{c.label}</option>
                  {/each}
                </select>
                <div class="cbtn-ops">
                  <button
                    type="button"
                    class="mini-op"
                    title="Move up"
                    disabled={idx === 0}
                    onclick={() => moveConsoleButton(idx, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="mini-op"
                    title="Move down"
                    disabled={idx === session.settings.consoleButtons.length - 1}
                    onclick={() => moveConsoleButton(idx, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    class="mini-op del"
                    title="Remove button"
                    onclick={() => removeConsoleButton(btn.id)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Servers -->
      <div class="account-block">
        <div class="block-head">
          <h2>Servers</h2>
          <button type="button" class="md-btn primary small" onclick={() => (addingServer = !addingServer)}>
            {addingServer ? 'Cancel' : '+ Add server'}
          </button>
        </div>

        {#if addingServer}
          <form class="srv-form" onsubmit={addCustomServer}>
            <input type="text" placeholder="Server name" bind:value={newName} />
            <input type="text" placeholder="http://host:21025/" bind:value={newUrl} required />
            <button type="submit" class="md-btn primary small">Save</button>
          </form>
        {/if}

        {#each session.servers as s, idx (s.id)}
          <div class="account-option" class:srv-hidden={s.hidden}>
            {#if editingId === s.id}
              <form class="srv-form inline" onsubmit={(e) => commitEdit(e, s)}>
                <input type="text" bind:value={editName} placeholder="Name" />
                <input type="text" bind:value={editUrl} placeholder="URL" required />
                <button type="submit" class="md-btn primary small">Save</button>
                <button type="button" class="md-btn small" onclick={() => (editingId = null)}>Cancel</button>
              </form>
            {:else}
              <div class="srv-info">
                <div class="srv-name">
                  {s.name}
                  {#if session.server?.id === s.id}
                    <span class="active-tag">ACTIVE</span>
                  {/if}
                  {#if s.hidden}
                    <span class="hidden-tag">HIDDEN</span>
                  {/if}
                </div>
                <div class="srv-url">{s.url}</div>
              </div>
              <div class="inline-btns">
                <button
                  type="button"
                  class="mini-op"
                  title="Move up"
                  disabled={idx === 0}
                  onclick={() => moveServer(idx, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  class="mini-op"
                  title="Move down"
                  disabled={idx === session.servers.length - 1}
                  onclick={() => moveServer(idx, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  class="md-btn small"
                  onclick={() => toggleHideServer(s)}
                >
                  {s.hidden ? 'Show' : 'Hide'}
                </button>
                {#if !s.builtin}
                  <button type="button" class="md-btn small" onclick={() => startEdit(s)}>Edit</button>
                  <button type="button" class="md-btn danger small" onclick={() => deleteServer(s)}>Delete</button>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      </div>

      <!-- Cache & Storage -->
      <div class="account-block">
        <h2>Cache &amp; Storage</h2>
        <div class="account-option">
          <div class="opt-label">Local terrain &amp; proxy cache</div>
          <div class="opt-val">
            <button type="button" class="md-btn small" disabled={clearingCache} onclick={clearAllCaches}>
              {clearingCache ? 'Clearing…' : 'Clear cache'}
            </button>
          </div>
        </div>
        {#if cacheStatus}
          <p class="cache-note">{cacheStatus}</p>
        {/if}
      </div>
    </div>
  </section>
</div>

<style>
  .page-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 44px;
  }
  .account {
    width: 100%;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }
  .account-body {
    max-width: 760px;
    margin: 20px auto 0 auto;
    padding: 0 24px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  /* Official section.account .account-block */
  .account-block {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.25);
    padding: 18px 22px 6px 22px;
    text-align: left;
  }
  .account-block h2 {
    margin: 0 0 8px 0;
    color: #ffd180;
    font-size: 18px;
    font-weight: 400;
  }
  .block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 6px;
  }
  .block-head h2 {
    margin: 0;
  }
  /* Official .account-option rows */
  .account-option {
    border-bottom: 1px solid #353535;
    padding: 13px 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    font-size: 13px;
  }
  .account-option:last-child {
    border-bottom: 0;
  }
  .account-option.col {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .opt-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .opt-label {
    color: #ccc;
    font-weight: 400;
  }
  .opt-val {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .opt-help {
    margin: 0;
    font-size: 11px;
    color: #777;
    line-height: 1.45;
  }
  .val-strong {
    color: #fff;
    font-weight: 500;
  }
  .val-muted {
    color: #888;
  }
  .val-accent {
    color: #4db6ac;
    font-weight: 600;
  }
  .val-amber {
    color: #ffd180;
    font-variant-numeric: tabular-nums;
  }
  .val-badge {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.35);
    display: block;
  }
  .val-pill {
    min-width: 34px;
    text-align: center;
    padding: 2px 7px;
    border-radius: 2px;
    background: #2f2f2f;
    color: #a7ffeb;
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .preset-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .preset-btn {
    padding: 3px 8px;
    border: 1px solid #444;
    border-radius: 2px;
    background: #2b2b2b;
    color: #aaa;
    font-size: 11px;
    cursor: pointer;
  }
  .preset-btn:hover {
    background: #383838;
    color: #fff;
  }
  .preset-btn.active {
    background: #3f51b5;
    border-color: #3f51b5;
    color: #fff;
  }
  input[type='range'] {
    width: 100%;
    accent-color: #3f51b5;
    cursor: pointer;
  }
  .off-select {
    background: #2b2b2b;
    color: #ddd;
    border: 1px solid #444;
    border-radius: 2px;
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .off-check {
    width: 16px;
    height: 16px;
    accent-color: #3f51b5;
    cursor: pointer;
  }
  .link-btn {
    background: none;
    border: none;
    padding: 0;
    color: #428bca;
    font-size: 12px;
    cursor: pointer;
  }
  .link-btn:hover {
    text-decoration: underline;
  }
  .inline-btns {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .srv-form {
    display: flex;
    gap: 8px;
    padding: 10px 0;
    border-bottom: 1px solid #353535;
    flex-wrap: wrap;
  }
  .srv-form.inline {
    width: 100%;
    padding: 0;
    border-bottom: none;
  }
  .srv-form input {
    flex: 1;
    min-width: 140px;
    background: #1b1b1b;
    border: 1px solid #444;
    border-radius: 2px;
    color: #ddd;
    padding: 5px 8px;
    font-size: 12px;
  }
  .srv-info {
    min-width: 0;
  }
  .srv-name {
    color: #ddd;
    font-weight: 500;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .srv-url {
    font-size: 11px;
    color: #777;
    font-family: var(--font-mono);
    margin-top: 2px;
  }
  .active-tag {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 2px;
    background: #2e5f44;
    color: #a7ffeb;
  }
  .hidden-tag {
    font-size: 9px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 2px;
    background: #333;
    color: #888;
  }
  .srv-hidden .srv-name,
  .srv-hidden .srv-url {
    opacity: 0.5;
  }
  .cache-note {
    margin: 0 0 12px 0;
    font-size: 12px;
    color: #4db6ac;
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
  .md-btn.small {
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
  .md-btn.danger {
    background: #8c2d2d;
    color: #ffdede;
  }
  .md-btn.danger:hover:not(:disabled) {
    background: #b03a3a;
  }
  .md-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  /* Custom Console Buttons editor */
  .count-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .cnt-btn {
    width: 26px;
    height: 26px;
    border: 1px solid #444;
    border-radius: 2px;
    background: #2b2b2b;
    color: #ddd;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
  }
  .cnt-btn:hover:not(:disabled) {
    background: #3b3b3b;
  }
  .cnt-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .cnt-input {
    width: 48px;
    height: 26px;
    text-align: center;
    background: #1b1b1b;
    border: 1px solid #444;
    border-radius: 2px;
    color: #eee;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .cbtn-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 0 4px;
  }
  .cbtn-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: #1b1b1b;
    border: 1px solid #303030;
    border-radius: 2px;
  }
  .cbtn-idx {
    width: 18px;
    text-align: center;
    font-size: 11px;
    color: #666;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .cbtn-label {
    width: 104px;
    flex-shrink: 0;
    background: #242424;
    border: 1px solid #3f3f3f;
    border-radius: 2px;
    color: #eee;
    padding: 4px 7px;
    font-size: 12px;
  }
  .cbtn-cmd {
    flex: 1;
    min-width: 140px;
    background: #242424;
    border: 1px solid #3f3f3f;
    border-radius: 2px;
    color: #a7ffeb;
    padding: 4px 7px;
    font-family: var(--font-mono);
    font-size: 11.5px;
  }
  .cbtn-label:focus,
  .cbtn-cmd:focus {
    outline: none;
    border-color: #3f51b5;
  }
  .cbtn-color {
    width: 82px;
    flex-shrink: 0;
    padding: 4px 6px;
    font-size: 11px;
  }
  .cbtn-ops {
    display: inline-flex;
    gap: 3px;
    flex-shrink: 0;
  }
  .mini-op {
    width: 22px;
    height: 24px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    background: #2a2a2a;
    color: #bbb;
    font-size: 11px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .mini-op:hover:not(:disabled) {
    background: #3d3d3d;
    color: #fff;
  }
  .mini-op.del:hover {
    background: #8c2d2d;
    border-color: #b03a3a;
    color: #fff;
  }
  .mini-op:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }
</style>
