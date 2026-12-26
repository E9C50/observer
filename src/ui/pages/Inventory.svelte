<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { proxify } from '../../lib/api/http';
  import { badgeToDataUrl, normalizeBadge, type CustomBadgeShape } from '../../lib/game/badgeSvg';
  import { t, type PagesKey } from '../../lib/i18n/index.svelte';
  import PageBar from './PageBar.svelte';
  import { jumpToRoom } from './helpers';

  interface DecorationPropSpec {
    type?: string;
    label?: string;
    default?: any;
    min?: number;
    max?: number;
    step?: number;
    readonly?: boolean;
    values?: any[];
  }

  interface DecorationMeta {
    _id?: string;
    type: string;
    name: string;
    rarity?: number;
    theme?: string;
    groupDescription?: string;
    preview?: Record<string, string>;
    badge?: CustomBadgeShape;
    foregroundUrl?: string;
    floorForegroundUrl?: string;
    graphics?: { url: string; color?: string; visible?: string }[];
    objectType?: string;
    tiling?: boolean;
    props?: Record<string, DecorationPropSpec>;
  }

  interface UserDecoration {
    _id: string;
    user?: string;
    createdAt?: number | string;
    activatedAt?: number;
    restricted?: boolean;
    active?: Record<string, any> | false | null;
    decoration: DecorationMeta;
  }

  interface ThemeEntry {
    _id: string;
    name: string;
  }

  type CategoryFilter = 'all' | 'active' | 'badge' | 'creep' | 'map' | 'wallGraffiti' | 'object';
  type SortMode = 'rarity-desc' | 'rarity-asc' | 'newest' | 'oldest' | 'room';

  const TYPE_LABEL_KEYS: Record<string, PagesKey> = {
    badge: 'pages.inventory.typeBadge',
    creep: 'pages.inventory.typeCreep',
    wallGraffiti: 'pages.inventory.typeGraffiti',
    wallLandscape: 'pages.inventory.typeWallLandscape',
    floorLandscape: 'pages.inventory.typeFloorLandscape',
    landscape: 'pages.inventory.typeLandscape',
    metadata: 'pages.inventory.typeSkin',
    object: 'pages.inventory.typeObject',
  };

  const RARITY_INFO: Record<number, { labelKey: PagesKey; color: string }> = {
    1: { labelKey: 'pages.inventory.rarity1', color: '#6e787c' },
    2: { labelKey: 'pages.inventory.rarity2', color: '#558761' },
    3: { labelKey: 'pages.inventory.rarity3', color: '#567cc3' },
    4: { labelKey: 'pages.inventory.rarity4', color: '#f9499d' },
    5: { labelKey: 'pages.inventory.rarity5', color: '#f0ea57' },
  };

  const ANIMATION_OPTIONS: { value: string; labelKey: PagesKey }[] = [
    { value: '', labelKey: 'pages.inventory.animNone' },
    { value: 'slow', labelKey: 'pages.inventory.animSlow' },
    { value: 'fast', labelKey: 'pages.inventory.animFast' },
    { value: 'blink', labelKey: 'pages.inventory.animBlink' },
    { value: 'neon', labelKey: 'pages.inventory.animNeon' },
    { value: 'flash', labelKey: 'pages.inventory.animFlash' },
  ];

  const CATEGORY_TABS: { id: CategoryFilter; labelKey: PagesKey }[] = [
    { id: 'all', labelKey: 'pages.inventory.catAll' },
    { id: 'active', labelKey: 'pages.inventory.catActive' },
    { id: 'badge', labelKey: 'pages.inventory.catBadges' },
    { id: 'creep', labelKey: 'pages.inventory.catCreep' },
    { id: 'map', labelKey: 'pages.inventory.catMap' },
    { id: 'wallGraffiti', labelKey: 'pages.inventory.catGraffiti' },
    { id: 'object', labelKey: 'pages.inventory.catObjects' },
  ];

  function typeLabel(type?: string): string {
    if (!type) return '';
    const key = TYPE_LABEL_KEYS[type];
    return key ? t(key) : type;
  }

  function displayOptionLabel(opt: unknown): string {
    if (opt === 'above') return t('pages.inventory.displayAbove');
    if (opt === 'below') return t('pages.inventory.displayBelow');
    return String(opt);
  }

  const ROOM_SCOPED_TYPES = new Set(['wallLandscape', 'floorLandscape', 'landscape', 'wallGraffiti', 'object']);

  let loading = $state(false);
  let unsupported = $state(false);
  let error = $state('');
  let items = $state<UserDecoration[]>([]);
  let themes = $state<ThemeEntry[]>([]);
  let userRoomsByShard = $state<Record<string, string[]>>({});

  let category = $state<CategoryFilter>('all');
  let themeFilter = $state('');
  let sortMode = $state<SortMode>('rarity-desc');
  let search = $state('');

  // Active configuration modal state
  let selectedId = $state<string | null>(null);
  let draftActive = $state<Record<string, any>>({});
  let nameFilterInput = $state('');
  let actionBusy = $state(false);
  let actionError = $state('');

  let themeMap = $derived.by(() => {
    const m: Record<string, string> = {};
    for (const th of themes) m[th._id] = th.name;
    return m;
  });

  let selectedItem = $derived(selectedId ? items.find((i) => i._id === selectedId) ?? null : null);

  let counts = $derived.by(() => {
    const c: Record<CategoryFilter, number> = {
      all: items.length,
      active: 0,
      badge: 0,
      creep: 0,
      map: 0,
      wallGraffiti: 0,
      object: 0,
    };
    for (const it of items) {
      if (it.active) c.active++;
      const dtype = it.decoration?.type;
      if (dtype === 'badge') c.badge++;
      else if (dtype === 'creep') c.creep++;
      else if (dtype === 'wallLandscape' || dtype === 'floorLandscape' || dtype === 'landscape') c.map++;
      else if (dtype === 'wallGraffiti') c.wallGraffiti++;
      else if (dtype === 'object') c.object++;
    }
    return c;
  });

  let filteredItems = $derived.by(() => {
    const q = search.trim().toLowerCase();
    const out = items.filter((it) => {
      const d = it.decoration;
      if (!d) return false;
      if (category === 'active' && !it.active) return false;
      if (category === 'badge' && d.type !== 'badge') return false;
      if (category === 'creep' && d.type !== 'creep') return false;
      if (category === 'map' && !['wallLandscape', 'floorLandscape', 'landscape'].includes(d.type)) return false;
      if (category === 'wallGraffiti' && d.type !== 'wallGraffiti') return false;
      if (category === 'object' && d.type !== 'object') return false;
      if (themeFilter && d.theme !== themeFilter) return false;
      if (q) {
        const lbl = typeLabel(d.type).toLowerCase();
        const rawType = (d.type || '').toLowerCase();
        const themeName = (d.theme ? themeMap[d.theme] || '' : '').toLowerCase();
        const activeRoom = it.active && typeof it.active === 'object' ? String(it.active.room || '').toLowerCase() : '';
        const name = String(d.name || '').toLowerCase();
        if (!name.includes(q) && !lbl.includes(q) && !rawType.includes(q) && !themeName.includes(q) && !activeRoom.includes(q)) {
          return false;
        }
      }
      return true;
    });
    out.sort((a, b) => {
      if (sortMode === 'rarity-desc') {
        const diff = (Number(b.decoration?.rarity) || 1) - (Number(a.decoration?.rarity) || 1);
        if (diff !== 0) return diff;
      } else if (sortMode === 'rarity-asc') {
        const diff = (Number(a.decoration?.rarity) || 1) - (Number(b.decoration?.rarity) || 1);
        if (diff !== 0) return diff;
      } else if (sortMode === 'newest') {
        const ta = new Date(a.createdAt || 0).getTime();
        const tb = new Date(b.createdAt || 0).getTime();
        if (tb !== ta) return tb - ta;
      } else if (sortMode === 'oldest') {
        const ta = new Date(a.createdAt || 0).getTime();
        const tb = new Date(b.createdAt || 0).getTime();
        if (ta !== tb) return ta - tb;
      } else if (sortMode === 'room') {
        const ra = a.active && typeof a.active === 'object' ? String(a.active.room || 'zzz') : 'zzz';
        const rb = b.active && typeof b.active === 'object' ? String(b.active.room || 'zzz') : 'zzz';
        if (ra !== rb) return ra.localeCompare(rb);
      }
      if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
      return String(a.decoration?.name || '').localeCompare(String(b.decoration?.name || ''));
    });
    return out;
  });

  function imgProxy(url: string | undefined | null): string {
    if (!url || typeof url !== 'string') return '';
    return /^https?:\/\//i.test(url) ? proxify(url) : url;
  }

  function cardPreviewUrl(item: UserDecoration, highRes = false): string {
    const d = item.decoration;
    if (!d) return '';
    if (d.type === 'badge' && d.badge && typeof d.badge === 'object') {
      const base = session.user?.badge ? normalizeBadge(session.user.badge) : null;
      return badgeToDataUrl(
        {
          type: { ...d.badge },
          color1: base?.color1 || '#3f51b5',
          color2: base?.color2 || '#8fa2ff',
          color3: base?.color3 || '#ffffff',
          param: 0,
          flip: false,
        },
        true,
      );
    }
    const p = d.preview;
    if (p) {
      const pick = highRes ? p['256x256'] || p['128x128'] : p['128x128'] || p['256x256'];
      if (pick) return imgProxy(pick);
    }
    if (d.foregroundUrl) return imgProxy(d.foregroundUrl);
    if (d.floorForegroundUrl) return imgProxy(d.floorForegroundUrl);
    if (Array.isArray(d.graphics) && d.graphics[0]?.url) return imgProxy(d.graphics[0].url);
    return '';
  }

  function rarityOf(r?: number) {
    const info = RARITY_INFO[Number(r) || 1] || RARITY_INFO[1];
    return { label: t(info.labelKey), color: info.color };
  }

  function prettyPropLabel(key: string, spec?: DecorationPropSpec): string {
    if (spec?.label) return spec.label;
    return key
      .replace(/([A-Z])/g, ' $1')
      .replace(/^./, (c) => c.toUpperCase())
      .trim();
  }

  function propStep(key: string, spec: DecorationPropSpec): number {
    if (typeof spec.step === 'number' && spec.step > 0) return spec.step;
    if (key === 'rotation') return 0.01;
    const min = Number(spec.min ?? 0);
    const max = Number(spec.max ?? 1);
    const span = Math.abs(max - min);
    if (span <= 2) return 0.05;
    if (span <= 10) return 0.1;
    return 1;
  }

  function isRoomScoped(type?: string): boolean {
    return Boolean(type && ROOM_SCOPED_TYPES.has(type));
  }

  function initDraftFor(item: UserDecoration) {
    const d = item.decoration;
    const next: Record<string, any> = {};
    const existing = item.active && typeof item.active === 'object' ? item.active : null;
    const props = d?.props || {};

    for (const [k, spec] of Object.entries(props)) {
      if (!spec) continue;
      if (existing && Object.prototype.hasOwnProperty.call(existing, k)) {
        next[k] = existing[k];
      } else if (spec.default !== undefined) {
        next[k] = spec.default;
      }
    }

    if (isRoomScoped(d?.type)) {
      const defaultShard =
        (existing?.shard && String(existing.shard)) ||
        session.shard ||
        session.shards[0]?.name ||
        Object.keys(userRoomsByShard)[0] ||
        'shard0';
      const shardRooms = userRoomsByShard[defaultShard] || [];
      const defaultRoom =
        (existing?.room && String(existing.room)) ||
        shardRooms[0] ||
        session.currentRoom ||
        '';
      next.shard = defaultShard;
      next.room = defaultRoom;
    }

    draftActive = next;
    nameFilterInput = '';
    actionError = '';
  }

  function openItem(item: UserDecoration) {
    selectedId = item._id;
    initDraftFor(item);
  }

  function closeModal() {
    if (actionBusy) return;
    selectedId = null;
    actionError = '';
  }

  let availableShards = $derived.by(() => {
    const set = new Set<string>();
    for (const s of session.shards) if (s.name) set.add(s.name);
    for (const s of Object.keys(userRoomsByShard)) if (s) set.add(s);
    if (session.shard) set.add(session.shard);
    if (draftActive.shard) set.add(String(draftActive.shard));
    if (set.size === 0) set.add('shard0');
    return [...set];
  });

  let roomsForDraftShard = $derived(userRoomsByShard[String(draftActive.shard || '')] || []);

  let editableProps = $derived.by(() => {
    const props = selectedItem?.decoration?.props;
    if (!props || typeof props !== 'object') return [] as [string, DecorationPropSpec][];
    return Object.entries(props).filter(([, spec]) => Boolean(spec && !spec.readonly));
  });

  let nameFilterTags = $derived.by(() => {
    const raw = typeof draftActive.nameFilter === 'string' ? draftActive.nameFilter : '';
    return raw ? raw.split(/!SEP!/).filter((s) => s.length > 0) : [];
  });

  function addNameFilterTag() {
    const val = nameFilterInput.trim();
    if (!val) return;
    const tags = [...nameFilterTags];
    if (!tags.includes(val)) {
      tags.push(val);
      draftActive = { ...draftActive, nameFilter: tags.join('!SEP!') };
    }
    nameFilterInput = '';
  }

  function removeNameFilterTag(tag: string) {
    const tags = nameFilterTags.filter((item) => item !== tag);
    draftActive = { ...draftActive, nameFilter: tags.join('!SEP!') };
  }

  function setDraftProp(key: string, val: any) {
    draftActive = { ...draftActive, [key]: val };
  }

  async function loadAll() {
    const api = session.api;
    if (!api) return;
    if (!session.isOfficial) {
      unsupported = true;
      items = [];
      return;
    }
    loading = true;
    error = '';
    unsupported = false;
    try {
      const [invRes, themesRes, roomsRes] = await Promise.all([
        api.decorationsInventory(),
        api.decorationsThemes().catch(() => ({ list: [] })),
        session.userId ? api.userRooms(session.userId).catch(() => null) : Promise.resolve(null),
      ]);
      items = Array.isArray(invRes?.list) ? invRes.list : [];
      themes = Array.isArray(themesRes?.list) ? themesRes.list : [];
      const roomMap: Record<string, string[]> = {};
      if (roomsRes?.shards && typeof roomsRes.shards === 'object') {
        for (const [sh, arr] of Object.entries(roomsRes.shards)) {
          if (Array.isArray(arr)) roomMap[sh] = arr.map(String);
        }
      } else if (Array.isArray(roomsRes?.rooms)) {
        roomMap[session.shard || 'shard0'] = roomsRes.rooms.map(String);
      }
      userRoomsByShard = roomMap;
      if (selectedId) {
        const refreshed = items.find((i) => i._id === selectedId);
        if (refreshed) initDraftFor(refreshed);
        else selectedId = null;
      }
    } catch (e: any) {
      if (e?.status === 404) {
        unsupported = true;
      } else {
        error = e?.message || String(e);
      }
    } finally {
      loading = false;
    }
  }

  async function activateSelected(openBadgeAfter = false) {
    const item = selectedItem;
    const api = session.api;
    if (!item || !api || actionBusy) return;

    const type = item.decoration?.type;
    let payload: Record<string, any> = {};
    if (type !== 'badge') {
      payload = { ...draftActive };
      if (isRoomScoped(type)) {
        const room = String(payload.room || '').trim().toUpperCase();
        const shard = String(payload.shard || '').trim();
        if (!room || !/^[WE]\d+[NS]\d+$/.test(room)) {
          actionError = t('pages.inventory.errInvalidRoom');
          return;
        }
        payload.room = room;
        if (shard) payload.shard = shard;
      }
    }

    actionBusy = true;
    actionError = '';
    try {
      await api.activateDecoration(item._id, payload);
      await loadAll();
      session.notifyDecorationsChanged();
      ui.showToast(t('pages.inventory.toastActivated', { name: item.decoration.name }));
      if (openBadgeAfter && item.decoration.type === 'badge' && item.decoration.badge) {
        selectedId = null;
        ui.openBadgeEditor(item.decoration.badge);
      }
    } catch (e: any) {
      actionError = e?.message || String(e);
    } finally {
      actionBusy = false;
    }
  }

  async function deactivateSelected() {
    const item = selectedItem;
    const api = session.api;
    if (!item || !api || actionBusy) return;
    actionBusy = true;
    actionError = '';
    try {
      await api.deactivateDecorations([item._id]);
      await loadAll();
      session.notifyDecorationsChanged();
      ui.showToast(t('pages.inventory.toastDeactivated', { name: item.decoration.name }));
    } catch (e: any) {
      actionError = e?.message || String(e);
    } finally {
      actionBusy = false;
    }
  }

  function equipBadge(item: UserDecoration) {
    if (!item.decoration?.badge) return;
    selectedId = null;
    ui.openBadgeEditor(item.decoration.badge);
  }

  onMount(() => {
    void loadAll();
  });
</script>

<div class="inv-page">
  <PageBar
    title={t('pages.inventory.title')}
    subtitle={t('pages.inventory.subtitle')}
    maxWidth="1160px"
  >
    {#snippet actions()}
      {#if session.isOfficial && session.user?.resources}
        <div class="res-pills">
          <span class="res-pill cpu" title={t('pages.inventory.cpuUnlocks')}>
            <img src="/icons/resource-cpu-unlock.svg" alt="" />
            {session.user.resources.cpuUnlock || 0}
          </span>
          <span class="res-pill pix" title={t('pages.inventory.pixels')}>
            <img src="/icons/resource-pixel.svg" alt="" />
            {session.user.resources.pixel || 0}
          </span>
          <span class="res-pill key" title={t('pages.inventory.accessKeys')}>
            <img src="/icons/resource-access-key.svg" alt="" />
            {session.user.resources.accessKey || 0}
          </span>
        </div>
      {/if}
      <button type="button" class="hdr-btn" onclick={() => ui.openBadgeEditor()}>{t('pages.inventory.customizeBadge')}</button>
      <button type="button" class="hdr-btn primary" disabled={loading} onclick={() => loadAll()}>
        {loading ? t('pages.loading') : t('pages.refresh')}
      </button>
    {/snippet}
  </PageBar>

  <div class="inv-body">
    {#if unsupported}
      <div class="empty-box">
        <div class="empty-ico">✦</div>
        <h3>{t('pages.inventory.unsupportedTitle')}</h3>
        <p>{t('pages.inventory.unsupportedBody')}</p>
        <p class="sub">{t('pages.inventory.unsupportedSub')}</p>
        <button type="button" class="hdr-btn primary" onclick={() => ui.openBadgeEditor()}>{t('pages.inventory.openBadgeEditor')}</button>
      </div>
    {:else if error}
      <div class="err-banner">
        <span>{t('pages.inventory.loadFailed', { error })}</span>
        <button type="button" class="hdr-btn" onclick={() => loadAll()}>{t('pages.retry')}</button>
      </div>
    {:else}
      <!-- Filter bar -->
      <div class="toolbar">
        <div class="cat-tabs">
          {#each CATEGORY_TABS as tab (tab.id)}
            <button
              type="button"
              class="cat-tab"
              class:active={category === tab.id}
              onclick={() => (category = tab.id)}
            >
              <span>{t(tab.labelKey)}</span>
              <span class="cnt">{counts[tab.id]}</span>
            </button>
          {/each}
        </div>

        <div class="filters-right">
          {#if themes.length > 0}
            <select class="flt-sel" bind:value={themeFilter} aria-label={t('pages.inventory.filterThemeAria')}>
              <option value="">{t('pages.inventory.allThemes')}</option>
              {#each themes as th (th._id)}
                <option value={th._id}>{th.name}</option>
              {/each}
            </select>
          {/if}
          <select class="flt-sel" bind:value={sortMode} aria-label={t('pages.inventory.sortAria')}>
            <option value="rarity-desc">{t('pages.inventory.sortRarityDesc')}</option>
            <option value="rarity-asc">{t('pages.inventory.sortRarityAsc')}</option>
            <option value="newest">{t('pages.inventory.sortNewest')}</option>
            <option value="oldest">{t('pages.inventory.sortOldest')}</option>
            <option value="room">{t('pages.inventory.sortRoom')}</option>
          </select>
          <input
            type="text"
            class="flt-search"
            placeholder={t('pages.inventory.searchPlaceholder')}
            bind:value={search}
          />
        </div>
      </div>

      {#if loading && items.length === 0}
        <div class="empty-box">
          <div class="spinner"></div>
          <p>{t('pages.inventory.loadingList')}</p>
        </div>
      {:else if filteredItems.length === 0}
        <div class="empty-box">
          <div class="empty-ico">◈</div>
          <h3>{items.length === 0 ? t('pages.inventory.emptyTitle') : t('pages.inventory.noMatchTitle')}</h3>
          <p>
            {items.length === 0 ? t('pages.inventory.emptyDesc') : t('pages.inventory.noMatchDesc')}
          </p>
        </div>
      {:else}
        <div class="deco-grid">
          {#each filteredItems as item (item._id)}
            {@const d = item.decoration}
            {@const rar = rarityOf(d?.rarity)}
            {@const preview = cardPreviewUrl(item, false)}
            {@const act = item.active && typeof item.active === 'object' ? item.active : null}
            <div
              class="deco-card"
              class:is-active={Boolean(item.active)}
              style="--rarity:{rar.color}"
              role="button"
              tabindex="0"
              onclick={() => openItem(item)}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openItem(item);
                }
              }}
            >
              <div class="card-preview">
                {#if preview}
                  <img src={preview} alt={d?.name || ''} class:round={d?.type === 'badge'} loading="lazy" />
                {:else}
                  <span class="no-img">{typeLabel(d?.type) || '?'}</span>
                {/if}
                <span class="type-pill">{typeLabel(d?.type)}</span>
                {#if item.active}
                  <span class="active-dot" title={t('pages.inventory.active')}></span>
                {/if}
              </div>
              <div class="card-foot">
                <span class="rarity-bar" title={rar.label}></span>
                <div class="card-meta">
                  <div class="card-name" title={d?.name}>{d?.name || t('pages.inventory.decoration')}</div>
                  <div class="card-sub">
                    {#if item.active && !['creep', 'badge'].includes(d?.type)}
                      <span class="st-lbl">{t('pages.inventory.activeIn')}</span>
                      {#if act?.room}
                        <button
                          type="button"
                          class="room-lnk"
                          onclick={(e) => {
                            e.stopPropagation();
                            jumpToRoom(String(act.room), act.shard ? String(act.shard) : null);
                          }}
                        >
                          {act.shard ? `${act.shard}/` : ''}{act.room}
                        </button>
                      {/if}
                    {:else if item.active}
                      <span class="st-global">{t('pages.inventory.globalActive')}</span>
                    {:else}
                      <span class="st-off">{t('pages.inventory.notActive')}</span>
                    {/if}
                  </div>
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</div>

<!-- Configuration & Activation Modal -->
{#if selectedItem}
  {@const d = selectedItem.decoration}
  {@const rar = rarityOf(d?.rarity)}
  {@const bigPreview = cardPreviewUrl(selectedItem, true)}
  {@const activeObj = selectedItem.active && typeof selectedItem.active === 'object' ? selectedItem.active : null}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="dlg-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label={d?.name || t('pages.inventory.decoration')}
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) closeModal();
    }}
    onkeydown={(e) => {
      if (e.key === 'Escape') closeModal();
    }}
  >
    <div class="dlg-panel" style="--rarity:{rar.color}">
      <header class="dlg-head">
        <div class="dlg-title-wrap">
          <span class="dlg-rarity-dot" title={rar.label}></span>
          <div>
            <h3>{d?.name || t('pages.inventory.decoration')}</h3>
            <div class="dlg-sub">
              <span>{typeLabel(d?.type)}</span>
              <span>·</span>
              <span style="color:{rar.color}">{rar.label}</span>
              {#if d?.theme && themeMap[d.theme]}
                <span>·</span>
                <span>{themeMap[d.theme]}</span>
              {/if}
            </div>
          </div>
        </div>
        <button type="button" class="dlg-close" onclick={closeModal} aria-label={t('pages.close')}>×</button>
      </header>

      <div class="dlg-body">
        <div class="dlg-left">
          <div class="dlg-preview-box">
            {#if bigPreview}
              <img src={bigPreview} alt={d?.name || ''} class:round={d?.type === 'badge'} />
            {:else}
              <span class="no-img">{typeLabel(d?.type)}</span>
            {/if}
          </div>
          {#if d?.groupDescription}
            <p class="dlg-desc">{d.groupDescription}</p>
          {/if}
          <div class="dlg-status-box">
            {#if selectedItem.active}
              <span class="st-badge on">{t('pages.inventory.active')}</span>
              {#if activeObj?.room}
                <button
                  type="button"
                  class="room-lnk"
                  onclick={() => {
                    closeModal();
                    jumpToRoom(String(activeObj.room), activeObj.shard ? String(activeObj.shard) : null);
                  }}
                >
                  {t('pages.inventory.openRoom', { room: `${activeObj.shard ? `${activeObj.shard}/` : ''}${activeObj.room}` })}
                </button>
              {:else}
                <span class="st-global">{t('pages.inventory.globalApplies')}</span>
              {/if}
            {:else}
              <span class="st-badge off">{t('pages.inventory.inactive')}</span>
              <span class="st-off">{t('pages.inventory.configureBelow')}</span>
            {/if}
          </div>
        </div>

        <div class="dlg-right">
          {#if d?.type === 'badge'}
            <div class="info-note">
              <p>{t('pages.inventory.badgeNote')}</p>
              {#if selectedItem.active && d.badge}
                <button type="button" class="dlg-btn primary" onclick={() => equipBadge(selectedItem)}>
                  {t('pages.inventory.customizeAndEquip')}
                </button>
              {/if}
            </div>
          {:else}
            <!-- Target Shard & Room for room-scoped skins -->
            {#if isRoomScoped(d?.type)}
              <div class="form-section">
                <div class="sec-title">{t('pages.inventory.targetRoom')}</div>
                <div class="room-row">
                  <label class="fld">
                    <span>{t('pages.inventory.shard')}</span>
                    <select
                      value={String(draftActive.shard || '')}
                      onchange={(e) => {
                        const sh = (e.currentTarget as HTMLSelectElement).value;
                        const firstRoom = userRoomsByShard[sh]?.[0] || draftActive.room || '';
                        draftActive = { ...draftActive, shard: sh, room: firstRoom };
                      }}
                    >
                      {#each availableShards as sh (sh)}
                        <option value={sh}>{sh}</option>
                      {/each}
                    </select>
                  </label>
                  <label class="fld grow">
                    <span>{t('pages.inventory.roomName')}</span>
                    <input
                      type="text"
                      value={String(draftActive.room || '')}
                      placeholder={t('pages.inventory.roomExample')}
                      oninput={(e) => setDraftProp('room', (e.currentTarget as HTMLInputElement).value.toUpperCase())}
                    />
                  </label>
                </div>
                {#if roomsForDraftShard.length > 0}
                  <div class="my-rooms-chips">
                    <span class="chips-lbl">{t('pages.inventory.myRooms')}</span>
                    {#each roomsForDraftShard as rm (rm)}
                      <button
                        type="button"
                        class="rm-chip"
                        class:selected={String(draftActive.room || '').toUpperCase() === rm.toUpperCase()}
                        onclick={() => setDraftProp('room', rm)}
                      >
                        {rm}
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}

            <!-- Dynamic editable decoration.props -->
            {#if editableProps.length > 0}
              <div class="form-section">
                <div class="sec-title">{t('pages.inventory.appearanceSettings')}</div>
                <div class="props-list">
                  {#each editableProps as [key, spec] (key)}
                    {#if key === 'nameFilter'}
                      <div class="prop-block">
                        <div class="prop-lbl">
                          <span>{prettyPropLabel(key, spec)}</span>
                          <span class="prop-hint">{t('pages.inventory.nameFilterHint')}</span>
                        </div>
                        <div class="tag-editor">
                          {#each nameFilterTags as tag (tag)}
                            <span class="tag-chip">
                              {tag}
                              <button type="button" onclick={() => removeNameFilterTag(tag)}>×</button>
                            </span>
                          {/each}
                          <div class="tag-add-row">
                            <input
                              type="text"
                              placeholder={t('pages.inventory.nameFilterPlaceholder')}
                              bind:value={nameFilterInput}
                              onkeydown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  addNameFilterTag();
                                }
                              }}
                            />
                            <button type="button" class="mini-btn" onclick={addNameFilterTag}>{t('pages.inventory.add')}</button>
                          </div>
                        </div>
                      </div>
                    {:else if spec.type === 'color'}
                      {@const curHex = typeof draftActive[key] === 'string' && /^#[0-9a-f]{6}$/i.test(draftActive[key]) ? draftActive[key] : '#ffffff'}
                      <div class="prop-row">
                        <span class="prop-lbl">{prettyPropLabel(key, spec)}</span>
                        <div class="color-ctrl">
                          <label class="swatch" style="background:{curHex}">
                            <input
                              type="color"
                              value={curHex}
                              oninput={(e) => setDraftProp(key, (e.currentTarget as HTMLInputElement).value)}
                            />
                          </label>
                          <input
                            type="text"
                            class="hex-in"
                            value={curHex}
                            maxlength="7"
                            onchange={(e) => {
                              const v = (e.currentTarget as HTMLInputElement).value.trim();
                              if (/^#[0-9a-f]{6}$/i.test(v)) setDraftProp(key, v.toLowerCase());
                            }}
                          />
                        </div>
                      </div>
                    {:else if spec.type === 'boolean'}
                      <label class="prop-row check-row">
                        <span class="prop-lbl">{prettyPropLabel(key, spec)}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(draftActive[key])}
                          onchange={(e) => setDraftProp(key, (e.currentTarget as HTMLInputElement).checked)}
                        />
                      </label>
                    {:else if spec.label === 'Animation' || key === 'animation'}
                      <div class="prop-row">
                        <span class="prop-lbl">{prettyPropLabel(key, spec)}</span>
                        <select
                          class="prop-sel"
                          value={String(draftActive[key] ?? '')}
                          onchange={(e) => setDraftProp(key, (e.currentTarget as HTMLSelectElement).value)}
                        >
                          {#each ANIMATION_OPTIONS as opt (opt.value)}
                            <option value={opt.value}>{t(opt.labelKey)}</option>
                          {/each}
                        </select>
                      </div>
                    {:else if spec.type === 'display' || Array.isArray(spec.values)}
                      {@const opts = Array.isArray(spec.values) && spec.values.length > 0 ? spec.values : ['above', 'below']}
                      <div class="prop-row">
                        <span class="prop-lbl">{prettyPropLabel(key, spec)}</span>
                        <div class="seg-ctrl">
                          {#each opts as opt}
                            <button
                              type="button"
                              class="seg-btn"
                              class:active={draftActive[key] === opt}
                              onclick={() => setDraftProp(key, opt)}
                            >
                              {displayOptionLabel(opt)}
                            </button>
                          {/each}
                        </div>
                      </div>
                    {:else if spec.type === 'range'}
                      {@const min = Number(spec.min ?? 0)}
                      {@const max = Number(spec.max ?? 1)}
                      {@const step = propStep(key, spec)}
                      {@const numVal = Number(draftActive[key] ?? spec.default ?? min)}
                      <div class="prop-row range-row">
                        <span class="prop-lbl">{prettyPropLabel(key, spec)}</span>
                        <div class="range-ctrl">
                          <input
                            type="range"
                            {min}
                            {max}
                            {step}
                            value={numVal}
                            oninput={(e) => setDraftProp(key, Number((e.currentTarget as HTMLInputElement).value))}
                          />
                          <span class="range-val">
                            {key === 'rotation'
                              ? `${Math.round((numVal * 180) / Math.PI)}°`
                              : Number.isInteger(step)
                                ? Math.round(numVal)
                                : numVal.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    {:else if spec.type === 'string'}
                      <div class="prop-row">
                        <span class="prop-lbl">{prettyPropLabel(key, spec)}</span>
                        <input
                          type="text"
                          class="prop-text"
                          value={String(draftActive[key] ?? '')}
                          oninput={(e) => setDraftProp(key, (e.currentTarget as HTMLInputElement).value)}
                        />
                      </div>
                    {/if}
                  {/each}
                </div>
              </div>
            {/if}
          {/if}

          {#if actionError}
            <div class="dlg-err">{actionError}</div>
          {/if}
        </div>
      </div>

      <footer class="dlg-foot">
        {#if selectedItem.active}
          <button type="button" class="dlg-btn danger" disabled={actionBusy} onclick={deactivateSelected}>
            {actionBusy ? t('pages.inventory.working') : t('pages.inventory.deactivate')}
          </button>
        {/if}
        <div class="dlg-foot-right">
          <button type="button" class="dlg-btn ghost" disabled={actionBusy} onclick={closeModal}>{t('pages.close')}</button>
          {#if d?.type === 'badge'}
            {#if !selectedItem.active}
              <button type="button" class="dlg-btn primary" disabled={actionBusy} onclick={() => activateSelected(true)}>
                {actionBusy ? t('pages.inventory.activating') : t('pages.inventory.activateCustomize')}
              </button>
            {:else if d.badge}
              <button type="button" class="dlg-btn primary" onclick={() => equipBadge(selectedItem)}>
                {t('pages.inventory.openInBadgeEditor')}
              </button>
            {/if}
          {:else}
            <button type="button" class="dlg-btn primary" disabled={actionBusy} onclick={() => activateSelected(false)}>
              {actionBusy ? t('pages.saving') : selectedItem.active ? t('pages.inventory.updateSettings') : t('pages.inventory.activate')}
            </button>
          {/if}
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .inv-page {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    background: #1b1b1b;
    color: #ccc;
    padding-bottom: 40px;
  }
  .inv-body {
    width: 100%;
    max-width: 1160px;
    margin: 20px auto 0;
    padding: 0 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .res-pills {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 4px 10px;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.25);
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .res-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .res-pill img {
    height: 15px;
    width: auto;
  }
  .res-pill.cpu { color: #47b165; }
  .res-pill.pix { color: #ff7378; }
  .res-pill.key { color: #ccbc30; }

  .hdr-btn {
    padding: 7px 14px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.16);
    background: #2b2e38;
    color: #dce0f2;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .hdr-btn:hover:not(:disabled) {
    background: #353948;
    color: #fff;
  }
  .hdr-btn.primary {
    background: #3f51b5;
    border-color: #4f63d2;
    color: #fff;
  }
  .hdr-btn.primary:hover:not(:disabled) {
    background: #4e62cf;
  }
  .hdr-btn:disabled {
    opacity: 0.55;
    cursor: wait;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    background: #23252c;
    border: 1px solid rgba(236, 239, 255, 0.08);
    border-radius: 5px;
    padding: 8px 10px;
  }
  .cat-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .cat-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 4px;
    border: 1px solid transparent;
    background: transparent;
    color: #9ba3be;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .cat-tab:hover {
    background: rgba(255, 255, 255, 0.05);
    color: #e2e6f5;
  }
  .cat-tab.active {
    background: rgba(89, 115, 255, 0.2);
    border-color: rgba(89, 115, 255, 0.5);
    color: #fff;
  }
  .cat-tab .cnt {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 8px;
    background: rgba(0, 0, 0, 0.35);
    color: #b7bed8;
  }

  .filters-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .flt-sel,
  .flt-search {
    height: 30px;
    background: #16181e;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 4px;
    color: #dce0f2;
    font-size: 12px;
    padding: 0 8px;
    outline: none;
  }
  .flt-search {
    width: 170px;
  }
  .flt-sel:focus,
  .flt-search:focus {
    border-color: #5973ff;
  }

  .deco-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 14px;
  }
  .deco-card {
    background: #22242c;
    border: 1px solid rgba(236, 239, 255, 0.08);
    border-radius: 6px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    cursor: pointer;
    transition: transform 0.14s, border-color 0.14s, box-shadow 0.14s;
  }
  .deco-card:hover {
    transform: translateY(-2px);
    border-color: var(--rarity, #5973ff);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  }
  .deco-card.is-active {
    border-color: rgba(85, 198, 122, 0.42);
  }
  .card-preview {
    position: relative;
    aspect-ratio: 1 / 0.88;
    background: radial-gradient(circle at 50% 45%, #262936 0%, #15171d 100%);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
    overflow: hidden;
  }
  .card-preview img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    display: block;
    filter: drop-shadow(0 3px 10px rgba(0, 0, 0, 0.55));
  }
  .card-preview img.round {
    border-radius: 50%;
    width: 96px;
    height: 96px;
  }
  .no-img {
    font-size: 12px;
    color: #6d7388;
    text-transform: uppercase;
    letter-spacing: 0.6px;
  }
  .type-pill {
    position: absolute;
    top: 8px;
    left: 8px;
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 3px;
    background: rgba(15, 17, 22, 0.78);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: #b7bed8;
  }
  .active-dot {
    position: absolute;
    top: 9px;
    right: 9px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #4cd97b;
    box-shadow: 0 0 8px rgba(76, 217, 123, 0.8);
  }
  .card-foot {
    display: flex;
    align-items: stretch;
    gap: 10px;
    padding: 10px 12px;
    background: #1b1d24;
    border-top: 1px solid rgba(255, 255, 255, 0.05);
  }
  .rarity-bar {
    width: 3px;
    border-radius: 2px;
    background: var(--rarity, #6e787c);
    flex-shrink: 0;
  }
  .card-meta {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .card-name {
    font-size: 13px;
    font-weight: 500;
    color: #e6e9f6;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-sub {
    font-size: 11px;
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .st-lbl,
  .st-off {
    color: #7d859f;
  }
  .st-global {
    color: #57d684;
    font-weight: 500;
  }
  .room-lnk {
    border: none;
    background: none;
    padding: 0;
    color: #7896ff;
    font-size: 11px;
    cursor: pointer;
    font-family: var(--font-mono, monospace);
  }
  .room-lnk:hover {
    color: #a9bdff;
    text-decoration: underline;
  }

  .empty-box {
    margin: 24px auto;
    max-width: 520px;
    text-align: center;
    padding: 36px 28px;
    background: #22242c;
    border: 1px solid rgba(236, 239, 255, 0.08);
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }
  .empty-ico {
    font-size: 32px;
    color: #5973ff;
    line-height: 1;
  }
  .empty-box h3 {
    margin: 0;
    color: #e6e9f6;
    font-weight: 500;
    font-size: 16px;
  }
  .empty-box p {
    margin: 0;
    color: #9ba3be;
    font-size: 13px;
    line-height: 1.5;
  }
  .empty-box .sub {
    font-size: 12px;
    color: #7d859f;
  }
  .err-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-radius: 5px;
    background: rgba(220, 60, 60, 0.15);
    border: 1px solid rgba(220, 60, 60, 0.4);
    color: #ffa4a4;
    font-size: 13px;
  }
  .spinner {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: 2px solid rgba(89, 115, 255, 0.25);
    border-top-color: #5973ff;
    animation: inv-spin 0.8s linear infinite;
  }
  @keyframes inv-spin {
    to { transform: rotate(360deg); }
  }

  /* Modal */
  .dlg-backdrop {
    position: fixed;
    inset: 0;
    z-index: 220;
    background: rgba(0, 0, 0, 0.66);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px 16px;
  }
  .dlg-panel {
    width: 780px;
    max-width: 100%;
    max-height: calc(100vh - 48px);
    background: #20222b;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-top: 3px solid var(--rarity, #5973ff);
    border-radius: 6px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.65);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .dlg-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    background: #1a1c24;
    border-bottom: 1px solid rgba(236, 239, 255, 0.08);
  }
  .dlg-title-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .dlg-rarity-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--rarity, #5973ff);
    box-shadow: 0 0 8px var(--rarity, #5973ff);
    flex-shrink: 0;
  }
  .dlg-head h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 500;
    color: #fff;
  }
  .dlg-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: #8f96b0;
    margin-top: 2px;
  }
  .dlg-close {
    border: none;
    background: transparent;
    color: #9ba3be;
    font-size: 22px;
    line-height: 1;
    cursor: pointer;
    padding: 0 4px;
  }
  .dlg-close:hover { color: #fff; }

  .dlg-body {
    display: grid;
    grid-template-columns: 230px minmax(0, 1fr);
    gap: 18px;
    padding: 16px;
    overflow-y: auto;
  }
  @media (max-width: 660px) {
    .dlg-body {
      grid-template-columns: 1fr;
    }
  }
  .dlg-left {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .dlg-preview-box {
    aspect-ratio: 1;
    border-radius: 6px;
    background: radial-gradient(circle at 50% 45%, #272b38 0%, #14161c 100%);
    border: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .dlg-preview-box img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    filter: drop-shadow(0 4px 12px rgba(0, 0, 0, 0.6));
  }
  .dlg-preview-box img.round {
    width: 148px;
    height: 148px;
    border-radius: 50%;
  }
  .dlg-desc {
    margin: 0;
    font-size: 12px;
    line-height: 1.5;
    color: #9ba3be;
  }
  .dlg-status-box {
    padding: 8px 10px;
    border-radius: 4px;
    background: #171920;
    border: 1px solid rgba(255, 255, 255, 0.06);
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 11px;
  }
  .st-badge {
    display: inline-block;
    width: fit-content;
    padding: 2px 7px;
    border-radius: 10px;
    font-size: 10px;
    font-weight: 600;
    text-transform: uppercase;
  }
  .st-badge.on {
    background: rgba(76, 217, 123, 0.18);
    color: #57d684;
  }
  .st-badge.off {
    background: rgba(255, 255, 255, 0.08);
    color: #9ba3be;
  }

  .dlg-right {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }
  .info-note {
    padding: 14px;
    border-radius: 5px;
    background: #171920;
    border: 1px solid rgba(255, 255, 255, 0.06);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .info-note p {
    margin: 0;
    font-size: 13px;
    line-height: 1.55;
    color: #b7bed8;
  }
  .form-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-radius: 5px;
    background: #171920;
    border: 1px solid rgba(255, 255, 255, 0.06);
  }
  .sec-title {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #8f96b0;
  }
  .room-row {
    display: flex;
    gap: 8px;
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    color: #9ba3be;
  }
  .fld.grow { flex: 1; }
  .fld select,
  .fld input {
    height: 30px;
    background: #111318;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    color: #e6e9f6;
    padding: 0 8px;
    font-size: 12px;
    outline: none;
  }
  .fld select:focus,
  .fld input:focus {
    border-color: #5973ff;
  }
  .my-rooms-chips {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .chips-lbl {
    font-size: 11px;
    color: #7d859f;
  }
  .rm-chip {
    padding: 2px 7px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.12);
    background: #232632;
    color: #cfd4e6;
    font-size: 11px;
    font-family: var(--font-mono, monospace);
    cursor: pointer;
  }
  .rm-chip:hover {
    border-color: #5973ff;
    color: #fff;
  }
  .rm-chip.selected {
    background: #3f51b5;
    border-color: #5973ff;
    color: #fff;
  }

  .props-list {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .prop-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .prop-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .prop-lbl {
    font-size: 12px;
    color: #cfd4e6;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .prop-hint {
    font-size: 10px;
    color: #7d859f;
  }
  .check-row {
    cursor: pointer;
  }
  .check-row input {
    accent-color: #5973ff;
    width: 15px;
    height: 15px;
    cursor: pointer;
  }
  .color-ctrl {
    display: flex;
    align-items: center;
    height: 28px;
    background: #111318;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    overflow: hidden;
  }
  .swatch {
    width: 28px;
    height: 100%;
    position: relative;
    cursor: pointer;
    border-right: 1px solid rgba(255, 255, 255, 0.12);
  }
  .swatch input[type='color'] {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
    width: 100%;
    height: 100%;
  }
  .hex-in {
    width: 72px;
    height: 100%;
    border: none;
    background: transparent;
    color: #dce0f2;
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    padding: 0 6px;
    outline: none;
  }
  .range-ctrl {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 58%;
    min-width: 150px;
  }
  .range-ctrl input[type='range'] {
    flex: 1;
    accent-color: #5973ff;
    cursor: pointer;
  }
  .range-val {
    width: 44px;
    text-align: right;
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    color: #b7bed8;
  }
  .prop-sel,
  .prop-text {
    height: 28px;
    min-width: 140px;
    background: #111318;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    color: #e6e9f6;
    font-size: 12px;
    padding: 0 8px;
    outline: none;
  }
  .seg-ctrl {
    display: inline-flex;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    overflow: hidden;
  }
  .seg-btn {
    border: none;
    background: #111318;
    color: #9ba3be;
    padding: 4px 10px;
    font-size: 11px;
    cursor: pointer;
    text-transform: capitalize;
  }
  .seg-btn.active {
    background: #3f51b5;
    color: #fff;
  }
  .tag-editor {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .tag-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 10px;
    background: rgba(89, 115, 255, 0.22);
    border: 1px solid rgba(89, 115, 255, 0.45);
    color: #dce4ff;
    font-size: 11px;
  }
  .tag-chip button {
    border: none;
    background: none;
    color: #b7c4ff;
    cursor: pointer;
    padding: 0;
    font-size: 13px;
    line-height: 1;
  }
  .tag-add-row {
    display: flex;
    gap: 6px;
    flex: 1;
    min-width: 180px;
  }
  .tag-add-row input {
    flex: 1;
    height: 28px;
    background: #111318;
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    color: #e6e9f6;
    font-size: 12px;
    padding: 0 8px;
    outline: none;
  }
  .mini-btn {
    padding: 0 10px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.16);
    background: #2b2e38;
    color: #dce0f2;
    font-size: 11px;
    cursor: pointer;
  }
  .mini-btn:hover { background: #353948; }

  .dlg-err {
    padding: 8px 10px;
    border-radius: 3px;
    background: rgba(220, 60, 60, 0.16);
    border: 1px solid rgba(220, 60, 60, 0.38);
    color: #ff9a9a;
    font-size: 12px;
  }
  .dlg-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 16px;
    background: #191b22;
    border-top: 1px solid rgba(236, 239, 255, 0.08);
  }
  .dlg-foot-right {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
  .dlg-btn {
    min-width: 88px;
    padding: 7px 14px;
    border-radius: 3px;
    border: none;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .dlg-btn:disabled {
    opacity: 0.55;
    cursor: wait;
  }
  .dlg-btn.ghost {
    background: transparent;
    color: #b7bed8;
    border: 1px solid rgba(236, 239, 255, 0.16);
  }
  .dlg-btn.ghost:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }
  .dlg-btn.primary {
    background: #3f51b5;
    color: #fff;
  }
  .dlg-btn.primary:hover:not(:disabled) {
    background: #4e62cf;
  }
  .dlg-btn.danger {
    background: rgba(220, 60, 60, 0.22);
    border: 1px solid rgba(220, 60, 60, 0.48);
    color: #ff9e9e;
  }
  .dlg-btn.danger:hover:not(:disabled) {
    background: rgba(220, 60, 60, 0.36);
    color: #fff;
  }
  :global(html.is-mobile) .inv-body {
    padding: 0 8px;
    margin-top: 8px;
    gap: 8px;
  }
  :global(html.is-mobile) .res-pills {
    gap: 8px;
    padding: 3px 8px;
    font-size: 11.5px;
  }
  :global(html.is-mobile) .res-pill img {
    height: 13px;
  }
  :global(html.is-mobile) .hdr-btn {
    padding: 5px 10px;
    font-size: 11px;
  }
  :global(html.is-mobile) .toolbar {
    padding: 6px 8px;
    gap: 6px;
  }
  :global(html.is-mobile) .cat-tab {
    padding: 4px 8px;
    font-size: 11px;
    gap: 4px;
  }
  :global(html.is-mobile) .filters-right {
    width: 100%;
    gap: 6px;
  }
  :global(html.is-mobile) .flt-sel,
  :global(html.is-mobile) .flt-search {
    height: 28px;
    font-size: 11.5px;
  }
  :global(html.is-mobile) .flt-search {
    width: 100%;
    flex: 1 1 110px;
  }
  :global(html.is-mobile) .deco-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  :global(html.is-mobile) .card-preview {
    padding: 8px;
  }
  :global(html.is-mobile) .card-preview img.round {
    width: 58px;
    height: 58px;
  }
  :global(html.is-mobile) .type-pill {
    top: 4px;
    left: 4px;
    font-size: 8.5px;
    padding: 1px 4px;
  }
  :global(html.is-mobile) .active-dot {
    top: 5px;
    right: 5px;
    width: 6px;
    height: 6px;
  }
  :global(html.is-mobile) .card-foot {
    padding: 6px 6px;
    gap: 6px;
  }
  :global(html.is-mobile) .card-name {
    font-size: 11px;
  }
  :global(html.is-mobile) .card-sub {
    font-size: 9.5px;
  }
</style>
