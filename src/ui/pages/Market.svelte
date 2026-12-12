<script lang="ts">
  import { session } from '../../lib/state/session.svelte';
  import { resourceColor, resourceTier, fmtNum, fmtShort, fmtDate } from '../../lib/game/format';
  import PageBar from './PageBar.svelte';
  import { fmtPrice, fmtCredits, jumpToRoom, RESOURCE_LABELS, resourceSortRank } from './helpers';

  type Tab = 'orders' | 'my' | 'history';

  interface IndexEntry {
    _id: string;
    count: number;
    buying?: number;
    selling?: number;
  }

  interface MarketOrder {
    _id: string;
    type: 'buy' | 'sell';
    resourceType: string;
    price: number;
    amount: number;
    remainingAmount: number;
    totalAmount?: number;
    roomName?: string;
    created?: number;
    createdTimestamp?: number;
    active?: boolean;
    shard?: string | null;
  }

  interface MarketStat {
    _id?: string;
    resourceType?: string;
    date: string;
    transactions: number;
    volume: number;
    avgPrice: number;
    stddevPrice: number;
  }

  interface MoneyEntry {
    _id?: string;
    date?: string | number;
    tick?: number;
    type: string;
    change: number;
    balance: number;
    market?: {
      resourceType?: string;
      roomName?: string;
      targetRoomName?: string;
      price?: number;
      amount?: number;
      npc?: boolean;
      order?: {
        type?: string;
        resourceType?: string;
        price?: number;
        totalAmount?: number;
        remainingAmount?: number;
        roomName?: string;
      };
      changeOrderPrice?: {
        orderId?: string;
        oldPrice?: number;
        newPrice?: number;
      };
      extendOrder?: {
        orderId?: string;
        addAmount?: number;
      };
    };
  }

  let tab = $state<Tab>('orders');
  let activeShard = $state<string | null>(session.shard);

  // Orders tab state
  let indexList = $state<IndexEntry[]>([]);
  let indexLoading = $state(false);
  let indexError = $state('');
  let filterText = $state('');
  let selectedResource = $state<string | null>(null);

  let ordersLoading = $state(false);
  let ordersError = $state('');
  let sellOrders = $state<MarketOrder[]>([]);
  let buyOrders = $state<MarketOrder[]>([]);
  let stats = $state<MarketStat[]>([]);
  let hoverIdx = $state<number | null>(null);

  // My orders tab state
  let myOrders = $state<MarketOrder[]>([]);
  let myLoading = $state(false);
  let myError = $state('');
  let showOnlyActive = $state(false);

  // Credits history state
  let histPage = $state(0);
  let histList = $state<MoneyEntry[]>([]);
  let histHasMore = $state(false);
  let histLoading = $state(false);
  let histError = $state('');

  let indexSeq = 0;
  let resourceSeq = 0;

  let filteredIndex = $derived.by(() => {
    const q = filterText.trim().toLowerCase();
    const sorted = [...indexList].sort((a, b) => {
      const ra = resourceSortRank(a._id);
      const rb = resourceSortRank(b._id);
      if (ra !== rb) return ra - rb;
      return a._id.localeCompare(b._id);
    });
    if (!q) return sorted;
    return sorted.filter((r) => {
      const lbl = (RESOURCE_LABELS[r._id] || '').toLowerCase();
      const tier = (resourceTier(r._id) || '').toLowerCase();
      return r._id.toLowerCase().includes(q) || lbl.includes(q) || (tier && tier === q);
    });
  });

  let filteredMyOrders = $derived(showOnlyActive ? myOrders.filter((o) => o.active !== false) : myOrders);

  let lowestSell = $derived(sellOrders.length ? sellOrders[0].price : null);
  let highestBuy = $derived(buyOrders.length ? buyOrders[0].price : null);
  let recentVolume = $derived(stats.reduce((s, d) => s + (d.volume || 0), 0));
  let latestAvg = $derived(stats.length ? stats[stats.length - 1].avgPrice : null);

  async function loadIndex() {
    if (!session.api) return;
    const seq = ++indexSeq;
    indexLoading = true;
    indexError = '';
    try {
      const res = await session.api.marketOrdersIndex(activeShard ?? undefined);
      if (seq !== indexSeq) return;
      const list: IndexEntry[] = Array.isArray(res?.list) ? res.list : [];
      indexList = list;
      if (list.length > 0) {
        if (!selectedResource || !list.some((x) => x._id === selectedResource)) {
          const preferred = list.find((x) => x._id === 'energy') || list[0];
          selectedResource = preferred._id;
        }
      } else {
        selectedResource = null;
        sellOrders = [];
        buyOrders = [];
        stats = [];
      }
    } catch (e: any) {
      if (seq !== indexSeq) return;
      indexList = [];
      indexError = e?.message || 'Market index unavailable on this server';
    } finally {
      if (seq === indexSeq) indexLoading = false;
    }
  }

  async function loadResource(resourceType: string) {
    if (!session.api) return;
    const seq = ++resourceSeq;
    ordersLoading = true;
    ordersError = '';
    hoverIdx = null;
    try {
      const [ordersRes, statsRes] = await Promise.all([
        session.api.marketOrders(resourceType, activeShard ?? undefined),
        session.api.marketStats(resourceType, activeShard ?? undefined).catch(() => ({ stats: [] })),
      ]);
      if (seq !== resourceSeq) return;
      const raw: MarketOrder[] = Array.isArray(ordersRes?.list) ? ordersRes.list : [];
      sellOrders = raw.filter((o) => o.type === 'sell').sort((a, b) => a.price - b.price);
      buyOrders = raw.filter((o) => o.type === 'buy').sort((a, b) => b.price - a.price);
      const rawStats: MarketStat[] = Array.isArray(statsRes?.stats) ? statsRes.stats : [];
      stats = [...rawStats].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    } catch (e: any) {
      if (seq !== resourceSeq) return;
      ordersError = e?.message || 'Failed to load orders';
      sellOrders = [];
      buyOrders = [];
      stats = [];
    } finally {
      if (seq === resourceSeq) ordersLoading = false;
    }
  }

  async function loadMyOrders() {
    if (!session.api) return;
    myLoading = true;
    myError = '';
    try {
      const res = await session.api.marketMyOrders();
      const out: MarketOrder[] = [];
      if (res?.shards && typeof res.shards === 'object') {
        for (const [sh, arr] of Object.entries(res.shards)) {
          if (!Array.isArray(arr)) continue;
          for (const o of arr) out.push({ ...(o as MarketOrder), shard: sh });
        }
      } else if (Array.isArray(res?.list)) {
        for (const o of res.list) out.push({ ...(o as MarketOrder), shard: session.shard });
      }
      out.sort((a, b) => (b.active === false ? 0 : 1) - (a.active === false ? 0 : 1) || (b.created || 0) - (a.created || 0));
      myOrders = out;
    } catch (e: any) {
      myOrders = [];
      myError = e?.message || 'Unable to load your market orders';
    } finally {
      myLoading = false;
    }
  }

  async function loadHistory(page: number) {
    if (!session.api) return;
    histLoading = true;
    histError = '';
    try {
      const res = await session.api.moneyHistory(page);
      histPage = Number(res?.page ?? page);
      histList = Array.isArray(res?.list) ? res.list : [];
      histHasMore = Boolean(res?.hasMore);
    } catch (e: any) {
      histList = [];
      histHasMore = false;
      histError = e?.message || 'Unable to load credits history';
    } finally {
      histLoading = false;
    }
  }

  // Trigger loads reactively
  $effect(() => {
    void activeShard;
    if (tab === 'orders') loadIndex();
  });

  $effect(() => {
    const r = selectedResource;
    void activeShard;
    if (tab === 'orders' && r) loadResource(r);
  });

  $effect(() => {
    if (tab === 'my') loadMyOrders();
    if (tab === 'history') loadHistory(histPage);
  });

  function refreshCurrent() {
    if (tab === 'orders') {
      loadIndex().then(() => {
        if (selectedResource) loadResource(selectedResource);
      });
    } else if (tab === 'my') {
      loadMyOrders();
    } else {
      loadHistory(histPage);
    }
  }

  // Price history SVG geometry
  let chart = $derived.by(() => {
    if (stats.length === 0) return null;
    const W = 680;
    const H = 175;
    const padL = 56;
    const padR = 16;
    const padT = 14;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;

    for (const s of stats) {
      const lo = Math.max(0, (s.avgPrice || 0) - (s.stddevPrice || 0));
      const hi = (s.avgPrice || 0) + (s.stddevPrice || 0);
      if (lo < minP) minP = lo;
      if (hi > maxP) maxP = hi;
      if ((s.volume || 0) > maxVol) maxVol = s.volume || 0;
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return null;
    if (maxP === minP) {
      minP = Math.max(0, minP * 0.9);
      maxP = maxP > 0 ? maxP * 1.1 : 1;
    } else {
      const span = maxP - minP;
      minP = Math.max(0, minP - span * 0.08);
      maxP = maxP + span * 0.08;
    }

    const xAt = (i: number) => (stats.length === 1 ? padL + plotW / 2 : padL + (i / (stats.length - 1)) * plotW);
    const yAt = (v: number) => padT + plotH * (1 - (v - minP) / (maxP - minP));

    const pts = stats.map((s, i) => {
      const x = xAt(i);
      const y = yAt(s.avgPrice || 0);
      const yHi = yAt((s.avgPrice || 0) + (s.stddevPrice || 0));
      const yLo = yAt(Math.max(0, (s.avgPrice || 0) - (s.stddevPrice || 0)));
      const volH = maxVol > 0 ? ((s.volume || 0) / maxVol) * (plotH * 0.35) : 0;
      return { x, y, yHi, yLo, volH, stat: s };
    });

    const avgLine = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const bandTop = pts.map((p) => `${p.x.toFixed(1)},${p.yHi.toFixed(1)}`).join(' L ');
    const bandBot = [...pts]
      .reverse()
      .map((p) => `${p.x.toFixed(1)},${p.yLo.toFixed(1)}`)
      .join(' L ');
    const bandPath = pts.length > 1 ? `M ${bandTop} L ${bandBot} Z` : '';
    const barW = Math.max(4, Math.min(22, (plotW / Math.max(1, stats.length)) * 0.52));

    const yTicks = [maxP, (maxP + minP) / 2, minP].map((v) => ({ v, y: yAt(v) }));

    return { W, H, padL, padR, padT, padB, plotH, baseY: padT + plotH, pts, avgLine, bandPath, barW, yTicks };
  });

  function prettyMoneyType(t: string): string {
    if (t === 'market.sell') return 'Sell';
    if (t === 'market.buy') return 'Buy';
    if (t === 'market.fee') return 'Fee';
    return t;
  }
</script>

<div class="page">
  <PageBar title="Market" subtitle="Credits: {fmtCredits(session.user?.money ?? 0)}">
    {#snippet actions()}
      {#if session.shards.length > 0 && tab === 'orders'}
        <select class="ui-select" bind:value={activeShard} aria-label="Shard">
          {#each session.shards as s}
            <option value={s.name}>{s.name}</option>
          {/each}
        </select>
      {/if}
      <button class="ui-ghost-btn" onclick={refreshCurrent}>↻ Refresh</button>
    {/snippet}
  </PageBar>

  <div class="subtabs">
    <button class:active={tab === 'orders'} onclick={() => (tab = 'orders')}>Orders</button>
    <button class:active={tab === 'my'} onclick={() => (tab = 'my')}>
      My Orders
      {#if myOrders.length > 0}<span class="tab-count">{myOrders.length}</span>{/if}
    </button>
    <button class:active={tab === 'history'} onclick={() => (tab = 'history')}>Credits History</button>
  </div>

  {#if tab === 'orders'}
    <div class="orders-layout">
      <!-- Resource Sidebar -->
      <aside class="res-sidebar">
        <div class="res-search">
          <input type="search" placeholder="Filter resources…" bind:value={filterText} />
        </div>
        <div class="res-list">
          {#if indexLoading && indexList.length === 0}
            <div class="sidebar-empty">Loading resources…</div>
          {:else if indexError}
            <div class="sidebar-empty err">{indexError}</div>
          {:else if filteredIndex.length === 0}
            <div class="sidebar-empty">
              {indexList.length === 0 ? 'No active orders on this server.' : 'No matching resources.'}
            </div>
          {:else}
            {#each filteredIndex as item (item._id)}
              {@const tier = resourceTier(item._id)}
              <button
                class="res-item"
                class:active={selectedResource === item._id}
                onclick={() => (selectedResource = item._id)}
              >
                <span class="res-dot" style="background: {resourceColor(item._id)}"></span>
                <span class="res-text">
                  <span class="res-code">
                    {item._id}
                    {#if tier}
                      <span class="res-tier tier-{tier.toLowerCase()}">{tier}</span>
                    {/if}
                  </span>
                  {#if RESOURCE_LABELS[item._id]}
                    <span class="res-name">{RESOURCE_LABELS[item._id]}</span>
                  {/if}
                </span>
                <span class="res-counts" title="Selling / Buying orders">
                  {#if item.selling !== undefined && item.buying !== undefined}
                    <span class="c-sell">{item.selling}</span>/<span class="c-buy">{item.buying}</span>
                  {:else}
                    <span>{item.count}</span>
                  {/if}
                </span>
              </button>
            {/each}
          {/if}
        </div>
      </aside>

      <!-- Resource Details -->
      <main class="res-main">
        {#if !selectedResource}
          <div class="empty-state">
            <div class="empty-title">
              {indexLoading ? 'Loading market…' : 'No active market orders'}
            </div>
            <div class="empty-sub">
              {#if indexError}
                {indexError}
              {:else if indexList.length === 0}
                This server currently has no active buy or sell orders on the market. Orders placed via
                <code>Game.market.createOrder()</code> will appear here.
              {:else}
                Select a resource from the left sidebar to inspect live orders and price history.
              {/if}
            </div>
          </div>
        {:else}
          <div class="res-header">
            <div class="res-title-wrap">
              <span class="res-dot lg" style="background: {resourceColor(selectedResource)}"></span>
              <div>
                <div class="res-heading">
                  <span class="mono">{selectedResource}</span>
                  {#if RESOURCE_LABELS[selectedResource]}
                    <span class="res-full">{RESOURCE_LABELS[selectedResource]}</span>
                  {/if}
                </div>
                <div class="res-sub">
                  {sellOrders.length} sell · {buyOrders.length} buy orders
                  {#if activeShard}· {activeShard}{/if}
                </div>
              </div>
            </div>

            <div class="kpi-strip">
              <div class="kpi">
                <span class="kpi-lbl">Lowest Sell</span>
                <span class="kpi-val sell">{lowestSell !== null ? fmtPrice(lowestSell) : '—'}</span>
              </div>
              <div class="kpi">
                <span class="kpi-lbl">Highest Buy</span>
                <span class="kpi-val buy">{highestBuy !== null ? fmtPrice(highestBuy) : '—'}</span>
              </div>
              <div class="kpi">
                <span class="kpi-lbl">Last Avg Price</span>
                <span class="kpi-val">{latestAvg !== null ? fmtPrice(latestAvg) : '—'}</span>
              </div>
              <div class="kpi">
                <span class="kpi-lbl">14d Volume</span>
                <span class="kpi-val amber">{recentVolume > 0 ? fmtShort(recentVolume) : '—'}</span>
              </div>
            </div>
          </div>

          {#if ordersError}
            <div class="banner warn">{ordersError}</div>
          {/if}

          <!-- Price History SVG Chart -->
          <section class="card chart-card">
            <div class="card-head-row">
              <h3>Price & Volume History</h3>
              {#if hoverIdx !== null && stats[hoverIdx]}
                {@const hs = stats[hoverIdx]}
                <div class="chart-tooltip">
                  <span class="amber">{hs.date}</span>
                  <span>Avg: <b>{fmtPrice(hs.avgPrice)}</b></span>
                  <span>±{fmtPrice(hs.stddevPrice)}</span>
                  <span>Vol: <b>{fmtNum(hs.volume)}</b></span>
                  <span>({fmtNum(hs.transactions)} tx)</span>
                </div>
              {:else if stats.length > 0}
                <div class="chart-legend">
                  <span class="leg"><i class="sw-line"></i>Avg price</span>
                  <span class="leg"><i class="sw-band"></i>±1 stddev</span>
                  <span class="leg"><i class="sw-vol"></i>Volume</span>
                </div>
              {/if}
            </div>

            {#if chart}
              <svg
                viewBox="0 0 {chart.W} {chart.H}"
                class="price-svg"
                role="img"
                aria-label="Market price history"
                onmouseleave={() => (hoverIdx = null)}
              >
                {#each chart.yTicks as tk}
                  <line
                    x1={chart.padL}
                    y1={tk.y}
                    x2={chart.W - chart.padR}
                    y2={tk.y}
                    stroke="rgba(236,239,255,0.07)"
                    stroke-dasharray="3,3"
                  />
                  <text x={chart.padL - 8} y={tk.y + 3.5} text-anchor="end" class="svg-lbl">
                    {fmtPrice(tk.v)}
                  </text>
                {/each}

                <!-- Volume bars -->
                {#each chart.pts as p}
                  {#if p.volH > 0}
                    <rect
                      x={p.x - chart.barW / 2}
                      y={chart.baseY - p.volH}
                      width={chart.barW}
                      height={p.volH}
                      rx="1"
                      fill="rgba(255, 209, 128, 0.22)"
                    />
                  {/if}
                {/each}

                <!-- Stddev band -->
                {#if chart.bandPath}
                  <path d={chart.bandPath} fill="rgba(89, 115, 255, 0.16)" />
                {/if}

                <!-- Avg price line -->
                <polyline
                  points={chart.avgLine}
                  fill="none"
                  stroke="#5973FF"
                  stroke-width="2"
                  stroke-linejoin="round"
                  stroke-linecap="round"
                />

                <!-- Interactive hover points -->
                {#each chart.pts as p, i}
                  {#if hoverIdx === i}
                    <line x1={p.x} y1={chart.padT} x2={p.x} y2={chart.baseY} stroke="rgba(236,239,255,0.22)" stroke-width="1" />
                  {/if}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={hoverIdx === i ? 4.5 : 2.6}
                    fill={hoverIdx === i ? '#FFD180' : '#5973FF'}
                    stroke="#191B21"
                    stroke-width="1"
                  />
                  <rect
                    x={p.x - Math.max(12, chart.barW)}
                    y={chart.padT}
                    width={Math.max(24, chart.barW * 2)}
                    height={chart.plotH}
                    fill="transparent"
                    role="presentation"
                    onmouseenter={() => (hoverIdx = i)}
                  />
                {/each}

                <!-- Date labels (first, middle, last) -->
                {#each [0, Math.floor((chart.pts.length - 1) / 2), chart.pts.length - 1] as idx, pos}
                  {#if chart.pts[idx] && (pos === 0 || (pos === 1 && chart.pts.length > 2) || (pos === 2 && chart.pts.length > 1))}
                    <text
                      x={chart.pts[idx].x}
                      y={chart.H - 6}
                      text-anchor={pos === 0 ? 'start' : pos === 2 ? 'end' : 'middle'}
                      class="svg-lbl"
                    >
                      {chart.pts[idx].stat.date}
                    </text>
                  {/if}
                {/each}
              </svg>
            {:else}
              <div class="chart-empty">No historical trade statistics recorded for {selectedResource}.</div>
            {/if}
          </section>

          <!-- Split Sell / Buy Order Tables -->
          <div class="order-books">
            <section class="card book-card">
              <div class="card-head-row">
                <h3 class="sell-h">Sell Orders <span class="cnt">({sellOrders.length})</span></h3>
                <span class="sort-hint">Lowest price first</span>
              </div>
              {#if ordersLoading && sellOrders.length === 0}
                <div class="table-empty">Loading…</div>
              {:else if sellOrders.length === 0}
                <div class="table-empty">No active sell orders.</div>
              {:else}
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Price</th>
                        <th class="num">Remaining / Avail</th>
                        <th>Room</th>
                        <th class="num">Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each sellOrders as o (o._id)}
                        <tr>
                          <td class="mono sell-price">{fmtPrice(o.price)}</td>
                          <td class="num mono">
                            <span class="bright">{fmtNum(o.remainingAmount)}</span>
                            <span class="dim"> / {fmtNum(o.amount)}</span>
                          </td>
                          <td>
                            {#if o.roomName}
                              <button class="room-link" onclick={() => jumpToRoom(o.roomName!, activeShard)}>
                                {o.roomName}
                              </button>
                            {:else}
                              <span class="dim">Intershard</span>
                            {/if}
                          </td>
                          <td class="num mono dim">{o.created ? fmtNum(o.created) : '—'}</td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            </section>

            <section class="card book-card">
              <div class="card-head-row">
                <h3 class="buy-h">Buy Orders <span class="cnt">({buyOrders.length})</span></h3>
                <span class="sort-hint">Highest price first</span>
              </div>
              {#if ordersLoading && buyOrders.length === 0}
                <div class="table-empty">Loading…</div>
              {:else if buyOrders.length === 0}
                <div class="table-empty">No active buy orders.</div>
              {:else}
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Price</th>
                        <th class="num">Remaining / Avail</th>
                        <th>Room</th>
                        <th class="num">Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each buyOrders as o (o._id)}
                        <tr>
                          <td class="mono buy-price">{fmtPrice(o.price)}</td>
                          <td class="num mono">
                            <span class="bright">{fmtNum(o.remainingAmount)}</span>
                            <span class="dim"> / {fmtNum(o.amount)}</span>
                          </td>
                          <td>
                            {#if o.roomName}
                              <button class="room-link" onclick={() => jumpToRoom(o.roomName!, activeShard)}>
                                {o.roomName}
                              </button>
                            {:else}
                              <span class="dim">Intershard</span>
                            {/if}
                          </td>
                          <td class="num mono dim">{o.created ? fmtNum(o.created) : '—'}</td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            </section>
          </div>
        {/if}
      </main>
    </div>
  {:else if tab === 'my'}
    <div class="scroll-pane">
      <div class="pane-container">
        <div class="pane-toolbar">
          <div class="pane-info">
            Showing <b>{filteredMyOrders.length}</b> of {myOrders.length} orders
          </div>
          <label class="toggle-inline">
            <input type="checkbox" bind:checked={showOnlyActive} />
            <span>Active orders only</span>
          </label>
        </div>

        {#if myError}
          <div class="banner warn">{myError}</div>
        {/if}

        <section class="card">
          {#if myLoading && myOrders.length === 0}
            <div class="table-empty">Loading your orders…</div>
          {:else if filteredMyOrders.length === 0}
            <div class="empty-state compact">
              <div class="empty-title">No orders found</div>
              <div class="empty-sub">
                {myOrders.length > 0
                  ? 'All your orders are currently inactive. Uncheck "Active orders only" to view them.'
                  : 'You have not created any market orders yet.'}
              </div>
            </div>
          {:else}
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Type</th>
                    <th>Resource</th>
                    <th class="num">Price</th>
                    <th class="num">Remaining / Avail</th>
                    <th>Room</th>
                    {#if session.shards.length > 0}<th>Shard</th>{/if}
                    <th class="num">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {#each filteredMyOrders as o (o._id)}
                    <tr class:inactive-row={o.active === false}>
                      <td>
                        <span class="status-chip" class:active={o.active !== false}>
                          {o.active !== false ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td>
                        <span class="type-chip" class:sell={o.type === 'sell'} class:buy={o.type === 'buy'}>
                          {o.type.toUpperCase()}
                        </span>
                      </td>
                      <td>
                        <span class="res-cell">
                          <span class="res-dot" style="background: {resourceColor(o.resourceType)}"></span>
                          <span class="mono bright">{o.resourceType}</span>
                        </span>
                      </td>
                      <td class="num mono">{fmtPrice(o.price)}</td>
                      <td class="num mono">
                        <span class="bright">{fmtNum(o.remainingAmount)}</span>
                        <span class="dim"> / {fmtNum(o.amount)}</span>
                      </td>
                      <td>
                        {#if o.roomName}
                          <button class="room-link" onclick={() => jumpToRoom(o.roomName!, o.shard)}>
                            {o.roomName}
                          </button>
                        {:else}
                          <span class="dim">Intershard</span>
                        {/if}
                      </td>
                      {#if session.shards.length > 0}
                        <td class="dim">{o.shard ?? '—'}</td>
                      {/if}
                      <td class="num mono dim">{o.created ? fmtNum(o.created) : '—'}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </section>
      </div>
    </div>
  {:else}
    <!-- Credits History Tab -->
    <div class="scroll-pane">
      <div class="pane-container">
        <div class="pane-toolbar">
          <div class="pane-info">
            Current balance: <b class="amber">{fmtCredits(session.user?.money ?? 0)}</b> credits · Page {histPage + 1}
          </div>
          <div class="pager">
            <button class="ui-ghost-btn small" disabled={histLoading || histPage <= 0} onclick={() => loadHistory(histPage - 1)}>
              ← Previous
            </button>
            <button class="ui-ghost-btn small" disabled={histLoading || !histHasMore} onclick={() => loadHistory(histPage + 1)}>
              Next →
            </button>
          </div>
        </div>

        {#if histError}
          <div class="banner warn">{histError}</div>
        {/if}

        <section class="card">
          {#if histLoading && histList.length === 0}
            <div class="table-empty">Loading credits history…</div>
          {:else if histList.length === 0}
            <div class="empty-state compact">
              <div class="empty-title">No credit transactions yet</div>
              <div class="empty-sub">Market sales, purchases, and order fees will be listed here.</div>
            </div>
          {:else}
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th class="num">Change</th>
                    <th class="num">Balance</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {#each histList as row, i (row._id ?? `${row.date}-${i}`)}
                    <tr>
                      <td class="dim nowrap">{fmtDate(row.date)}</td>
                      <td>
                        <span
                          class="type-chip"
                          class:buy={row.type === 'market.sell'}
                          class:sell={row.type === 'market.buy'}
                          class:fee={row.type === 'market.fee'}
                        >
                          {prettyMoneyType(row.type)}
                        </span>
                      </td>
                      <td class="num mono" class:pos={row.change > 0} class:neg={row.change < 0}>
                        {fmtCredits(row.change, true)}
                      </td>
                      <td class="num mono bright">{fmtCredits(row.balance)}</td>
                      <td class="details-cell">
                        {#if row.market?.resourceType}
                          <span class="res-cell inline">
                            <span class="res-dot" style="background: {resourceColor(row.market.resourceType)}"></span>
                            <span class="mono bright">{row.market.resourceType}</span>
                          </span>
                          {#if row.market.amount !== undefined}
                            <span class="dim">× {fmtNum(row.market.amount)}</span>
                          {/if}
                          {#if row.market.price !== undefined}
                            <span class="dim">@ {fmtPrice(row.market.price)}</span>
                          {/if}
                          {#if row.market.roomName}
                            <button class="room-link" onclick={() => jumpToRoom(row.market!.roomName!)}>
                              {row.market.roomName}
                            </button>
                          {/if}
                          {#if row.market.targetRoomName}
                            <span class="dim">→</span>
                            <button class="room-link" onclick={() => jumpToRoom(row.market!.targetRoomName!)}>
                              {row.market.targetRoomName}
                            </button>
                          {/if}
                          {#if row.market.npc}
                            <span class="npc-tag">NPC</span>
                          {/if}
                        {:else if row.market?.order}
                          {@const mo = row.market.order}
                          <span class="dim">Order {mo.type ?? ''}</span>
                          {#if mo.resourceType}
                            <span class="res-cell inline">
                              <span class="res-dot" style="background: {resourceColor(mo.resourceType)}"></span>
                              <span class="mono bright">{mo.resourceType}</span>
                            </span>
                          {/if}
                          {#if mo.price !== undefined}<span class="dim">@ {fmtPrice(mo.price)}</span>{/if}
                          {#if mo.roomName}
                            <button class="room-link" onclick={() => jumpToRoom(mo.roomName!)}>{mo.roomName}</button>
                          {/if}
                        {:else if row.market?.changeOrderPrice}
                          <span class="dim">
                            Price change: {fmtPrice(row.market.changeOrderPrice.oldPrice)} →
                            {fmtPrice(row.market.changeOrderPrice.newPrice)}
                          </span>
                        {:else if row.market?.extendOrder}
                          <span class="dim">Extend order +{fmtNum(row.market.extendOrder.addAmount)}</span>
                        {:else}
                          <span class="dim">—</span>
                        {/if}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </section>
      </div>
    </div>
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .subtabs {
    flex: 0 0 auto;
    display: flex;
    gap: 4px;
    padding: 0 24px;
    background: rgba(19, 20, 22, 0.7);
    border-bottom: 1px solid rgba(236, 239, 255, 0.08);
  }
  .subtabs button {
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    padding: 11px 16px;
    color: var(--ui-text-60);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    transition: color 0.15s, border-color 0.15s;
  }
  .subtabs button:hover {
    color: var(--ui-text);
  }
  .subtabs button.active {
    color: var(--amber);
    border-bottom-color: var(--amber);
  }
  .tab-count {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 9px;
    background: rgba(236, 239, 255, 0.1);
    color: var(--ui-text-80);
  }

  .orders-layout {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .res-sidebar {
    width: 248px;
    flex: 0 0 248px;
    background: rgba(19, 20, 22, 0.65);
    border-right: 1px solid rgba(236, 239, 255, 0.07);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .res-search {
    padding: 12px;
    border-bottom: 1px solid rgba(236, 239, 255, 0.06);
  }
  .res-search input {
    width: 100%;
    height: 32px;
    background: #17191f;
    border: 1px solid rgba(236, 239, 255, 0.12);
    border-radius: 3px;
    padding: 0 10px;
    color: var(--ui-text);
    font-size: 12px;
  }
  .res-search input:focus {
    border-color: var(--ui-accent);
    box-shadow: none;
  }
  .res-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sidebar-empty {
    padding: 20px 12px;
    text-align: center;
    font-size: 12px;
    color: var(--ui-text-40);
  }
  .sidebar-empty.err {
    color: var(--ui-warning);
  }
  .res-item {
    width: 100%;
    text-align: left;
    background: none;
    border: 1px solid transparent;
    border-radius: 3px;
    padding: 8px 10px;
    display: flex;
    align-items: center;
    gap: 9px;
    cursor: pointer;
    color: var(--ui-text-80);
    transition: background 0.15s, border-color 0.15s;
  }
  .res-item:hover {
    background: rgba(236, 239, 255, 0.05);
  }
  .res-item.active {
    background: rgba(89, 115, 255, 0.15);
    border-color: rgba(89, 115, 255, 0.45);
    color: var(--ui-text);
  }
  .res-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.5);
  }
  .res-dot.lg {
    width: 14px;
    height: 14px;
  }
  .res-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .res-code {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 600;
  }
  .res-tier {
    font-family: var(--font);
    font-size: 9px;
    font-weight: 700;
    line-height: 1;
    padding: 1px 4px;
    border-radius: 2px;
  }
  .res-tier.tier-t3 {
    background: rgba(255, 123, 123, 0.2);
    color: #ff9e9e;
  }
  .res-tier.tier-t2 {
    background: rgba(121, 134, 203, 0.22);
    color: #9fa8da;
  }
  .res-tier.tier-t1 {
    background: rgba(255, 255, 255, 0.08);
    color: #999;
  }
  .res-name {
    font-size: 10px;
    color: var(--ui-text-40);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .res-counts {
    font-size: 11px;
    font-family: var(--font-mono);
    color: var(--ui-text-40);
    flex-shrink: 0;
  }
  .c-sell {
    color: #ff9a9e;
  }
  .c-buy {
    color: #80d47b;
  }

  .res-main {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 20px 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .res-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .res-title-wrap {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .res-heading {
    display: flex;
    align-items: baseline;
    gap: 10px;
    font-size: 20px;
    font-weight: 600;
    color: var(--ui-text);
  }
  .res-full {
    font-size: 14px;
    font-weight: 400;
    color: var(--ui-text-60);
  }
  .res-sub {
    font-size: 12px;
    color: var(--ui-text-40);
    margin-top: 2px;
  }
  .kpi-strip {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
  }
  .kpi {
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.06);
    border-radius: 4px;
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 104px;
  }
  .kpi-lbl {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: var(--ui-text-40);
  }
  .kpi-val {
    font-size: 14px;
    font-family: var(--font-mono);
    font-weight: 600;
    color: var(--ui-text);
  }
  .kpi-val.sell {
    color: #ff8e92;
  }
  .kpi-val.buy {
    color: var(--ui-success);
  }

  .card {
    background: var(--ui-card);
    border: 1px solid rgba(236, 239, 255, 0.06);
    border-radius: 4px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card-head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .sell-h {
    color: #ff8e92;
  }
  .buy-h {
    color: var(--ui-success);
  }
  .cnt {
    font-weight: 400;
    font-size: 12px;
    color: var(--ui-text-40);
  }
  .sort-hint {
    font-size: 11px;
    color: var(--ui-text-40);
  }

  /* Chart */
  .price-svg {
    width: 100%;
    height: 175px;
    display: block;
    background: rgba(15, 16, 18, 0.35);
    border-radius: 3px;
  }
  .svg-lbl {
    font-size: 10px;
    fill: rgba(236, 239, 255, 0.45);
    font-family: var(--font-mono);
  }
  .chart-tooltip {
    display: flex;
    gap: 10px;
    font-size: 11px;
    color: var(--ui-text-80);
    font-family: var(--font-mono);
    flex-wrap: wrap;
  }
  .chart-legend {
    display: flex;
    gap: 12px;
    font-size: 11px;
    color: var(--ui-text-40);
  }
  .leg {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .sw-line {
    display: inline-block;
    width: 12px;
    height: 2px;
    background: #5973ff;
  }
  .sw-band {
    display: inline-block;
    width: 10px;
    height: 8px;
    background: rgba(89, 115, 255, 0.25);
  }
  .sw-vol {
    display: inline-block;
    width: 8px;
    height: 8px;
    background: rgba(255, 209, 128, 0.35);
  }
  .chart-empty {
    padding: 26px 12px;
    text-align: center;
    color: var(--ui-text-40);
    font-size: 12px;
    background: rgba(15, 16, 18, 0.3);
    border-radius: 3px;
  }

  /* Tables */
  .order-books {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
    gap: 16px;
    align-items: start;
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  th {
    text-align: left;
    padding: 7px 10px;
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: var(--ui-text-40);
    border-bottom: 1px solid rgba(236, 239, 255, 0.08);
    font-weight: 600;
  }
  td {
    padding: 8px 10px;
    border-bottom: 1px solid rgba(236, 239, 255, 0.04);
    color: var(--ui-text-80);
  }
  tbody tr:hover {
    background: rgba(236, 239, 255, 0.03);
  }
  .inactive-row {
    opacity: 0.55;
  }
  .num {
    text-align: right;
  }
  .nowrap {
    white-space: nowrap;
  }
  .bright {
    color: var(--ui-text);
  }
  .dim {
    color: var(--ui-text-40);
  }
  .sell-price {
    color: #ff8e92;
    font-weight: 600;
  }
  .buy-price {
    color: var(--ui-success);
    font-weight: 600;
  }
  .pos {
    color: var(--ui-success);
    font-weight: 600;
  }
  .neg {
    color: var(--ui-warning);
    font-weight: 600;
  }
  .room-link {
    background: rgba(89, 115, 255, 0.14);
    border: 1px solid rgba(89, 115, 255, 0.25);
    border-radius: 3px;
    padding: 2px 7px;
    color: var(--amber);
    font-family: var(--font-mono);
    font-size: 11px;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
  }
  .room-link:hover {
    background: rgba(89, 115, 255, 0.3);
    border-color: var(--ui-accent);
  }
  .res-cell {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .res-cell.inline {
    margin-right: 4px;
  }
  .details-cell {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .npc-tag {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 3px;
    background: rgba(236, 239, 255, 0.1);
    color: var(--ui-text-60);
  }
  .type-chip,
  .status-chip {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 3px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.4px;
    background: rgba(236, 239, 255, 0.1);
    color: var(--ui-text-60);
  }
  .type-chip.sell {
    background: rgba(255, 115, 120, 0.16);
    color: #ff8e92;
  }
  .type-chip.buy {
    background: rgba(128, 212, 123, 0.16);
    color: var(--ui-success);
  }
  .type-chip.fee {
    background: rgba(255, 209, 128, 0.16);
    color: var(--amber);
  }
  .status-chip.active {
    background: rgba(128, 212, 123, 0.16);
    color: var(--ui-success);
  }

  .table-empty {
    padding: 24px 12px;
    text-align: center;
    color: var(--ui-text-40);
    font-size: 12px;
  }
  .empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 8px;
    padding: 48px 24px;
    color: var(--ui-text-60);
  }
  .empty-state.compact {
    padding: 36px 20px;
  }
  .empty-title {
    font-size: 16px;
    font-weight: 500;
    color: var(--ui-text);
  }
  .empty-sub {
    max-width: 460px;
    font-size: 13px;
    color: var(--ui-text-40);
    line-height: 1.5;
  }
  .empty-sub code {
    font-family: var(--font-mono);
    background: rgba(236, 239, 255, 0.08);
    padding: 1px 5px;
    border-radius: 3px;
    color: var(--amber);
  }

  .scroll-pane {
    flex: 1;
    overflow-y: auto;
    padding: 20px 24px;
  }
  .pane-container {
    max-width: 1160px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .pane-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .pane-info {
    font-size: 13px;
    color: var(--ui-text-60);
  }
  .pager {
    display: flex;
    gap: 8px;
  }
  .toggle-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--ui-text-60);
    cursor: pointer;
  }

  .banner.warn {
    padding: 10px 14px;
    border-radius: 4px;
    font-size: 12px;
    background: rgba(255, 115, 120, 0.12);
    border: 1px solid rgba(255, 115, 120, 0.3);
    color: var(--ui-warning);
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
  .ui-ghost-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.14);
    background: rgba(236, 239, 255, 0.04);
    color: var(--ui-text-80);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .ui-ghost-btn.small {
    height: 30px;
    padding: 0 10px;
  }
  .ui-ghost-btn:hover:not(:disabled) {
    background: rgba(236, 239, 255, 0.1);
  }
  .ui-ghost-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
