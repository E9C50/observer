<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { fmtNum, gclLevel, gplLevel } from '../../lib/game/format';
  import PageBar from './PageBar.svelte';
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

  const PAGE_SIZE = 20;

  let mode = $state<'world' | 'power'>('world');
  let seasons = $state<Season[]>([]);
  let seasonId = $state<string>('');
  let seasonsLoading = $state(false);
  let seasonsError = $state('');

  let page = $state(0);
  let rows = $state<LeaderboardRow[]>([]);
  let users = $state<Record<string, UserSummary>>({});
  let totalCount = $state(0);
  let listLoading = $state(false);
  let listError = $state('');

  let searchInput = $state('');
  let finding = $state(false);
  let findMsg = $state('');
  let findResult = $state<{ username: string; rank: number; score: number } | null>(null);
  let highlightUser = $state<string | null>(null);
  let failedBadges = $state<Record<string, boolean>>({});

  let listSeq = 0;

  let totalPages = $derived(Math.max(1, Math.ceil(totalCount / PAGE_SIZE)));
  let pageNumbers = $derived.by(() => {
    const start = Math.max(0, page - 2);
    const end = Math.min(totalPages - 1, page + 2);
    const arr: number[] = [];
    for (let i = start; i <= end; i++) arr.push(i);
    return arr;
  });

  let hasPlaceholderSeasons = $derived(
    seasons.length === 0 || seasons.every((s) => /^empty\d*$/i.test(s._id) || s.name === '—'),
  );

  async function loadSeasons() {
    if (!session.api) return;
    seasonsLoading = true;
    seasonsError = '';
    try {
      const res = await session.api.leaderboardSeasons();
      const list: Season[] = Array.isArray(res?.seasons) ? res.seasons : [];
      seasons = list;
      if (list.length > 0 && !seasonId) {
        seasonId = list[0]._id;
      }
    } catch (e: any) {
      seasons = [];
      seasonsError = e?.message || 'Leaderboard seasons unavailable';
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
      listError = e?.message || 'Failed to load leaderboard';
    } finally {
      if (seq === listSeq) listLoading = false;
    }
  }

  async function findPlayer(username: string) {
    const q = username.trim();
    if (!q || !session.api) return;
    finding = true;
    findMsg = '';
    findResult = null;
    try {
      const res = await session.api.leaderboardFind(q, mode, seasonId || undefined);
      // With season specified, server returns { _id, season, user, score, rank }
      // Without season, server returns { list: [...] }
      let entry: any = null;
      if (res && typeof res.rank === 'number') {
        entry = res;
      } else if (Array.isArray(res?.list) && res.list.length > 0) {
        entry = res.list[res.list.length - 1];
      }
      if (!entry || typeof entry.rank !== 'number') {
        findMsg = `No ranking found for "${q}" in this season.`;
        highlightUser = null;
        return;
      }
      findResult = { username: q, rank: entry.rank, score: Number(entry.score) || 0 };
      highlightUser = q.toLowerCase();
      const targetPage = Math.floor(entry.rank / PAGE_SIZE);
      if (targetPage !== page) {
        page = targetPage;
      } else {
        await loadList();
      }
    } catch (e: any) {
      findMsg = e?.message === 'result not found' ? `"${q}" is not ranked in this season.` : e?.message || 'Search failed';
      highlightUser = null;
    } finally {
      finding = false;
    }
  }

  function onSearchSubmit(e: Event) {
    e.preventDefault();
    findPlayer(searchInput);
  }

  function findMe() {
    if (!session.user?.username) return;
    searchInput = session.user.username;
    findPlayer(session.user.username);
  }

  function switchMode(next: 'world' | 'power') {
    if (mode === next) return;
    mode = next;
    page = 0;
    findResult = null;
    findMsg = '';
  }

  function onSeasonChange() {
    page = 0;
    findResult = null;
    findMsg = '';
  }

  onMount(async () => {
    await loadSeasons();
    await loadList();
  });

  let initialized = false;
  $effect(() => {
    void [mode, seasonId, page];
    if (!initialized) {
      initialized = true;
      return;
    }
    loadList();
  });

  function isCurrentUser(row: LeaderboardRow, u?: UserSummary): boolean {
    if (session.userId && row.user === session.userId) return true;
    if (session.user?.username && u?.username && u.username.toLowerCase() === session.user.username.toLowerCase()) return true;
    return false;
  }

  function isHighlighted(u?: UserSummary): boolean {
    return Boolean(highlightUser && u?.username && u.username.toLowerCase() === highlightUser);
  }
</script>

<div class="page">
  <PageBar
    title="Leaderboard"
    subtitle={mode === 'world' ? 'Global Control rankings' : 'Power processing rankings'}
  >
    {#snippet actions()}
      <button class="ui-ghost-btn" onclick={loadList} disabled={listLoading}>
        {listLoading ? 'Loading…' : '↻ Refresh'}
      </button>
    {/snippet}
  </PageBar>

  <div class="scroll">
    <div class="container">
      <!-- Controls bar -->
      <div class="toolbar">
        <div class="left-tools">
          <div class="segmented" role="group" aria-label="Leaderboard mode">
            <button class:active={mode === 'world'} onclick={() => switchMode('world')}>Global Control</button>
            <button class:active={mode === 'power'} onclick={() => switchMode('power')}>Power</button>
          </div>

          {#if seasons.length > 0}
            <select
              class="ui-select"
              bind:value={seasonId}
              onchange={onSeasonChange}
              disabled={seasonsLoading}
              aria-label="Season"
            >
              {#each seasons as s (s._id)}
                <option value={s._id}>{s.name === '—' ? `${s._id} (—)` : s.name}</option>
              {/each}
            </select>
          {/if}
        </div>

        <form class="search-bar" onsubmit={onSearchSubmit}>
          <input
            class="ui-input"
            type="search"
            placeholder="Find player by username…"
            bind:value={searchInput}
          />
          <button class="ui-accent-btn" type="submit" disabled={finding || !searchInput.trim()}>
            {finding ? 'Finding…' : 'Search'}
          </button>
          {#if session.user?.username}
            <button class="ui-ghost-btn" type="button" disabled={finding} onclick={findMe}>
              Find me
            </button>
          {/if}
        </form>
      </div>

      {#if findResult}
        <div class="banner success">
          Found <b>{findResult.username}</b> at rank <b class="amber">#{fmtNum(findResult.rank + 1)}</b> with score
          <b>{fmtNum(findResult.score)}</b>.
        </div>
      {/if}
      {#if findMsg}
        <div class="banner info">{findMsg}</div>
      {/if}
      {#if seasonsError || listError}
        <div class="banner warn">{listError || seasonsError}</div>
      {/if}

      <!-- Leaderboard Table Card -->
      <section class="card">
        {#if listLoading && rows.length === 0}
          <div class="empty-state">Loading leaderboard…</div>
        {:else if rows.length === 0}
          <div class="empty-state">
            <div class="empty-title">No leaderboard entries</div>
            <div class="empty-sub">
              {#if hasPlaceholderSeasons}
                This private server does not appear to populate leaderboard seasons. Seasonal Global Control and Power
                rankings are available on screeps.com or servers with leaderboard mods enabled.
              {:else}
                No ranked players were returned for this mode and season.
              {/if}
            </div>
          </div>
        {:else}
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th class="rank-col">Rank</th>
                  <th>Player</th>
                  <th class="num">{mode === 'world' ? 'GCL' : 'GPL'}</th>
                  <th class="num">Score</th>
                </tr>
              </thead>
              <tbody>
                {#each rows as row, i (row._id ?? `${row.user}-${i}`)}
                  {@const u = users[row.user]}
                  {@const rankNum = (typeof row.rank === 'number' ? row.rank : page * PAGE_SIZE + i) + 1}
                  {@const mine = isCurrentUser(row, u)}
                  {@const matched = isHighlighted(u)}
                  {@const uname = u?.username ?? row.user}
                  {@const bUrl = u?.username && u?.badge ? badgeUrl(u.username) : ''}
                  <tr class:is-me={mine} class:is-hit={matched && !mine}>
                    <td class="rank-col">
                      <span
                        class="rank-badge"
                        class:gold={rankNum === 1}
                        class:silver={rankNum === 2}
                        class:bronze={rankNum === 3}
                      >
                        #{rankNum}
                      </span>
                    </td>
                    <td>
                      <div class="user-cell">
                        <div class="avatar">
                          {#if bUrl && !failedBadges[uname]}
                            <img
                              src={bUrl}
                              alt={uname}
                              onerror={() => (failedBadges[uname] = true)}
                            />
                          {:else}
                            <span>{uname.slice(0, 2).toUpperCase()}</span>
                          {/if}
                        </div>
                        <span class="uname">{uname}</span>
                        {#if mine}
                          <span class="you-tag">YOU</span>
                        {/if}
                      </div>
                    </td>
                    <td class="num mono dim">
                      {#if mode === 'world' && u?.gcl !== undefined}
                        GCL {gclLevel(u.gcl).level}
                      {:else if mode === 'power' && u?.power !== undefined}
                        GPL {gplLevel(u.power).level}
                      {:else}
                        —
                      {/if}
                    </td>
                    <td class="num mono score">{fmtNum(row.score)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>

          <!-- Pagination -->
          <div class="pager-bar">
            <div class="pager-meta">
              Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, totalCount)} of {fmtNum(totalCount)} players
            </div>
            <div class="pager-btns">
              <button class="ui-ghost-btn small" disabled={page <= 0 || listLoading} onclick={() => (page = 0)}>
                « First
              </button>
              <button class="ui-ghost-btn small" disabled={page <= 0 || listLoading} onclick={() => (page = page - 1)}>
                ← Prev
              </button>
              {#each pageNumbers as p}
                <button
                  class="page-num"
                  class:active={p === page}
                  disabled={listLoading}
                  onclick={() => (page = p)}
                >
                  {p + 1}
                </button>
              {/each}
              <button
                class="ui-ghost-btn small"
                disabled={page >= totalPages - 1 || listLoading}
                onclick={() => (page = page + 1)}
              >
                Next →
              </button>
              <button
                class="ui-ghost-btn small"
                disabled={page >= totalPages - 1 || listLoading}
                onclick={() => (page = totalPages - 1)}
              >
                Last »
              </button>
            </div>
          </div>
        {/if}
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
  .container {
    max-width: 1040px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .left-tools {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .segmented {
    display: inline-flex;
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.1);
    border-radius: 3px;
    overflow: hidden;
  }
  .segmented button {
    background: none;
    border: none;
    padding: 8px 16px;
    font-size: 13px;
    font-weight: 500;
    color: var(--ui-text-60);
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
  }
  .segmented button:hover {
    color: var(--ui-text);
  }
  .segmented button.active {
    background: var(--ui-primary);
    color: #fff;
  }

  .search-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .ui-input {
    width: 220px;
    height: 34px;
    background: var(--ui-card);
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
  .ui-select {
    height: 34px;
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.14);
    border-radius: 3px;
    color: var(--ui-text-80);
    padding: 0 10px;
    font-size: 12px;
  }

  .banner {
    padding: 10px 14px;
    border-radius: 4px;
    font-size: 12px;
  }
  .banner.warn {
    background: rgba(255, 115, 120, 0.12);
    border: 1px solid rgba(255, 115, 120, 0.3);
    color: var(--ui-warning);
  }
  .banner.info {
    background: rgba(89, 115, 255, 0.12);
    border: 1px solid rgba(89, 115, 255, 0.3);
    color: var(--ui-text-80);
  }
  .banner.success {
    background: rgba(128, 212, 123, 0.12);
    border: 1px solid rgba(128, 212, 123, 0.32);
    color: var(--ui-success);
  }

  .card {
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.06);
    border-radius: 4px;
    overflow: hidden;
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  th {
    text-align: left;
    padding: 11px 16px;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: var(--ui-text-40);
    background: rgba(15, 16, 18, 0.35);
    border-bottom: 1px solid rgba(236, 239, 255, 0.08);
    font-weight: 600;
  }
  td {
    padding: 10px 16px;
    border-bottom: 1px solid rgba(236, 239, 255, 0.05);
    color: var(--ui-text-80);
  }
  tbody tr:hover {
    background: rgba(236, 239, 255, 0.03);
  }
  tbody tr.is-me {
    background: rgba(89, 115, 255, 0.16);
  }
  tbody tr.is-me:hover {
    background: rgba(89, 115, 255, 0.22);
  }
  tbody tr.is-hit {
    background: rgba(255, 209, 128, 0.12);
  }
  .rank-col {
    width: 90px;
  }
  .rank-badge {
    font-family: var(--font-mono);
    font-weight: 600;
    font-size: 13px;
    color: var(--ui-text-60);
  }
  .rank-badge.gold {
    color: #ffd180;
  }
  .rank-badge.silver {
    color: #d7deed;
  }
  .rank-badge.bronze {
    color: #e09f74;
  }
  .user-cell {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .avatar {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    overflow: hidden;
    background: #131416;
    border: 1px solid rgba(236, 239, 255, 0.12);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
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
  .uname {
    font-weight: 500;
    color: var(--ui-text);
  }
  .you-tag {
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.5px;
    padding: 2px 6px;
    border-radius: 3px;
    background: var(--ui-accent);
    color: #fff;
  }
  .num {
    text-align: right;
  }
  .dim {
    color: var(--ui-text-40);
  }
  .score {
    color: var(--amber);
    font-weight: 600;
  }

  .pager-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    background: rgba(15, 16, 18, 0.3);
    border-top: 1px solid rgba(236, 239, 255, 0.06);
    flex-wrap: wrap;
  }
  .pager-meta {
    font-size: 12px;
    color: var(--ui-text-40);
  }
  .pager-btns {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .page-num {
    min-width: 30px;
    height: 30px;
    padding: 0 8px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.12);
    background: rgba(236, 239, 255, 0.04);
    color: var(--ui-text-80);
    font-size: 12px;
    cursor: pointer;
  }
  .page-num:hover:not(:disabled) {
    background: rgba(236, 239, 255, 0.1);
  }
  .page-num.active {
    background: var(--ui-primary);
    border-color: var(--ui-accent);
    color: #fff;
    font-weight: 600;
  }

  .empty-state {
    padding: 52px 24px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    color: var(--ui-text-60);
  }
  .empty-title {
    font-size: 16px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .empty-sub {
    max-width: 480px;
    font-size: 13px;
    color: var(--ui-text-40);
    line-height: 1.5;
  }

  .ui-ghost-btn,
  .ui-accent-btn {
    height: 34px;
    padding: 0 14px;
    border-radius: 3px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  .ui-ghost-btn.small {
    height: 30px;
    padding: 0 10px;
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
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
