<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { fmtNum, fmtRound, gclLevel, gplLevel } from '../../lib/game/format';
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

  $effect(() => {
    void [mode, seasonId, page];
    loadList();
  });

  onMount(() => {
    loadSeasons();
  });
</script>

<div class="page-scroll">
  <section class="lobby-generic">
    <PageBar
      title="Leaderboard"
      subtitle={mode === 'world' ? 'Global Control Points ranking' : 'Power Processed ranking'}
      maxWidth="900px"
    >
      {#snippet actions()}
        <div class="mode-tabs" role="tablist">
          <button
            type="button"
            class="mode-btn"
            class:active={mode === 'world'}
            onclick={() => switchMode('world')}
          >
            Global Control
          </button>
          <button
            type="button"
            class="mode-btn power"
            class:active={mode === 'power'}
            onclick={() => switchMode('power')}
          >
            Power
          </button>
        </div>
      {/snippet}
    </PageBar>

    <div class="lb-body">
      <div class="lb-card">
        <div class="lb-controls">
          <div class="season-row">
            <span class="season-lbl">Season:</span>
            {#if seasons.length > 0}
              <select
                class="season-select"
                bind:value={seasonId}
                onchange={() => {
                  page = 0;
                  findResult = null;
                  findMsg = '';
                }}
              >
                {#each seasons as s (s._id)}
                  <option value={s._id}>{s.name || s._id}</option>
                {/each}
              </select>
            {:else if seasonsLoading}
              <span class="muted">Loading seasons…</span>
            {:else if seasonsError}
              <span class="muted">{seasonsError}</span>
            {:else}
              <span class="muted">Current</span>
            {/if}
          </div>

          <form class="search-form" onsubmit={onSearchSubmit}>
            <input
              type="text"
              class="search-input"
              placeholder="Find player by username…"
              bind:value={searchInput}
            />
            <button type="submit" class="md-btn primary" disabled={finding || !searchInput.trim()}>
              {finding ? '…' : 'Find'}
            </button>
            {#if session.user?.username}
              <button type="button" class="md-btn" onclick={findMe}>Find me</button>
            {/if}
          </form>
        </div>

        {#if findResult}
          <div class="find-banner ok">
            <b>{findResult.username}</b> — Rank <b>#{findResult.rank + 1}</b> · Score <b>{fmtNum(findResult.score)}</b>
          </div>
        {:else if findMsg}
          <div class="find-banner err">{findMsg}</div>
        {/if}

        {#if listLoading && rows.length === 0}
          <div class="state-msg">Loading rankings…</div>
        {:else if listError}
          <div class="state-msg err">{listError}</div>
        {:else if rows.length === 0}
          <div class="state-msg">No leaderboard entries for this season.</div>
        {:else}
          <div class="table-wrap" class:dim={listLoading}>
            <table class="lb-table">
              <thead>
                <tr>
                  <th class="col-rank">Rank</th>
                  <th>Player</th>
                  <th class="col-lvl">{mode === 'world' ? 'GCL' : 'GPL'}</th>
                  <th class="col-score">{mode === 'world' ? 'Control Points' : 'Power Processed'}</th>
                </tr>
              </thead>
              <tbody>
                {#each rows as row, i (row._id || `${row.user}-${i}`)}
                  {@const u = users[row.user]}
                  {@const uname = u?.username || row.user}
                  {@const rankNum = (typeof row.rank === 'number' ? row.rank : page * PAGE_SIZE + i) + 1}
                  {@const isMe = session.userId && row.user === session.userId}
                  {@const isHit = highlightUser && uname.toLowerCase() === highlightUser}
                  {@const lvl = mode === 'world' ? gclLevel(u?.gcl || 0).level : gplLevel(u?.power || 0).level}
                  <tr class:is-me={isMe} class:is-hit={isHit}>
                    <td class="col-rank">
                      <span class="rank-num" class:top3={rankNum <= 3}>#{rankNum}</span>
                    </td>
                    <td class="col-player">
                      <button
                        type="button"
                        class="player-link"
                        onclick={() => ui.openProfile(uname)}
                      >
                        {#if !failedBadges[uname]}
                          <img
                            class="p-badge"
                            src={badgeUrl(uname)}
                            alt=""
                            onerror={() => (failedBadges[uname] = true)}
                          />
                        {:else}
                          <span class="p-badge-empty"></span>
                        {/if}
                        <span class="p-name">{uname}</span>
                        {#if isMe}
                          <span class="me-tag">YOU</span>
                        {/if}
                      </button>
                    </td>
                    <td class="col-lvl">
                      <span class="lvl-pill" class:power={mode === 'power'}>{lvl}</span>
                    </td>
                    <td class="col-score" title={fmtNum(row.score)}>
                      {fmtNum(row.score)}
                      <span class="score-short">({fmtRound(row.score)})</span>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>

          {#if totalPages > 1}
            <div class="pager">
              <button type="button" class="pg-btn" disabled={page <= 0} onclick={() => (page = 0)}>«</button>
              <button type="button" class="pg-btn" disabled={page <= 0} onclick={() => (page = Math.max(0, page - 1))}>‹</button>
              {#each pageNumbers as p (p)}
                <button type="button" class="pg-btn" class:active={p === page} onclick={() => (page = p)}>
                  {p + 1}
                </button>
              {/each}
              <button
                type="button"
                class="pg-btn"
                disabled={page >= totalPages - 1}
                onclick={() => (page = Math.min(totalPages - 1, page + 1))}
              >
                ›
              </button>
              <button type="button" class="pg-btn" disabled={page >= totalPages - 1} onclick={() => (page = totalPages - 1)}>»</button>
              <span class="pg-info">Page {page + 1} / {totalPages} ({fmtNum(totalCount)})</span>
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
    padding-bottom: 40px;
  }
  .lobby-generic {
    width: 100%;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }
  .mode-tabs {
    display: inline-flex;
    border: 1px solid #444;
    border-radius: 2px;
    overflow: hidden;
  }
  .mode-btn {
    padding: 7px 14px;
    border: none;
    background: #2b2b2b;
    color: #aaa;
    font-size: 12px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    cursor: pointer;
  }
  .mode-btn:hover {
    background: #383838;
    color: #fff;
  }
  .mode-btn.active {
    background: #3f51b5;
    color: #fff;
  }
  .mode-btn.power.active {
    background: #b73b3b;
    color: #fff;
  }

  .lb-body {
    max-width: 900px;
    margin: 20px auto 0 auto;
    padding: 0 24px;
  }
  .lb-card {
    background: #222;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.25);
    padding: 20px 24px;
  }
  .lb-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
    margin-bottom: 16px;
    padding-bottom: 14px;
    border-bottom: 1px solid #333;
  }
  .season-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .season-lbl {
    font-size: 14px;
    color: #ddd;
  }
  /* Official amber .switch-season accent */
  .season-select {
    background: #2b2b2b;
    color: #ffb74d;
    border: 1px solid #444;
    border-radius: 2px;
    padding: 5px 10px;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
  }
  .season-select:hover {
    color: #ffd180;
  }
  .muted {
    color: #888;
    font-size: 13px;
  }
  .search-form {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .search-input {
    width: 220px;
    background: #1b1b1b;
    border: 1px solid #3d3d3d;
    border-radius: 2px;
    color: #ddd;
    padding: 6px 10px;
    font-size: 13px;
  }
  .search-input:focus {
    border-color: #3f51b5;
    outline: none;
  }

  .find-banner {
    padding: 8px 12px;
    margin-bottom: 12px;
    font-size: 13px;
    border-left: 3px solid;
  }
  .find-banner.ok {
    background: rgba(63, 81, 181, 0.16);
    border-color: #5973ff;
    color: #ddd;
  }
  .find-banner.err {
    background: rgba(244, 67, 54, 0.12);
    border-color: #ef5350;
    color: #ff9e9e;
  }

  .table-wrap {
    overflow-x: auto;
    transition: opacity 0.15s;
  }
  .table-wrap.dim {
    opacity: 0.6;
  }
  .lb-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  .lb-table th {
    text-align: left;
    padding: 8px 10px;
    color: #888;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    border-bottom: 1px solid #3a3a3a;
  }
  .lb-table td {
    padding: 8px 10px;
    border-bottom: 1px solid #2d2d2d;
    vertical-align: middle;
  }
  .lb-table tbody tr:hover {
    background: rgba(255, 255, 255, 0.03);
  }
  .lb-table tbody tr.is-me {
    background: rgba(77, 182, 172, 0.1);
  }
  .lb-table tbody tr.is-hit {
    background: rgba(63, 81, 181, 0.22);
  }
  .col-rank {
    width: 72px;
  }
  .rank-num {
    color: #999;
    font-variant-numeric: tabular-nums;
  }
  .rank-num.top3 {
    color: #ffd180;
    font-weight: 700;
  }
  .player-link {
    background: none;
    border: none;
    padding: 0;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: #428bca;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
  }
  .player-link:hover .p-name {
    text-decoration: underline;
    color: #6ab0f3;
  }
  .p-badge,
  .p-badge-empty {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: #333;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    flex-shrink: 0;
    display: inline-block;
  }
  .me-tag {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 2px;
    background: #2e5f44;
    color: #a7ffeb;
    letter-spacing: 0.3px;
  }
  .col-lvl {
    width: 72px;
    text-align: center;
  }
  .lvl-pill {
    display: inline-block;
    min-width: 28px;
    padding: 2px 6px;
    border-radius: 10px;
    background: rgba(77, 182, 172, 0.16);
    border: 1px solid rgba(77, 182, 172, 0.45);
    color: #a7ffeb;
    font-size: 11px;
    font-weight: 600;
    text-align: center;
  }
  .lvl-pill.power {
    background: rgba(197, 68, 68, 0.18);
    border-color: rgba(197, 68, 68, 0.5);
    color: #ff9a9a;
  }
  .col-score {
    text-align: right;
    color: #ddd;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .score-short {
    margin-left: 5px;
    font-size: 11px;
    color: #888;
  }

  .pager {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-top: 16px;
    flex-wrap: wrap;
  }
  .pg-btn {
    min-width: 30px;
    height: 28px;
    padding: 0 8px;
    border: 1px solid #3c3c3c;
    border-radius: 2px;
    background: #2b2b2b;
    color: #bbb;
    font-size: 12px;
    cursor: pointer;
  }
  .pg-btn:hover:not(:disabled) {
    background: #3a3a3a;
    color: #fff;
  }
  .pg-btn.active {
    background: #3f51b5;
    border-color: #3f51b5;
    color: #fff;
  }
  .pg-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .pg-info {
    margin-left: auto;
    font-size: 12px;
    color: #888;
  }

  .state-msg {
    padding: 28px 0;
    text-align: center;
    color: #888;
    font-size: 13px;
  }
  .state-msg.err {
    color: #e79da7;
  }
  .md-btn {
    padding: 6px 12px;
    border: none;
    border-radius: 2px;
    background: #3a3a3a;
    color: #ddd;
    font-size: 12px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    cursor: pointer;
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
</style>
