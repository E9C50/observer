<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { fmtNum } from '../../lib/game/format';
  import { t } from '../../lib/i18n/index.svelte';
  import { badgeUrl } from './helpers';

  interface Season {
    _id: string;
    name: string;
    date?: string;
  }

  interface LeaderboardRow {
    _id?: string;
    season?: string;
    user: string;
    score: number;
    rank?: number;
  }

  interface UserSummary {
    _id: string;
    username: string;
    badge?: any;
    gcl?: number;
    power?: number;
  }

  // Official Screeps lobby-world & lobby-power use 10 entries per page
  const PAGE_SIZE = 10;

  let mode = $state<'world' | 'power'>('world');
  let seasons = $state<Season[]>([]);
  let seasonId = $state<string>('');
  let seasonMenuOpen = $state(false);
  let seasonsLoading = $state(false);

  let page = $state(0);
  let rows = $state<LeaderboardRow[]>([]);
  let users = $state<Record<string, UserSummary>>({});
  let totalCount = $state(0);
  let listLoading = $state(false);
  let listError = $state('');

  let searchInput = $state('');
  let finding = $state(false);
  let searchFailShake = $state(false);
  let findState = $state<null | { kind: 'notFound' | 'notRanked'; query: string } | { kind: 'raw'; msg: string } | { kind: 'failed' }>(null);
  let mySeasonRank = $state<{ rank: number; score: number } | null>(null);
  let highlightRank = $state<number | null>(null);
  let failedBadges = $state<Record<string, boolean>>({});

  let findMsg = $derived.by(() => {
    if (!findState) return '';
    if (findState.kind === 'notFound') return t('pages.leaderboard.errNotFound', { query: findState.query });
    if (findState.kind === 'notRanked') return t('pages.leaderboard.errNotRanked', { query: findState.query });
    if (findState.kind === 'raw') return findState.msg;
    return t('pages.leaderboard.errSearchFailed');
  });

  let listSeq = 0;
  let myRankSeq = 0;

  let activeSeason = $derived(seasons.find((s) => s._id === seasonId) ?? null);
  let totalPages = $derived(Math.max(1, Math.ceil(totalCount / PAGE_SIZE)));
  let pageNumbers = $derived.by(() => {
    const start = Math.max(0, page - 2);
    const end = Math.min(totalPages - 1, page + 2);
    const arr: number[] = [];
    for (let i = start; i <= end; i++) arr.push(i);
    return arr;
  });

  async function loadSeasons() {
    if (!session.api) return;
    seasonsLoading = true;
    try {
      const res = await session.api.leaderboardSeasons();
      const list: Season[] = Array.isArray(res?.seasons) ? res.seasons : [];
      seasons = list;
      if (list.length > 0 && !seasonId) {
        seasonId = list[0]._id;
      }
    } catch {
      seasons = [];
    } finally {
      seasonsLoading = false;
    }
  }

  async function loadList() {
    if (!session.api) return;
    const seq = ++listSeq;
    listLoading = true;
    listError = '';
    try {
      const res = await session.api.leaderboardList(mode, seasonId || undefined, page * PAGE_SIZE, PAGE_SIZE);
      if (seq !== listSeq) return;
      rows = Array.isArray(res?.list) ? res.list : [];
      users = res?.users && typeof res.users === 'object' ? res.users : {};
      totalCount = Number(res?.count) || rows.length;
    } catch (e: any) {
      if (seq !== listSeq) return;
      rows = [];
      users = {};
      totalCount = 0;
      listError = e?.message || t('pages.leaderboard.errLoad');
    } finally {
      if (seq === listSeq) listLoading = false;
    }
  }

  async function loadMySeasonRank() {
    const uname = session.user?.username;
    if (!uname || !session.api) {
      mySeasonRank = null;
      return;
    }
    const seq = ++myRankSeq;
    try {
      const res = await session.api.leaderboardFind(uname, mode, seasonId || undefined);
      if (seq !== myRankSeq) return;
      let entry: any = null;
      if (res && typeof res.rank === 'number') entry = res;
      else if (Array.isArray(res?.list) && res.list.length > 0) entry = res.list[res.list.length - 1];
      if (entry && typeof entry.rank === 'number') {
        mySeasonRank = { rank: entry.rank, score: Number(entry.score) || 0 };
      } else {
        mySeasonRank = null;
      }
    } catch {
      if (seq === myRankSeq) mySeasonRank = null;
    }
  }

  function triggerShake() {
    searchFailShake = false;
    requestAnimationFrame(() => {
      searchFailShake = true;
      setTimeout(() => (searchFailShake = false), 450);
    });
  }

  async function findPlayer(username: string) {
    const q = username.trim();
    if (!q || !session.api) return;
    finding = true;
    findState = null;
    try {
      const res = await session.api.leaderboardFind(q, mode, seasonId || undefined);
      let entry: any = null;
      if (res && typeof res.rank === 'number') {
        entry = res;
      } else if (Array.isArray(res?.list) && res.list.length > 0) {
        entry = res.list[res.list.length - 1];
      }
      if (!entry || typeof entry.rank !== 'number') {
        findState = { kind: 'notFound', query: q };
        highlightRank = null;
        triggerShake();
        return;
      }
      highlightRank = entry.rank;
      const targetPage = Math.floor(entry.rank / PAGE_SIZE);
      if (targetPage !== page) {
        page = targetPage;
      } else {
        await loadList();
      }
    } catch (e: any) {
      findState =
        e?.message === 'result not found'
          ? { kind: 'notRanked', query: q }
          : e?.message
            ? { kind: 'raw', msg: e.message }
            : { kind: 'failed' };
      highlightRank = null;
      triggerShake();
    } finally {
      finding = false;
    }
  }

  function onSearchSubmit(e: Event) {
    e.preventDefault();
    findPlayer(searchInput);
  }

  function jumpToMyRank() {
    if (!mySeasonRank) return;
    findState = null;
    highlightRank = mySeasonRank.rank;
    const targetPage = Math.floor(mySeasonRank.rank / PAGE_SIZE);
    if (targetPage !== page) {
      page = targetPage;
    } else {
      loadList();
    }
  }

  function selectSeason(id: string) {
    seasonMenuOpen = false;
    if (seasonId === id) return;
    seasonId = id;
    page = 0;
    highlightRank = null;
    findState = null;
  }

  function switchMode(next: 'world' | 'power') {
    if (mode === next) return;
    mode = next;
    page = 0;
    highlightRank = null;
    findState = null;
  }

  $effect(() => {
    void [mode, seasonId, page];
    loadList();
  });

  $effect(() => {
    void [mode, seasonId];
    loadMySeasonRank();
  });

  onMount(() => {
    loadSeasons();
  });
</script>

<div class="page-scroll" role="presentation" onclick={() => (seasonMenuOpen = false)}>
  <section class="lobby-generic lobby-world" class:power-mode={mode === 'power'}>
    <!-- Official section.lobby-generic .header-jumbotron -->
    <div class="header-jumbotron">
      <button
        type="button"
        class="lobby-back"
        title={t('pages.backToOverview')}
        aria-label={t('pages.backToOverview')}
        onclick={() => (ui.page = 'overview')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
        </svg>
      </button>

      <div class="jumbo-head-row">
        <div class="jumbo-titles">
          <h1>{mode === 'world' ? t('pages.leaderboard.expansionRank') : t('pages.leaderboard.powerRank')}</h1>
          <div class="subtitle">
            {#if mode === 'world'}
              {t('pages.leaderboard.worldSubtitle1')}<br />
              {t('pages.leaderboard.subtitleReset')}
            {:else}
              {t('pages.leaderboard.powerSubtitle1')}<br />
              {t('pages.leaderboard.subtitleReset')}
            {/if}
          </div>
        </div>

        <div class="mode-switch" role="tablist">
          <button
            type="button"
            class="mode-tab"
            class:active={mode === 'world'}
            onclick={() => switchMode('world')}
          >
            {t('pages.leaderboard.expansionRank')}
          </button>
          <button
            type="button"
            class="mode-tab power"
            class:active={mode === 'power'}
            onclick={() => switchMode('power')}
          >
            {t('pages.leaderboard.powerRank')}
          </button>
        </div>
      </div>
    </div>

    <!-- Official .leaderboard body (open #1b1b1b layout from lobby-world.html / lobby-power.html) -->
    <div class="leaderboard">
      <!-- Right-floated official .my-rank-block -->
      {#if session.user}
        <div class="my-rank-block" class:power={mode === 'power'}>
          <div class="my-rank-title">{t('pages.leaderboard.yourRank')}</div>
          {#if mySeasonRank}
            <button
              type="button"
              class="my-rank-value link"
              title={t('pages.leaderboard.scoreJumpTip', { score: fmtNum(mySeasonRank.score) })}
              onclick={jumpToMyRank}
            >
              {mySeasonRank.rank + 1}
            </button>
          {:else}
            <span class="my-rank-value">—</span>
          {/if}
        </div>
      {/if}

      <!-- Official <h2> amber season dropdown (.switch-season) -->
      <div class="season-heading">
        <h2>
          {#if seasons.length > 0}
            <div class="season-drop-wrap">
              <button
                type="button"
                class="switch-season"
                onclick={(e) => {
                  e.stopPropagation();
                  seasonMenuOpen = !seasonMenuOpen;
                }}
              >
                <span>{activeSeason?.name || seasonId}</span>
                <svg class="caret" class:open={seasonMenuOpen} viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 10l5 5 5-5z" />
                </svg>
              </button>
              {#if seasonMenuOpen}
                <div class="season-menu" role="listbox" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === 'Escape' && (seasonMenuOpen = false)}>
                  {#each seasons as s (s._id)}
                    <button
                      type="button"
                      class="season-opt"
                      class:selected={s._id === seasonId}
                      onclick={() => selectSeason(s._id)}
                    >
                      <span class="check">{s._id === seasonId ? '✓' : ''}</span>
                      <span>{s.name || s._id}</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
          {:else if seasonsLoading}
            <span class="muted">{t('pages.leaderboard.loadingSeasons')}</span>
          {:else}
            <span class="switch-season static">{t('pages.leaderboard.currentSeason')}</span>
          {/if}
        </h2>
      </div>

      <!-- Official Material floating-icon Search input -->
      <form class="search" class:shake={searchFailShake} onsubmit={onSearchSubmit}>
        <div class="search-field">
          <svg class="search-ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
          </svg>
          <input
            type="text"
            placeholder={t('pages.leaderboard.searchPlaceholder')}
            bind:value={searchInput}
            disabled={finding}
          />
          {#if searchInput.trim()}
            <button type="submit" class="search-go" disabled={finding}>
              {finding ? '…' : '↵'}
            </button>
          {/if}
        </div>
        {#if findMsg}
          <div class="search-err">{findMsg}</div>
        {/if}
      </form>

      <!-- Official .leaderboard-list borderless striped table -->
      <div class="leaderboard-list">
        {#if listLoading && rows.length === 0}
          <div class="empty">{t('pages.loading')}</div>
        {:else if listError}
          <div class="empty err">{listError}</div>
        {:else if rows.length === 0}
          <div class="empty">{t('pages.leaderboard.noResults')}</div>
        {:else}
          <table class="table table-striped" class:dim={listLoading}>
            <thead>
              <tr>
                <th>{t('pages.leaderboard.colRank')}</th>
                <th>{t('pages.leaderboard.colPlayer')}</th>
                <th class="score">{mode === 'world' ? t('pages.leaderboard.colControlPoints') : t('pages.leaderboard.colPowerPoints')}</th>
              </tr>
            </thead>
            <tbody>
              {#each rows as row, i (row._id || `${row.user}-${i}`)}
                {@const u = users[row.user]}
                {@const uname = u?.username || row.user}
                {@const rawRank = typeof row.rank === 'number' ? row.rank : page * PAGE_SIZE + i}
                {@const isMe = session.userId && row.user === session.userId}
                {@const isHighlight = highlightRank !== null && rawRank === highlightRank}
                <tr class:highlight={isHighlight} class:is-me={isMe}>
                  <td class="col-rank">{rawRank + 1}</td>
                  <td class="col-player">
                    <button type="button" class="player-link" onclick={() => ui.openProfile(uname)}>
                      {#if !failedBadges[uname]}
                        <img
                          src={badgeUrl(uname)}
                          alt=""
                          onerror={() => (failedBadges[uname] = true)}
                        />
                      {:else}
                        <span class="badge-ph"></span>
                      {/if}
                      <span>{uname}</span>
                    </button>
                  </td>
                  <td class="score"><span>{fmtNum(row.score)}</span></td>
                </tr>
              {/each}
            </tbody>
          </table>

          {#if totalPages > 1}
            <div class="pagination-container">
              <ul class="pagination">
                <li class:disabled={page <= 0} title={t('pages.leaderboard.firstPage')}>
                  <button type="button" disabled={page <= 0} onclick={() => { page = 0; highlightRank = null; }}>«</button>
                </li>
                <li class:disabled={page <= 0} title={t('pages.leaderboard.prevPage')}>
                  <button type="button" disabled={page <= 0} onclick={() => { page = Math.max(0, page - 1); highlightRank = null; }}>‹</button>
                </li>
                {#each pageNumbers as p (p)}
                  <li class:active={p === page}>
                    <button type="button" onclick={() => { page = p; highlightRank = null; }}>{p + 1}</button>
                  </li>
                {/each}
                <li class:disabled={page >= totalPages - 1} title={t('pages.leaderboard.nextPage')}>
                  <button type="button" disabled={page >= totalPages - 1} onclick={() => { page = Math.min(totalPages - 1, page + 1); highlightRank = null; }}>›</button>
                </li>
                <li class:disabled={page >= totalPages - 1} title={t('pages.leaderboard.lastPage')}>
                  <button type="button" disabled={page >= totalPages - 1} onclick={() => { page = totalPages - 1; highlightRank = null; }}>»</button>
                </li>
              </ul>
            </div>
          {/if}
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
    padding-bottom: 48px;
  }

  /* Exact official section.lobby-generic / lobby-world */
  .lobby-generic {
    max-width: 900px;
    margin: 30px auto 0 auto;
    padding: 0 24px;
    font-family: Roboto, sans-serif;
    color: #ccc;
  }

  .header-jumbotron {
    position: relative;
    padding: 20px 28px 20px 32px;
    background: linear-gradient(to bottom, #333 0%, #2a2a2a 100%);
    box-shadow: 0 5px 8px rgba(0, 0, 0, 0.25);
    text-align: left;
  }
  .lobby-back {
    position: absolute;
    left: -20px;
    top: 29px;
    width: 40px;
    height: 40px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: #3f51b5;
    color: #fff;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
    transition: background 0.15s, transform 0.15s;
  }
  .lobby-back:hover {
    background: #4e61cc;
    transform: scale(1.05);
  }
  .lobby-back svg {
    width: 22px;
    height: 22px;
    fill: currentColor;
  }
  .jumbo-head-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .jumbo-titles {
    flex: 1;
    min-width: 260px;
  }
  h1 {
    margin: 0;
    color: #ffd180;
    font-size: 30px;
    font-weight: 400;
    line-height: 1.15;
  }
  .subtitle {
    margin-top: 8px;
    color: #999;
    font-size: 13.5px;
    font-weight: 300;
    line-height: 1.48;
  }

  .mode-switch {
    display: inline-flex;
    border: 1px solid #444;
    border-radius: 2px;
    overflow: hidden;
    flex-shrink: 0;
    margin-top: 4px;
  }
  .mode-tab {
    padding: 6px 12px;
    border: none;
    background: #2b2b2b;
    color: #aaa;
    font-size: 12px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.35px;
    cursor: pointer;
  }
  .mode-tab:hover {
    background: #383838;
    color: #fff;
  }
  .mode-tab.active {
    background: #3f51b5;
    color: #fff;
  }
  .mode-tab.power.active {
    background: #b73b3b;
    color: #fff;
  }

  /* Official .leaderboard body */
  .leaderboard {
    text-align: left;
    padding: 30px;
    position: relative;
  }

  /* Exact official .my-rank-block */
  .my-rank-block {
    border-radius: 10px;
    border: 5px solid rgba(255, 183, 77, 0.2);
    text-align: center;
    float: right;
    width: 100px;
    height: 80px;
    margin-right: 10px;
    padding: 10px 8px 0 8px;
    position: relative;
    z-index: 1;
  }
  .my-rank-block.power {
    border-color: rgba(177, 81, 81, 0.44);
  }
  .my-rank-title {
    font-size: 10px;
    color: #ffb74d;
    opacity: 0.5;
    letter-spacing: 0.3px;
  }
  .my-rank-block.power .my-rank-title {
    color: #e04040;
  }
  .my-rank-value {
    display: inline-block;
    margin-top: 2px;
    font-size: 28px;
    font-weight: 700;
    color: #ffb74d;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
  }
  .my-rank-block.power .my-rank-value {
    color: #e04040;
  }
  button.my-rank-value.link {
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }
  button.my-rank-value.link:hover {
    color: #ffd180;
    text-decoration: underline;
  }
  .my-rank-block.power button.my-rank-value.link:hover {
    color: #ff8a8a;
  }

  /* Official <h2> .switch-season */
  .season-heading h2 {
    margin: 0;
    color: #ddd;
    font-size: 24px;
    font-weight: 300;
  }
  .season-drop-wrap {
    position: relative;
    display: inline-block;
  }
  .switch-season {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: none;
    border: none;
    padding: 0;
    color: #ffb74d;
    font-family: Roboto, sans-serif;
    font-size: 24px;
    font-weight: 300;
    cursor: pointer;
  }
  .switch-season.static {
    cursor: default;
  }
  .switch-season:hover:not(.static) {
    color: #ffd180;
  }
  .caret {
    width: 22px;
    height: 22px;
    fill: currentColor;
    transition: transform 0.15s;
  }
  .caret.open {
    transform: rotate(180deg);
  }
  .season-menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 30;
    min-width: 210px;
    max-height: 300px;
    overflow-y: auto;
    background: #2b2b2b;
    border: 1px solid #3f3f3f;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
    padding: 4px 0;
  }
  .season-opt {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    background: none;
    border: none;
    color: #ccc;
    font-size: 13.5px;
    text-align: left;
    cursor: pointer;
  }
  .season-opt:hover {
    background: #383838;
    color: #fff;
  }
  .season-opt.selected {
    color: #ffd180;
  }
  .season-opt .check {
    width: 14px;
    font-size: 12px;
    color: #ffb74d;
  }
  .muted {
    color: #777;
    font-size: 15px;
  }

  /* Official Material underline search */
  .search {
    margin-top: 14px;
    position: relative;
  }
  .search.shake {
    animation: lb-shake 0.35s ease;
  }
  @keyframes lb-shake {
    0%, 100% { transform: translateX(0); }
    20%, 60% { transform: translateX(-6px); }
    40%, 80% { transform: translateX(6px); }
  }
  .search-field {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    width: 300px;
    border-bottom: 1px solid #444;
    padding-bottom: 4px;
    transition: border-color 0.15s;
  }
  .search-field:focus-within {
    border-bottom-color: #3f51b5;
  }
  .search-ico {
    width: 18px;
    height: 18px;
    fill: #777;
    flex-shrink: 0;
  }
  .search-field input {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    color: #ddd;
    font-size: 14px;
    padding: 4px 0;
  }
  .search-field input:focus {
    outline: none;
  }
  .search-field input::placeholder {
    color: #666;
  }
  .search-go {
    background: none;
    border: none;
    color: #ffb74d;
    font-size: 14px;
    cursor: pointer;
    padding: 0 4px;
  }
  .search-err {
    margin-top: 6px;
    font-size: 12px;
    color: #e79da7;
  }

  /* Exact official .table.table-striped */
  .leaderboard-list {
    clear: both;
  }
  .table {
    width: 100%;
    margin-top: 28px;
    border-collapse: collapse;
    font-size: 14px;
    transition: opacity 0.15s;
  }
  .table.dim {
    opacity: 0.6;
  }
  .table tr {
    transition: font-size 0.3s;
  }
  .table th {
    border: 0;
    color: #666;
    font-weight: 500;
    font-size: 13px;
    padding: 8px 10px;
    text-align: left;
  }
  .table td {
    border: 0;
    vertical-align: middle;
    padding: 7px 10px;
    color: #ccc;
  }
  .table tbody tr:nth-child(odd) td {
    background: rgba(255, 255, 255, 0.02);
  }
  .table tbody tr:hover td {
    background: rgba(255, 255, 255, 0.045);
  }
  .table tbody tr.is-me td {
    background: rgba(77, 182, 172, 0.09);
  }
  /* Exact official tr.highlight zoom */
  .table tbody tr.highlight {
    font-size: 1.85em;
  }
  .table tbody tr.highlight td {
    background: rgba(255, 183, 77, 0.1);
    color: #ffd180;
  }
  .table th:first-child,
  .table td:first-child {
    width: 54px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: #999;
  }
  .table th:last-child,
  .table td:last-child {
    text-align: right;
  }
  .table td.score {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .table td.score > span {
    display: inline-block;
    padding: 0 6px;
    line-height: 28px;
  }

  .player-link {
    background: none;
    border: none;
    padding: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: #428bca;
    font: inherit;
    cursor: pointer;
  }
  .player-link:hover span {
    text-decoration: underline;
    color: #6ab0f3;
  }
  .player-link img,
  .badge-ph {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    box-shadow: 0 2px 1px rgba(0, 0, 0, 0.25);
    display: inline-block;
    background: #333;
    flex-shrink: 0;
  }
  .table tbody tr.highlight .player-link img {
    width: 28px;
    height: 28px;
  }

  /* Official centered pagination */
  .pagination-container {
    margin-top: 26px;
    display: flex;
    justify-content: center;
  }
  .pagination {
    list-style: none;
    margin: 0;
    padding: 0;
    display: inline-flex;
    border: 1px solid #353535;
    border-radius: 2px;
    overflow: hidden;
  }
  .pagination li {
    border-right: 1px solid #353535;
  }
  .pagination li:last-child {
    border-right: none;
  }
  .pagination li button {
    min-width: 34px;
    height: 32px;
    padding: 0 10px;
    background: #242424;
    border: none;
    color: #428bca;
    font-size: 13px;
    cursor: pointer;
  }
  .pagination li button:hover:not(:disabled) {
    background: #323232;
    color: #6ab0f3;
  }
  .pagination li.active button {
    background: #3f51b5;
    color: #fff;
  }
  .pagination li.disabled button {
    color: #555;
    cursor: not-allowed;
  }

  .empty {
    font-weight: 200;
    font-size: 24px;
    text-align: center;
    margin-top: 40px;
    color: #777;
  }
  .empty.err {
    color: #e79da7;
    font-size: 16px;
  }
  :global(html.is-mobile) .page-scroll {
    padding-bottom: calc(var(--sab) + 20px);
  }
  :global(html.is-mobile) .lobby-generic {
    margin: 8px auto 0;
    padding: 0 8px;
  }
  :global(html.is-mobile) .lobby-back {
    display: none;
  }
  :global(html.is-mobile) .header-jumbotron {
    padding: 10px 12px;
    border-radius: 8px;
  }
  :global(html.is-mobile) .jumbo-head-row {
    gap: 8px;
  }
  :global(html.is-mobile) .jumbo-titles {
    min-width: 0;
    flex: 1 1 100%;
  }
  :global(html.is-mobile) h1 {
    font-size: 18px;
  }
  :global(html.is-mobile) .subtitle {
    margin-top: 4px;
    font-size: 11.5px;
    line-height: 1.38;
  }
  :global(html.is-mobile) .mode-switch {
    margin-top: 2px;
    width: 100%;
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  :global(html.is-mobile) .mode-tab {
    padding: 6px 8px;
    font-size: 11.5px;
  }
  :global(html.is-mobile) .leaderboard {
    padding: 12px 4px 10px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }
  :global(html.is-mobile) .my-rank-block {
    width: 72px;
    height: 54px;
    border-width: 2.5px;
    border-radius: 8px;
    margin-right: 0;
    padding: 5px 4px 0;
  }
  :global(html.is-mobile) .my-rank-title {
    font-size: 9px;
  }
  :global(html.is-mobile) .my-rank-value {
    font-size: 18px;
    margin-top: 1px;
  }
  :global(html.is-mobile) .season-heading h2,
  :global(html.is-mobile) .switch-season {
    font-size: 16px;
  }
  :global(html.is-mobile) .caret {
    width: 18px;
    height: 18px;
  }
  :global(html.is-mobile) .search-field {
    width: calc(100% - 82px);
    max-width: 240px;
  }
  :global(html.is-mobile) .search-field input {
    font-size: 12.5px;
  }
  :global(html.is-mobile) .table {
    margin-top: 12px;
    font-size: 12.5px;
  }
  :global(html.is-mobile) .table th {
    font-size: 11px;
    padding: 6px 6px;
  }
  :global(html.is-mobile) .table td {
    padding: 6px 6px;
  }
  :global(html.is-mobile) .table th:first-child,
  :global(html.is-mobile) .table td:first-child {
    width: 38px;
  }
  :global(html.is-mobile) .table tbody tr.highlight {
    font-size: 1.25em;
  }
  :global(html.is-mobile) .pagination-container {
    margin-top: 16px;
  }
  :global(html.is-mobile) .pagination li button {
    min-width: 28px;
    height: 28px;
    padding: 0 7px;
    font-size: 12px;
  }
</style>
