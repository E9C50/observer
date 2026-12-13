<script lang="ts">
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { resourceTier, fmtNum, fmtRound, fmtDate } from '../../lib/game/format';
  import { roomToXY } from '../../lib/game/rooms';
  import ResourceBadge from '../aside/ResourceBadge.svelte';
  import { fmtPrice, fmtCredits, jumpToRoom, RESOURCE_LABELS } from './helpers';

  type Tab = 'orders' | 'my' | 'history';
  type SortDir = 'asc' | 'desc';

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

  // Exact official Screeps app-market-all-orders resource lists, hover glows & formula colors
  const ACCOUNT_RESOURCES = [
    { id: 'cpuUnlock', label: 'Cpu Unlock', icon: '/market/cpuUnlock.svg', accent: '#47B165' },
    { id: 'pixel', label: 'Pixel', icon: '/market/pixel.svg', accent: '#FF7378' },
    { id: 'accessKey', label: 'Access Key', icon: '/market/accessKey.svg', accent: '#CCBC30' },
  ];

  const RAW_RESOURCES = ['energy', 'power', 'metal', 'biomass', 'silicon', 'mist', 'ops'];
  const RAW_MINERALS = ['O', 'H', 'Z', 'L', 'U', 'K', 'X'];

  const FACTORY_BARS = ['oxidant', 'reductant', 'zynthium_bar', 'lemergium_bar', 'utrium_bar', 'keanium_bar', 'purifier'];
  const FACTORY_NEUTRAL2 = ['battery', 'ghodium_melt', 'composite', 'crystal', 'liquid'];
  const FACTORY_COMMODITIES: string[][] = [
    ['alloy', 'tube', 'fixtures', 'frame', 'hydraulics', 'machine'],
    ['cell', 'phlegm', 'tissue', 'muscle', 'organoid', 'organism'],
    ['wire', 'switch', 'transistor', 'microchip', 'circuit', 'device'],
    ['condensate', 'concentrate', 'extract', 'spirit', 'emanation', 'essence'],
  ];

  const LAB_BASE = ['OH', 'ZK', 'UL', 'G'];
  const LAB_BOOSTS: string[][] = [
    ['KH', 'KH2O', 'XKH2O', 'KO', 'KHO2', 'XKHO2'],
    ['UH', 'UH2O', 'XUH2O', 'UO', 'UHO2', 'XUHO2'],
    ['LH', 'LH2O', 'XLH2O', 'LO', 'LHO2', 'XLHO2'],
    ['ZH', 'ZH2O', 'XZH2O', 'ZO', 'ZHO2', 'XZHO2'],
    ['GH', 'GH2O', 'XGH2O', 'GO', 'GHO2', 'XGHO2'],
  ];

  // Resources that have a dedicated official animated/glowing `-a.svg` hover/dialog asset
  const HAS_HOVER_SVG = new Set([
    'token', 'cpuUnlock', 'pixel', 'accessKey',
    'energy', 'power', 'metal', 'biomass', 'silicon', 'mist', 'ops',
    'O', 'H', 'Z', 'K', 'U', 'L', 'X',
  ]);

  const FACTORY_PRODUCTION_SET = new Set<string>([
    'battery',
    ...FACTORY_COMMODITIES.flat(),
  ]);
  const LAB_COMPOUND_SET = new Set<string>(LAB_BASE);
  const LAB_TIER_SET = new Set<string>(LAB_BOOSTS.flat());
  const LAB_ALL = new Set([...LAB_BASE, ...LAB_BOOSTS.flat()]);
  const SCALED_80_RESOURCES = new Set(['composite', 'crystal', 'liquid']);

  type OfficialResourceKind = 'token' | 'resource' | 'factory_production' | 'compound' | 'tier';

  function resourceKind(id: string): OfficialResourceKind {
    if (id === 'token') return 'token';
    if (LAB_COMPOUND_SET.has(id)) return 'compound';
    if (LAB_TIER_SET.has(id)) return 'tier';
    if (FACTORY_PRODUCTION_SET.has(id)) return 'factory_production';
    return 'resource';
  }

  function dialogNameColor(id: string): string {
    if (id === 'token') return '#9976F7';
    if (id === 'OH' || id === 'ZK' || id === 'UL') return 'rgba(255, 255, 255, 0.4)';
    if (id === 'G' || id.startsWith('G') || id.startsWith('XG')) return '#FFFFFF';
    if (id.startsWith('K') || id.startsWith('XK')) return '#9976F7';
    if (id.startsWith('U') || id.startsWith('XU')) return '#75D5F5';
    if (id.startsWith('L') || id.startsWith('XL')) return '#6CF0A9';
    if (id.startsWith('Z') || id.startsWith('XZ')) return '#F7D492';
    return 'rgba(255, 255, 255, 0.4)';
  }

  function dialogNameGlow(id: string): string {
    if (id === 'token' || id.startsWith('K') || id.startsWith('XK')) return '0 0 38px rgba(153, 118, 247, 0.4)';
    if (id.startsWith('U') || id.startsWith('XU')) return '0 0 38px rgba(117, 213, 245, 0.4)';
    if (id.startsWith('L') || id.startsWith('XL')) return '0 0 38px rgba(108, 240, 170, 0.4)';
    if (id.startsWith('Z') || id.startsWith('XZ')) return '0 0 38px rgba(247, 212, 146, 0.4)';
    if (id === 'G' || id.startsWith('G') || id.startsWith('XG')) return '0 0 38px rgba(255, 255, 255, 0.4)';
    return '0 0 40px rgba(153, 118, 247, 0.3)';
  }

  // Exact official resource glow / text colors from src2/app/market.module/resource/index.ts
  const RESOURCE_GLOW: Record<string, string> = {
    energy: 'rgba(251, 230, 121, 0.16)',
    power: 'rgba(236, 58, 60, 0.18)',
    metal: 'rgba(149, 111, 92, 0.18)',
    biomass: 'rgba(132, 176, 18, 0.18)',
    silicon: 'rgba(76, 167, 229, 0.18)',
    mist: 'rgba(218, 107, 245, 0.18)',
    ops: 'rgba(236, 58, 60, 0.18)',
    O: 'rgba(151, 151, 151, 0.16)',
    H: 'rgba(151, 151, 151, 0.16)',
    Z: 'rgba(247, 212, 146, 0.16)',
    K: 'rgba(153, 118, 247, 0.18)',
    U: 'rgba(117, 213, 245, 0.16)',
    L: 'rgba(108, 240, 169, 0.16)',
    X: 'rgba(243, 129, 127, 0.18)',
    alloy: 'rgba(149, 111, 92, 0.2)',
    tube: 'rgba(149, 111, 92, 0.2)',
    fixtures: 'rgba(149, 111, 92, 0.2)',
    frame: 'rgba(149, 111, 92, 0.2)',
    hydraulics: 'rgba(149, 111, 92, 0.2)',
    machine: 'rgba(149, 111, 92, 0.2)',
    cell: 'rgba(132, 176, 18, 0.2)',
    phlegm: 'rgba(132, 176, 18, 0.2)',
    tissue: 'rgba(132, 176, 18, 0.2)',
    muscle: 'rgba(132, 176, 18, 0.2)',
    organoid: 'rgba(132, 176, 18, 0.2)',
    organism: 'rgba(132, 176, 18, 0.2)',
    wire: 'rgba(76, 167, 229, 0.2)',
    switch: 'rgba(76, 167, 229, 0.2)',
    transistor: 'rgba(76, 167, 229, 0.2)',
    microchip: 'rgba(76, 167, 229, 0.2)',
    circuit: 'rgba(76, 167, 229, 0.2)',
    device: 'rgba(76, 167, 229, 0.2)',
    condensate: 'rgba(218, 107, 245, 0.2)',
    concentrate: 'rgba(218, 107, 245, 0.2)',
    extract: 'rgba(218, 107, 245, 0.2)',
    spirit: 'rgba(218, 107, 245, 0.2)',
    emanation: 'rgba(218, 107, 245, 0.2)',
    essence: 'rgba(218, 107, 245, 0.2)',
  };

  function labColor(id: string): string {
    if (id === 'OH' || id === 'ZK' || id === 'UL') return '#B4B4B4';
    if (id === 'G' || id.startsWith('G') || id.startsWith('XG')) return '#FFFFFF';
    if (id.startsWith('K') || id.startsWith('XK')) return '#9976F7';
    if (id.startsWith('U') || id.startsWith('XU')) return '#75D5F5';
    if (id.startsWith('L') || id.startsWith('XL')) return '#6CF0A9';
    if (id.startsWith('Z') || id.startsWith('XZ')) return '#F7D492';
    return '#D4D4D4';
  }

  /** Split chemical formula like XUH2O into parts so digits render as official <sub> subscripts. */
  function formulaParts(id: string): { text: string; sub: boolean }[] {
    const out: { text: string; sub: boolean }[] = [];
    for (const ch of id) {
      const isDigit = ch >= '0' && ch <= '9';
      if (out.length && out[out.length - 1].sub === isDigit) {
        out[out.length - 1].text += ch;
      } else {
        out.push({ text: ch, sub: isDigit });
      }
    }
    return out;
  }

  function marketSvg(id: string): string {
    return `/market/${id}.svg`;
  }

  function marketHoverSvg(id: string): string {
    return HAS_HOVER_SVG.has(id) ? `/market/${id}-a.svg` : `/market/${id}.svg`;
  }

  const KNOWN_RESOURCES = new Set<string>([
    ...ACCOUNT_RESOURCES.map((a) => a.id),
    ...RAW_RESOURCES,
    ...RAW_MINERALS,
    ...FACTORY_BARS,
    ...FACTORY_NEUTRAL2,
    ...FACTORY_COMMODITIES.flat(),
    ...LAB_BASE,
    ...LAB_BOOSTS.flat(),
  ]);

  let tab = $state<Tab>('orders');
  let activeShard = $state<string | null>(session.shard);

  // All Orders / Resource Drill-down state
  let indexList = $state<IndexEntry[]>([]);
  let indexLoading = $state(false);
  let indexError = $state('');
  let filterText = $state('');
  let onlyWithOrders = $state(false);
  let selectedResource = $state<string | null>(null);
  let hoveredTile = $state<string | null>(null);

  let ordersLoading = $state(false);
  let ordersError = $state('');
  let sellOrders = $state<MarketOrder[]>([]);
  let buyOrders = $state<MarketOrder[]>([]);
  let stats = $state<MarketStat[]>([]);
  let targetRoom = $state('');

  type OrderSortCol = '_id' | 'price' | 'amount' | 'remainingAmount' | 'roomName' | 'range';
  let sellSort = $state<{ col: OrderSortCol; dir: SortDir }>({ col: 'price', dir: 'asc' });
  let buySort = $state<{ col: OrderSortCol; dir: SortDir }>({ col: 'price', dir: 'desc' });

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

  // Quick Deal modal state (deal against an existing buy/sell order)
  let myRoomsByShard = $state<Record<string, string[]>>({});
  let myRoomsLoaded = $state(false);
  let dealOrder = $state<MarketOrder | null>(null);
  let dealAmount = $state<number>(0);
  let dealRoom = $state<string>('');
  let dealSubmitting = $state(false);
  let dealError = $state('');

  // Quick Create Order modal state
  let createOrderOpen = $state(false);
  let createOrderType = $state<'buy' | 'sell'>('buy');
  let createOrderPrice = $state<string>('');
  let createOrderAmount = $state<number>(1000);
  let createOrderRoom = $state<string>('');
  let createOrderBusy = $state(false);
  let createOrderErr = $state('');

  let indexSeq = 0;
  let resourceSeq = 0;

  // Match official ShardSelectorComponent: only show shard selector when server has > 1 named shards
  let namedShards = $derived(session.shards.filter((s) => Boolean(s.name && s.name.trim())));
  let showShardSelector = $derived(namedShards.length > 1);

  let indexMap = $derived.by(() => {
    const m = new Map<string, IndexEntry>();
    for (const item of indexList) m.set(item._id, item);
    return m;
  });

  let extraResources = $derived.by(() =>
    indexList.map((i) => i._id).filter((id) => !KNOWN_RESOURCES.has(id)),
  );

  let searchQuery = $derived(filterText.trim().toLowerCase());

  function hasOrders(id: string): boolean {
    const e = indexMap.get(id);
    if (!e) return false;
    return (e.count || 0) > 0 || (e.selling || 0) > 0 || (e.buying || 0) > 0;
  }

  function matchesResource(id: string): boolean {
    if (onlyWithOrders && !hasOrders(id)) return false;
    if (!searchQuery) return true;
    const lbl = (RESOURCE_LABELS[id] || '').toLowerCase();
    const tier = (resourceTier(id) || '').toLowerCase();
    return id.toLowerCase().includes(searchQuery) || lbl.includes(searchQuery) || (Boolean(tier) && tier === searchQuery);
  }

  function orderSummary(id: string): { total: number; sell?: number; buy?: number } {
    const e = indexMap.get(id);
    if (!e) return { total: 0 };
    return { total: e.count || 0, sell: e.selling, buy: e.buying };
  }

  function calcRoomRange(sourceRoom?: string, destRoom?: string): number | null {
    const dest = (destRoom || '').trim().toUpperCase();
    if (!sourceRoom || !/^[WE]\d+[NS]\d+$/i.test(dest)) return null;
    return roomLinearDist(sourceRoom, dest);
  }

  function sortOrders(list: MarketOrder[], cfg: { col: OrderSortCol; dir: SortDir }, destRoom: string): MarketOrder[] {
    const mult = cfg.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (cfg.col === '_id') {
        return String(a._id || '').localeCompare(String(b._id || '')) * mult;
      }
      if (cfg.col === 'roomName') {
        return String(a.roomName || '').localeCompare(String(b.roomName || '')) * mult;
      }
      if (cfg.col === 'range') {
        const ra = calcRoomRange(a.roomName, destRoom);
        const rb = calcRoomRange(b.roomName, destRoom);
        if (ra === null && rb === null) return 0;
        if (ra === null) return 1;
        if (rb === null) return -1;
        return (ra - rb) * mult;
      }
      let va = 0;
      let vb = 0;
      if (cfg.col === 'price') {
        va = a.price || 0;
        vb = b.price || 0;
      } else if (cfg.col === 'amount') {
        va = a.amount || 0;
        vb = b.amount || 0;
      } else {
        va = a.remainingAmount || 0;
        vb = b.remainingAmount || 0;
      }
      return (va - vb) * mult;
    });
  }

  let sortedSellOrders = $derived(sortOrders(sellOrders, sellSort, targetRoom));
  let sortedBuyOrders = $derived(sortOrders(buyOrders, buySort, targetRoom));

  let filteredMyOrders = $derived(showOnlyActive ? myOrders.filter((o) => o.active !== false) : myOrders);
  let myOrdersByShard = $derived.by(() => {
    const map = new Map<string, MarketOrder[]>();
    for (const o of filteredMyOrders) {
      const k = o.shard || '';
      const arr = map.get(k);
      if (arr) arr.push(o);
      else map.set(k, [o]);
    }
    return [...map.entries()].map(([shard, orders]) => ({ shard: shard || null, orders }));
  });

  let lowestSell = $derived(sellOrders.length ? Math.min(...sellOrders.map((o) => o.price)) : null);
  let highestBuy = $derived(buyOrders.length ? Math.max(...buyOrders.map((o) => o.price)) : null);
  let latestAvg = $derived(stats.length ? stats[0].avgPrice : null);
  let isIntershardResource = $derived(
    selectedResource === 'cpuUnlock' || selectedResource === 'pixel' || selectedResource === 'accessKey' || selectedResource === 'token',
  );
  let selectedKind = $derived<OfficialResourceKind>(selectedResource ? resourceKind(selectedResource) : 'resource');

  function toggleSort(book: 'sell' | 'buy', col: OrderSortCol) {
    const cur = book === 'sell' ? sellSort : buySort;
    const next: { col: OrderSortCol; dir: SortDir } =
      cur.col === col
        ? { col, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
        : { col, dir: col === 'price' && book === 'sell' ? 'asc' : col === 'range' || col === '_id' || col === 'roomName' ? 'asc' : 'desc' };
    if (book === 'sell') sellSort = next;
    else buySort = next;
  }

  function fmtStatNum(n: number): string {
    return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
  }

  async function loadIndex() {
    if (!session.api) return;
    const seq = ++indexSeq;
    indexLoading = true;
    indexError = '';
    try {
      const res = await session.api.marketOrdersIndex(activeShard ?? undefined);
      if (seq !== indexSeq) return;
      indexList = Array.isArray(res?.list) ? res.list : [];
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
    try {
      const isIntershard = resourceType === 'cpuUnlock' || resourceType === 'pixel' || resourceType === 'accessKey' || resourceType === 'token';
      const sh = isIntershard ? undefined : (activeShard ?? undefined);
      const [ordersRes, statsRes] = await Promise.all([
        session.api.marketOrders(resourceType, sh),
        session.api.marketStats(resourceType, sh).catch(() => ({ stats: [] })),
      ]);
      if (seq !== resourceSeq) return;
      const raw: MarketOrder[] = Array.isArray(ordersRes?.list) ? ordersRes.list : [];
      sellOrders = raw.filter((o) => o.type === 'sell').sort((a, b) => a.price - b.price);
      buyOrders = raw.filter((o) => o.type === 'buy').sort((a, b) => b.price - a.price);
      const rawStats: MarketStat[] = Array.isArray(statsRes?.stats) ? statsRes.stats : [];
      // Official backend returns newest date first ({ sort: { date: -1 } })
      stats = [...rawStats].sort((a, b) => String(b.date).localeCompare(String(a.date)));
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

  $effect(() => {
    void activeShard;
    if (tab === 'orders') loadIndex();
  });

  $effect(() => {
    const r = selectedResource;
    void activeShard;
    if (r) loadResource(r);
  });

  $effect(() => {
    if (tab === 'my') loadMyOrders();
    if (tab === 'history') loadHistory(histPage);
  });

  function openResource(id: string) {
    selectedResource = id;
    sellSort = { col: 'price', dir: 'asc' };
    buySort = { col: 'price', dir: 'desc' };
    ensureMyRooms();
  }

  function closeResourceDialog() {
    selectedResource = null;
  }

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (dealOrder && !dealSubmitting) {
      dealOrder = null;
      return;
    }
    if (createOrderOpen && !createOrderBusy) {
      createOrderOpen = false;
      return;
    }
    if (selectedResource) {
      selectedResource = null;
    }
  }

  function refreshCurrent() {
    session.api?.me().then((me) => { if (me) session.user = me; }).catch(() => {});
    if (tab === 'orders') {
      loadIndex();
      if (selectedResource) loadResource(selectedResource);
    } else if (tab === 'my') {
      loadMyOrders();
    } else {
      loadHistory(histPage);
    }
  }

  function copyId(id: string) {
    navigator.clipboard?.writeText(id).then(() => ui.showToast(`Copied order ID ${id.slice(0, 8)}…`)).catch(() => {});
  }

  function roomLinearDist(a?: string, b?: string): number | null {
    if (!a || !b) return null;
    const [x1, y1] = roomToXY(a);
    const [x2, y2] = roomToXY(b);
    if (Number.isNaN(x1) || Number.isNaN(x2)) return null;
    return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2));
  }

  function calcTransferEnergy(amount: number, a?: string, b?: string): number | null {
    const dist = roomLinearDist(a, b);
    if (dist === null || amount <= 0) return null;
    return Math.ceil(amount * (1 - Math.exp(-dist / 30)));
  }

  async function ensureMyRooms() {
    if (myRoomsLoaded || !session.api || !session.userId) return;
    try {
      const res = await session.api.userRooms(session.userId);
      const map: Record<string, string[]> = {};
      if (res?.shards && typeof res.shards === 'object') {
        for (const [sh, list] of Object.entries(res.shards)) {
          if (Array.isArray(list)) map[sh] = list.map(String);
        }
      } else if (Array.isArray(res?.rooms)) {
        map[session.shard || ''] = res.rooms.map(String);
      }
      myRoomsByShard = map;
      myRoomsLoaded = true;
    } catch {
      /* ignore */
    }
  }

  let availableMyRooms = $derived.by(() => {
    const sh = activeShard || '';
    if (myRoomsByShard[sh]?.length) return myRoomsByShard[sh];
    if (myRoomsByShard['']?.length) return myRoomsByShard[''];
    const firstKey = Object.keys(myRoomsByShard).find((k) => myRoomsByShard[k]?.length);
    return firstKey ? myRoomsByShard[firstKey] : [];
  });

  let sortedDealRooms = $derived.by(() => {
    const target = dealOrder?.roomName;
    const list = [...availableMyRooms];
    if (!target) return list;
    list.sort((a, b) => (roomLinearDist(a, target) ?? 9999) - (roomLinearDist(b, target) ?? 9999));
    return list;
  });

  let dealIsIntershard = $derived(
    dealOrder
      ? !dealOrder.roomName ||
          dealOrder.resourceType === 'cpuUnlock' ||
          dealOrder.resourceType === 'pixel' ||
          dealOrder.resourceType === 'accessKey' ||
          dealOrder.resourceType === 'token'
      : false,
  );

  let dealMaxAmount = $derived(dealOrder ? Math.max(1, Number(dealOrder.amount) || Number(dealOrder.remainingAmount) || 0) : 0);
  let dealTotalCredits = $derived(dealOrder ? Math.max(0, Number(dealAmount) || 0) * (dealOrder.price || 0) : 0);
  let dealDistance = $derived(dealOrder && !dealIsIntershard ? roomLinearDist(dealRoom, dealOrder.roomName) : null);
  let dealEnergyCost = $derived(
    dealOrder && !dealIsIntershard ? calcTransferEnergy(Math.max(0, Number(dealAmount) || 0), dealRoom, dealOrder.roomName) : null,
  );
  let dealCommand = $derived.by(() => {
    if (!dealOrder) return '';
    const amt = Math.max(1, Math.floor(Number(dealAmount) || 0));
    const idJson = JSON.stringify(dealOrder._id);
    if (dealIsIntershard) return `Game.market.deal(${idJson}, ${amt})`;
    return `Game.market.deal(${idJson}, ${amt}, ${JSON.stringify(dealRoom.trim())})`;
  });

  let createOrderCommand = $derived.by(() => {
    if (!selectedResource) return '';
    const price = Number(createOrderPrice);
    const amt = Math.max(1, Math.floor(Number(createOrderAmount) || 0));
    const payload: Record<string, any> = {
      type: createOrderType,
      resourceType: selectedResource,
      price: Number.isFinite(price) && price > 0 ? price : 0,
      totalAmount: amt,
    };
    if (!isIntershardResource && createOrderRoom.trim()) {
      payload.roomName = createOrderRoom.trim();
    }
    return `Game.market.createOrder(${JSON.stringify(payload)})`;
  });

  async function openDealModal(order: MarketOrder) {
    dealError = '';
    dealOrder = order;
    dealAmount = Math.max(1, Number(order.amount) || Number(order.remainingAmount) || 1);
    await ensureMyRooms();
    const list = sortedDealRooms;
    if (!dealIsIntershard) {
      const typed = targetRoom.trim().toUpperCase();
      dealRoom = /^[WE]\d+[NS]\d+$/i.test(typed) ? typed : (list[0] || session.currentRoom || '');
    } else {
      dealRoom = '';
    }
  }

  async function openCreateOrderModal() {
    if (!selectedResource) return;
    createOrderErr = '';
    createOrderType = 'buy';
    const refPrice = highestBuy ?? lowestSell ?? latestAvg ?? 1;
    createOrderPrice = String(Number(refPrice.toFixed(3)));
    createOrderAmount = 1000;
    await ensureMyRooms();
    const typed = targetRoom.trim().toUpperCase();
    createOrderRoom = isIntershardResource
      ? ''
      : (/^[WE]\d+[NS]\d+$/i.test(typed) ? typed : (availableMyRooms[0] || session.currentRoom || ''));
    createOrderOpen = true;
  }

  async function submitDeal(e: Event) {
    e.preventDefault();
    if (!dealOrder || dealSubmitting) return;
    const amt = Math.floor(Number(dealAmount) || 0);
    if (amt <= 0 || amt > dealMaxAmount) {
      dealError = `Amount must be between 1 and ${fmtNum(dealMaxAmount)}.`;
      return;
    }
    if (!dealIsIntershard && !dealRoom.trim()) {
      dealError = 'Please select or enter your terminal room name.';
      return;
    }
    dealSubmitting = true;
    dealError = '';
    try {
      const targetShard = dealIsIntershard ? undefined : (activeShard ?? undefined);
      await session.execConsole(dealCommand, targetShard);
      const verb = dealOrder.type === 'sell' ? 'Buy' : 'Sell';
      ui.showToast(`${verb} deal sent (${fmtNum(amt)} ${dealOrder.resourceType}) — check Console for result`);
      dealOrder = null;
      setTimeout(() => refreshCurrent(), 2200);
    } catch (err: any) {
      dealError = err?.message || 'Failed to submit deal';
    } finally {
      dealSubmitting = false;
    }
  }

  async function submitCreateOrder(e: Event) {
    e.preventDefault();
    if (!selectedResource || createOrderBusy) return;
    const price = Number(createOrderPrice);
    const amt = Math.floor(Number(createOrderAmount) || 0);
    if (!Number.isFinite(price) || price <= 0) {
      createOrderErr = 'Please enter a valid positive price.';
      return;
    }
    if (amt <= 0) {
      createOrderErr = 'Please enter a valid positive amount.';
      return;
    }
    if (!isIntershardResource && !createOrderRoom.trim()) {
      createOrderErr = 'Please select or enter your terminal room name.';
      return;
    }
    createOrderBusy = true;
    createOrderErr = '';
    try {
      const targetShard = isIntershardResource ? undefined : (activeShard ?? undefined);
      await session.execConsole(createOrderCommand, targetShard);
      ui.showToast(`Created ${createOrderType} order for ${fmtNum(amt)} ${selectedResource} — check Console for result`);
      createOrderOpen = false;
      setTimeout(() => refreshCurrent(), 2200);
    } catch (err: any) {
      createOrderErr = err?.message || 'Failed to create order';
    } finally {
      createOrderBusy = false;
    }
  }

  function copyCmd(cmd: string) {
    navigator.clipboard?.writeText(cmd).then(() => ui.showToast('Copied command to clipboard')).catch(() => {});
  }

  function handleBack() {
    if (selectedResource) {
      selectedResource = null;
    } else {
      ui.page = 'world';
    }
  }

  function prettyMoneyType(t: string): string {
    if (t === 'market.sell') return 'Market sell';
    if (t === 'market.buy') return 'Market buy';
    if (t === 'market.fee') return 'Market fee';
    return t;
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="market-page">
  <!-- Official Angular2 app-section-header -->
  <header class="market-header">
    <div class="mh-inner">
      <div class="mh-left">
        <button
          type="button"
          class="fab-back"
          title={tab === 'orders' && selectedResource ? 'Back to All orders' : 'Back to World'}
          aria-label={tab === 'orders' && selectedResource ? 'Back to All orders' : 'Back to World'}
          onclick={handleBack}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
          </svg>
        </button>

        <div class="mh-brand">
          <div>
            <h1>Market</h1>
            <p class="mh-desc">Market allows to automatically trade resources with other players.</p>
          </div>
          <div class="credits-pill" title="Available Credits">
            <img src="/icons/resource-credits.svg" alt="" class="cr-ico" />
            <span>{fmtCredits(session.user?.money ?? 0)}</span>
          </div>
        </div>
      </div>

      <nav class="mh-tabs" aria-label="Market sections">
        <button
          type="button"
          class="mh-tab"
          class:active={tab === 'orders'}
          onclick={() => {
            tab = 'orders';
            selectedResource = null;
          }}
        >
          All orders
        </button>
        <button type="button" class="mh-tab" class:active={tab === 'my'} onclick={() => (tab = 'my')}>
          My orders
          {#if myOrders.length > 0}<span class="tab-cnt">{myOrders.length}</span>{/if}
        </button>
        <button type="button" class="mh-tab" class:active={tab === 'history'} onclick={() => (tab = 'history')}>
          History
        </button>
      </nav>

      <div class="mh-right">
        <button type="button" class="refresh-btn" onclick={refreshCurrent} title="Refresh">
          ↻ Refresh
        </button>
      </div>
    </div>
  </header>

  <div class="market-scroll">
    {#if tab === 'orders'}
      <!-- Official app-market-all-orders Categorized Resource Tile Grid -->
      <div class="all-orders-wrap">
        <!-- Intershard Account Resources (__resources) -->
        <section class="acct-resources">
          {#each ACCOUNT_RESOURCES as ar (ar.id)}
            {@const info = orderSummary(ar.id)}
            <button
              type="button"
              class="acct-card"
              class:dim={!hasOrders(ar.id)}
              style="--ac:{ar.accent}"
              onclick={() => openResource(ar.id)}
            >
              <img src={ar.icon} alt={ar.label} class="acct-ico" />
              <div class="acct-name">{ar.label}</div>
              <div class="acct-counts">
                {#if info.sell !== undefined && info.buy !== undefined}
                  <span class="cnt-sell">{info.sell} selling</span>
                  <span class="dot">•</span>
                  <span class="cnt-buy">{info.buy} buying</span>
                {:else if info.total > 0}
                  <span>{info.total} {info.total === 1 ? 'order' : 'orders'}</span>
                {:else}
                  <span class="cnt-none">No orders</span>
                {/if}
              </div>
            </button>
          {/each}
        </section>

        <!-- Official app-shard-selector: hidden when <= 1 shard (matches official ShardSelectorComponent) -->
        {#if showShardSelector}
          <div class="shard-ray-bar">
            <div class="ray left"></div>
            <div class="shard-select-wrap">
              <select class="shard-select" bind:value={activeShard} aria-label="Select shard">
                {#each namedShards as s (s.name)}
                  <option value={s.name}>{s.name}</option>
                {/each}
              </select>
            </div>
            <div class="ray right"></div>
          </div>
        {:else}
          <div class="shard-ray-bar divider-only" aria-hidden="true">
            <div class="ray left"></div>
            <div class="ray right"></div>
          </div>
        {/if}

        <div class="filter-bar">
          <input
            type="search"
            class="mkt-search"
            placeholder="Filter resource (e.g. energy, XUH2O, T3)…"
            bind:value={filterText}
          />
          <label class="mkt-check">
            <input type="checkbox" bind:checked={onlyWithOrders} />
            <span>Active orders only ({indexList.length})</span>
          </label>
        </div>

        {#if indexError}
          <div class="mkt-banner warn">{indexError}</div>
        {/if}

        {#if indexLoading && indexList.length === 0}
          <div class="mkt-loading">Loading market order index…</div>
        {:else}
          <!-- Raw resources (data-type="tile mineral") -->
          <section class="cat-section">
            <header class="cat-head"><h3>Raw resources</h3></header>

            <div class="tile-row cols-7">
              {#each RAW_RESOURCES as id (id)}
                {#if matchesResource(id)}
                  {@const info = orderSummary(id)}
                  <button
                    type="button"
                    class="mkt-tile tile-mineral"
                    class:empty={!hasOrders(id)}
                    style="--glow:{RESOURCE_GLOW[id] || 'rgba(151,151,151,0.12)'}"
                    onmouseenter={() => (hoveredTile = id)}
                    onmouseleave={() => (hoveredTile = null)}
                    onclick={() => openResource(id)}
                  >
                    <div class="tile-svg-box raw">
                      <img
                        src={hoveredTile === id ? marketHoverSvg(id) : marketSvg(id)}
                        alt={RESOURCE_LABELS[id] || id}
                        class="tile-svg"
                      />
                    </div>
                    <div class="tile-label">{RESOURCE_LABELS[id] || id}</div>
                    <div class="tile-counts">
                      {#if info.sell !== undefined && info.buy !== undefined}
                        <span class="c-num">{info.sell}</span>
                        <span class="c-sub">selling</span>
                        <span class="dot">•</span>
                        <span class="c-num">{info.buy}</span>
                        <span class="c-sub">buying</span>
                      {:else if info.total > 0}
                        <span class="c-num">{info.total}</span>
                        <span class="c-sub">orders</span>
                      {:else}
                        <span class="c-zero">—</span>
                      {/if}
                    </div>
                  </button>
                {/if}
              {/each}
            </div>

            <div class="tile-row cols-7">
              {#each RAW_MINERALS as id (id)}
                {#if matchesResource(id)}
                  {@const info = orderSummary(id)}
                  <button
                    type="button"
                    class="mkt-tile tile-mineral"
                    class:empty={!hasOrders(id)}
                    style="--glow:{RESOURCE_GLOW[id] || 'rgba(151,151,151,0.12)'}"
                    onmouseenter={() => (hoveredTile = id)}
                    onmouseleave={() => (hoveredTile = null)}
                    onclick={() => openResource(id)}
                  >
                    <div class="tile-svg-box mineral">
                      <img
                        src={hoveredTile === id ? marketHoverSvg(id) : marketSvg(id)}
                        alt={RESOURCE_LABELS[id] || id}
                        class="tile-svg"
                      />
                    </div>
                    <div class="tile-label">{RESOURCE_LABELS[id] || id}</div>
                    <div class="tile-counts">
                      {#if info.sell !== undefined && info.buy !== undefined}
                        <span class="c-num">{info.sell}</span>
                        <span class="c-sub">selling</span>
                        <span class="dot">•</span>
                        <span class="c-num">{info.buy}</span>
                        <span class="c-sub">buying</span>
                      {:else if info.total > 0}
                        <span class="c-num">{info.total}</span>
                        <span class="c-sub">orders</span>
                      {:else}
                        <span class="c-zero">—</span>
                      {/if}
                    </div>
                  </button>
                {/if}
              {/each}
            </div>
          </section>

          <!-- Factory production -->
          <section class="cat-section">
            <header class="cat-head"><h3>Factory production</h3></header>

            <!-- Row 1: Bars (data-type="tile mineral") -->
            <div class="tile-row cols-7">
              {#each FACTORY_BARS as id (id)}
                {#if matchesResource(id)}
                  {@const info = orderSummary(id)}
                  <button
                    type="button"
                    class="mkt-tile tile-mineral"
                    class:empty={!hasOrders(id)}
                    style="--glow:rgba(151,151,151,0.12)"
                    onclick={() => openResource(id)}
                  >
                    <div class="tile-svg-box bar">
                      <img src={marketSvg(id)} alt={RESOURCE_LABELS[id] || id} class="tile-svg" />
                    </div>
                    <div class="tile-label">{RESOURCE_LABELS[id] || id}</div>
                    <div class="tile-counts">
                      {#if info.sell !== undefined && info.buy !== undefined}
                        <span class="c-num">{info.sell}</span>
                        <span class="c-sub">selling</span>
                        <span class="dot">•</span>
                        <span class="c-num">{info.buy}</span>
                        <span class="c-sub">buying</span>
                      {:else if info.total > 0}
                        <span class="c-num">{info.total}</span>
                        <span class="c-sub">orders</span>
                      {:else}
                        <span class="c-zero">—</span>
                      {/if}
                    </div>
                  </button>
                {/if}
              {/each}
            </div>

            <!-- Row 2: Neutral 2 (data-type="tile rect", height 84px) -->
            <div class="tile-row cols-5">
              {#each FACTORY_NEUTRAL2 as id (id)}
                {#if matchesResource(id)}
                  {@const info = orderSummary(id)}
                  <button
                    type="button"
                    class="mkt-tile tile-rect"
                    class:empty={!hasOrders(id)}
                    style="--glow:rgba(151,151,151,0.12)"
                    onclick={() => openResource(id)}
                  >
                    <div class="rect-svg-box">
                      <img src={marketSvg(id)} alt={RESOURCE_LABELS[id] || id} class="tile-svg" />
                    </div>
                    <div class="rect-main">
                      <div class="tile-label left">{RESOURCE_LABELS[id] || id}</div>
                      <div class="tile-counts left">
                        {#if info.sell !== undefined && info.buy !== undefined}
                          <span class="c-num">{info.sell}</span> selling
                          <span class="dot">•</span>
                          <span class="c-num">{info.buy}</span> buying
                        {:else if info.total > 0}
                          <span class="c-num">{info.total}</span> orders
                        {:else}
                          <span class="c-zero">No orders</span>
                        {/if}
                      </div>
                    </div>
                  </button>
                {/if}
              {/each}
            </div>

            <!-- 4x6 Commodity Matrix (data-type="tile square") -->
            <div class="matrix-headers cols-6">
              <span></span>
              <span>Level 1</span>
              <span>Level 2</span>
              <span>Level 3</span>
              <span>Level 4</span>
              <span>Level 5</span>
            </div>
            {#each FACTORY_COMMODITIES as row, rIdx (rIdx)}
              <div class="tile-row cols-6">
                {#each row as id (id)}
                  {#if matchesResource(id)}
                    {@const info = orderSummary(id)}
                    <button
                      type="button"
                      class="mkt-tile tile-square"
                      class:empty={!hasOrders(id)}
                      style="--glow:{RESOURCE_GLOW[id] || 'rgba(151,151,151,0.14)'}"
                      onclick={() => openResource(id)}
                    >
                      <div class="tile-svg-box commodity">
                        <img src={marketSvg(id)} alt={RESOURCE_LABELS[id] || id} class="tile-svg" />
                      </div>
                      <div class="tile-label">{RESOURCE_LABELS[id] || id}</div>
                      <div class="tile-counts">
                        {#if info.sell !== undefined && info.buy !== undefined}
                          <span class="c-num">{info.sell}</span>
                          <span class="c-sub">selling</span>
                          <span class="dot">•</span>
                          <span class="c-num">{info.buy}</span>
                          <span class="c-sub">buying</span>
                        {:else if info.total > 0}
                          <span class="c-num">{info.total}</span>
                          <span class="c-sub">orders</span>
                        {:else}
                          <span class="c-zero">—</span>
                        {/if}
                      </div>
                    </button>
                  {:else}
                    <div class="tile-spacer"></div>
                  {/if}
                {/each}
              </div>
            {/each}
          </section>

          <!-- Lab production -->
          <section class="cat-section">
            <header class="cat-head"><h3>Lab production</h3></header>

            <!-- Base Compounds (data-type="tile rect compound", data-img="left top") -->
            <div class="tile-row cols-4">
              {#each LAB_BASE as id (id)}
                {#if matchesResource(id)}
                  {@const info = orderSummary(id)}
                  <button
                    type="button"
                    class="mkt-tile tile-rect tile-compound"
                    class:empty={!hasOrders(id)}
                    style="--glow:rgba(151,151,151,0.12)"
                    onclick={() => openResource(id)}
                  >
                    <img src={marketSvg(id)} alt="" class="compound-bg" aria-hidden="true" />
                    <div class="compound-sym" style="color:{labColor(id)}">{id}</div>
                    <div class="rect-main">
                      <div class="tile-label left">{RESOURCE_LABELS[id] || id}</div>
                      <div class="tile-counts left">
                        {#if info.sell !== undefined && info.buy !== undefined}
                          <span class="c-num">{info.sell}</span> selling
                          <span class="dot">•</span>
                          <span class="c-num">{info.buy}</span> buying
                        {:else if info.total > 0}
                          <span class="c-num">{info.total}</span> orders
                        {:else}
                          <span class="c-zero">No orders</span>
                        {/if}
                      </div>
                    </div>
                  </button>
                {/if}
              {/each}
            </div>

            <!-- 5x6 Boost Matrix (data-type="tile square" + data-img="left top") -->
            <div class="matrix-headers cols-6">
              <span>Tier 1</span>
              <span>Tier 2</span>
              <span>Tier 3</span>
              <span>Tier 1</span>
              <span>Tier 2</span>
              <span>Tier 3</span>
            </div>
            {#each LAB_BOOSTS as row, rIdx (rIdx)}
              <div class="tile-row cols-6">
                {#each row as id (id)}
                  {#if matchesResource(id)}
                    {@const info = orderSummary(id)}
                    {@const col = labColor(id)}
                    <button
                      type="button"
                      class="mkt-tile tile-square tile-boost"
                      class:empty={!hasOrders(id)}
                      style="--glow:{col}28;--sym:{col}"
                      onclick={() => openResource(id)}
                    >
                      <img src={marketSvg(id)} alt="" class="boost-bg" aria-hidden="true" />
                      <div class="boost-formula" style="color:{col}">
                        {#each formulaParts(id) as part}
                          {#if part.sub}<sub>{part.text}</sub>{:else}{part.text}{/if}
                        {/each}
                      </div>
                      <div class="tile-label small" title={RESOURCE_LABELS[id] || id}>
                        {RESOURCE_LABELS[id] || id}
                      </div>
                      <div class="tile-counts">
                        {#if info.sell !== undefined && info.buy !== undefined}
                          <span class="c-num">{info.sell}</span>
                          <span class="c-sub">selling</span>
                          <span class="dot">•</span>
                          <span class="c-num">{info.buy}</span>
                          <span class="c-sub">buying</span>
                        {:else if info.total > 0}
                          <span class="c-num">{info.total}</span>
                          <span class="c-sub">orders</span>
                        {:else}
                          <span class="c-zero">—</span>
                        {/if}
                      </div>
                    </button>
                  {:else}
                    <div class="tile-spacer"></div>
                  {/if}
                {/each}
              </div>
            {/each}
          </section>

          {#if extraResources.length > 0}
            <section class="cat-section">
              <header class="cat-head"><h3>Other resources</h3></header>
              <div class="tile-row wrap">
                {#each extraResources as id (id)}
                  {#if matchesResource(id)}
                    {@const info = orderSummary(id)}
                    <button type="button" class="mkt-tile tile-mineral" onclick={() => openResource(id)}>
                      <div class="tile-svg-box raw">
                        <ResourceBadge resource={id} />
                      </div>
                      <div class="tile-label">{RESOURCE_LABELS[id] || id}</div>
                      <div class="tile-counts"><span class="c-num">{info.total}</span> orders</div>
                    </button>
                  {/if}
                {/each}
              </div>
            </section>
          {/if}
        {/if}
      </div>
    {:else if tab === 'my'}
      <!-- Official app-market-my-orders -->
      <div class="pane-container">
        <div class="pane-toolbar">
          <div class="pane-info">
            Showing <b>{filteredMyOrders.length}</b> of {myOrders.length} orders
          </div>
          <label class="mkt-check">
            <input type="checkbox" bind:checked={showOnlyActive} />
            <span>Active orders only</span>
          </label>
        </div>

        {#if myError}
          <div class="mkt-banner warn">{myError}</div>
        {/if}

        {#if myLoading && myOrders.length === 0}
          <div class="mkt-loading">Loading your orders…</div>
        {:else if filteredMyOrders.length === 0}
          <section class="mkt-card no-data-card">
            <h2>You have no {showOnlyActive && myOrders.length > 0 ? 'active ' : ''}orders</h2>
            <p>
              {myOrders.length > 0
                ? 'Uncheck "Active orders only" above to inspect inactive orders.'
                : 'Create an order in your script via Game.market.createOrder() to trade resources.'}
            </p>
          </section>
        {:else}
          {#each myOrdersByShard as group (group.shard ?? 'default')}
            <div class="my-shard-head">
              <span>{group.orders.length} {group.orders.length === 1 ? 'order' : 'orders'}</span>
              {#if group.shard}
                <span class="shard-note">on {group.shard}</span>
              {/if}
            </div>
            <section class="mkt-card">
              <div class="table-wrap">
                <table class="mkt-table">
                  <thead>
                    <tr>
                      <th>Resource</th>
                      <th>Type</th>
                      <th>Active</th>
                      <th class="num">Price</th>
                      <th class="num">Available</th>
                      <th class="num">Remaining</th>
                      <th>Room</th>
                      <th class="num">Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each group.orders as o (o._id)}
                      <tr class:inactive-row={o.active === false}>
                        <td>
                          <button
                            type="button"
                            class="res-link"
                            title="View {o.resourceType} market orders"
                            onclick={() => openResource(o.resourceType)}
                          >
                            <ResourceBadge resource={o.resourceType} />
                            <span>{RESOURCE_LABELS[o.resourceType] || o.resourceType}</span>
                          </button>
                        </td>
                        <td>
                          <span class="type-pill" class:sell={o.type === 'sell'} class:buy={o.type === 'buy'}>
                            {o.type === 'sell' ? 'Selling' : 'Buying'}
                          </span>
                        </td>
                        <td>
                          <span class="active-yn" class:yes={o.active !== false} class:no={o.active === false}>
                            {o.active !== false ? 'Yes' : 'No'}
                          </span>
                        </td>
                        <td class="num mono">{fmtPrice(o.price)}</td>
                        <td class="num mono bright">{fmtNum(o.amount)}</td>
                        <td class="num mono dim">{fmtNum(o.remainingAmount)}</td>
                        <td>
                          {#if o.roomName}
                            <button type="button" class="room-link" onclick={() => jumpToRoom(o.roomName!, o.shard)}>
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
            </section>
          {/each}
        {/if}
      </div>
    {:else}
      <!-- Official app-market-table-history -->
      <div class="pane-container">
        <div class="pane-toolbar">
          <div class="pane-info">
            Current balance: <b class="amber">{fmtCredits(session.user?.money ?? 0)}</b> credits · Page {histPage + 1}
          </div>
        </div>

        {#if histError}
          <div class="mkt-banner warn">{histError}</div>
        {/if}

        <section class="mkt-card">
          {#if histLoading && histList.length === 0}
            <div class="table-empty">Loading credits history…</div>
          {:else if histList.length === 0}
            <div class="no-data-inner">
              <h2>No credit transactions yet</h2>
              <p>Market sales, purchases, and order fees will appear here.</p>
            </div>
          {:else}
            <div class="table-wrap">
              <table class="mkt-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th class="num">Tick</th>
                    <th class="num">Change</th>
                    <th class="num">Balance</th>
                    <th>Description</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {#each histList as row, i (row._id ?? `${row.date}-${i}`)}
                    {@const m = row.market}
                    {@const resType = m?.resourceType || m?.order?.resourceType}
                    <tr>
                      <td class="dim nowrap">{fmtDate(row.date)}</td>
                      <td class="num mono dim">{row.tick ? fmtNum(row.tick) : '—'}</td>
                      <td class="num mono" class:pos={row.change > 0} class:neg={row.change < 0}>
                        {fmtCredits(row.change, true)}
                      </td>
                      <td class="num mono bright">{fmtCredits(row.balance)}</td>
                      <td class="nowrap">{prettyMoneyType(row.type)}</td>
                      <td class="details-cell">
                        {#if resType}
                          <button type="button" class="res-link inline" onclick={() => openResource(resType)}>
                            <ResourceBadge resource={resType} />
                          </button>
                        {/if}
                        {#if m?.amount !== undefined && m?.price !== undefined}
                          <span class="mono">{fmtNum(m.amount)} × {fmtPrice(m.price)}</span>
                        {:else if m?.order?.totalAmount !== undefined && m?.order?.price !== undefined}
                          <span class="mono">{m.order.type?.toUpperCase()} {fmtNum(m.order.totalAmount)} @ {fmtPrice(m.order.price)}</span>
                        {:else if m?.changeOrderPrice}
                          <span class="mono">
                            {fmtPrice(m.changeOrderPrice.oldPrice)} → {fmtPrice(m.changeOrderPrice.newPrice)}
                          </span>
                        {:else if m?.extendOrder?.addAmount !== undefined}
                          <span class="mono">+{fmtNum(m.extendOrder.addAmount)}</span>
                        {/if}
                        {#if m?.roomName}
                          <button type="button" class="room-link" onclick={() => jumpToRoom(m.roomName!)}>
                            {m.roomName}
                          </button>
                        {/if}
                        {#if m?.targetRoomName && m.targetRoomName !== m.roomName}
                          <span class="dim">→</span>
                          <button type="button" class="room-link" onclick={() => jumpToRoom(m.targetRoomName!)}>
                            {m.targetRoomName}
                          </button>
                        {/if}
                        {#if m?.order?.roomName && !m?.roomName}
                          <button type="button" class="room-link" onclick={() => jumpToRoom(m.order!.roomName!)}>
                            {m.order.roomName}
                          </button>
                        {/if}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </section>

        <footer class="history-footer">
          <button
            type="button"
            class="hf-btn"
            disabled={histLoading || histPage <= 0}
            onclick={() => loadHistory(histPage - 1)}
          >
            Newer
          </button>
          <div class="hf-line"></div>
          <button
            type="button"
            class="hf-btn"
            disabled={histLoading || !histHasMore}
            onclick={() => loadHistory(histPage + 1)}
          >
            Older
          </button>
        </footer>
      </div>
    {/if}
  </div>
</div>

<!-- Official app-dlg-resource-orders Modal Dialog -->
{#if selectedResource}
  {@const isIconHero = selectedKind === 'resource' || selectedKind === 'factory_production'}
  {@const isScaled80 = selectedKind === 'factory_production' || SCALED_80_RESOURCES.has(selectedResource)}
  <div class="dlg-backdrop" role="presentation" onclick={closeResourceDialog}>
    <div
      class="dlg-container"
      class:dlg-resource--resource={selectedKind === 'resource'}
      class:dlg-resource--factory_production={selectedKind === 'factory_production'}
      role="dialog"
      aria-modal="true"
      aria-label="{RESOURCE_LABELS[selectedResource] || selectedResource} market orders"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <button type="button" class="dlg-close" aria-label="Close dialog" onclick={closeResourceDialog}></button>

      <div class="dlg-host">
        <!-- Official Resource Watermark / Centered Animated Icon -->
        {#if KNOWN_RESOURCES.has(selectedResource) || selectedResource === 'token'}
          <div
            class="dlg-img"
            class:icon-hero={isIconHero}
            class:scaled-80={isIconHero && isScaled80}
            style="background-image:url('{marketHoverSvg(selectedResource)}')"
            aria-hidden="true"
          ></div>
        {/if}

        <!-- Official Large Glowing Formula Name (compound / tier / token; hidden for resource / factory_production) -->
        {#if !isIconHero}
          <div
            class="dlg-name"
            style="color:{dialogNameColor(selectedResource)};text-shadow:{dialogNameGlow(selectedResource)}"
          >
            {#each formulaParts(selectedResource) as part}
              {#if part.sub}<sub>{part.text}</sub>{:else}{part.text}{/if}
            {/each}
          </div>
        {/if}

        <!-- Official Full Name -->
        <div class="dlg-full-name">{RESOURCE_LABELS[selectedResource] || selectedResource}</div>

        <!-- Official Actions Bar (Refresh · Shard · + Place order) -->
        <div class="dlg-actions">
          <button
            type="button"
            class="dlg-refresh-btn"
            class:spinning={ordersLoading}
            onclick={() => selectedResource && loadResource(selectedResource)}
          >
            Refresh
          </button>

          {#if showShardSelector && !isIntershardResource}
            <div class="dlg-dot"></div>
            <div class="dlg-shard-wrap">
              <select class="dlg-shard-select" bind:value={activeShard} aria-label="Select shard">
                {#each namedShards as s (s.name)}
                  <option value={s.name}>{s.name}</option>
                {/each}
              </select>
            </div>
          {/if}

          <div class="dlg-dot"></div>
          <button type="button" class="dlg-place-btn" onclick={openCreateOrderModal}>
            + Place order
          </button>
        </div>

        {#if ordersError}
          <div class="mkt-banner warn" style="margin-top:16px">{ordersError}</div>
        {/if}

        <!-- Section 1: Selling -->
        <header class="dlg-sec-head">
          <div>
            Selling <span>{sellOrders.length} order{sellOrders.length > 1 ? 's' : ''}</span>
          </div>
          {#if !isIntershardResource}
            <div class="dlg-room">
              Target room:<input
                type="text"
                bind:value={targetRoom}
                list="dlg-my-rooms"
                aria-label="Target room"
              />
              <datalist id="dlg-my-rooms">
                {#each availableMyRooms as rm (rm)}
                  <option value={rm}></option>
                {/each}
              </datalist>
            </div>
          {/if}
        </header>

        {#if ordersLoading && sellOrders.length === 0}
          <div class="dlg-no-data">Loading…</div>
        {:else if sortedSellOrders.length === 0}
          <div class="dlg-no-data">No data</div>
        {:else}
          <div class="om-table" role="table" aria-label="Selling orders">
            <div class="om-header-row" role="row">
              <button type="button" class="om-hcell _id" onclick={() => toggleSort('sell', '_id')}>
                Order ID
                {#if sellSort.col === '_id'}<span class="om-arrow">{sellSort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
              </button>
              <button type="button" class="om-hcell _number" onclick={() => toggleSort('sell', 'price')}>
                {#if sellSort.col === 'price'}<span class="om-arrow">{sellSort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                Price
              </button>
              <button type="button" class="om-hcell _number" onclick={() => toggleSort('sell', 'amount')}>
                {#if sellSort.col === 'amount'}<span class="om-arrow">{sellSort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                Available
              </button>
              <button type="button" class="om-hcell _number" onclick={() => toggleSort('sell', 'remainingAmount')}>
                {#if sellSort.col === 'remainingAmount'}<span class="om-arrow">{sellSort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                Remaining
              </button>
              {#if !isIntershardResource}
                <button type="button" class="om-hcell _room" onclick={() => toggleSort('sell', 'roomName')}>
                  Room
                  {#if sellSort.col === 'roomName'}<span class="om-arrow">{sellSort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                </button>
                <button type="button" class="om-hcell _number _range" onclick={() => toggleSort('sell', 'range')}>
                  {#if sellSort.col === 'range'}<span class="om-arrow">{sellSort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                  Range
                </button>
              {/if}
              <div class="om-hcell _number _act"></div>
            </div>

            {#each sortedSellOrders as o (o._id)}
              {@const rng = !isIntershardResource ? calcRoomRange(o.roomName, targetRoom) : null}
              <div class="om-row" role="row">
                <div class="om-cell _id" role="cell">
                  <button type="button" class="om-id-btn" title="Copy order ID {o._id}" onclick={() => copyId(o._id)}>
                    {o._id}
                  </button>
                </div>
                <div class="om-cell _number" role="cell">{Number(o.price || 0).toFixed(3)}</div>
                <div class="om-cell _number" role="cell">{fmtNum(o.amount)}</div>
                <div class="om-cell _number" role="cell">{fmtNum(o.remainingAmount)}</div>
                {#if !isIntershardResource}
                  <div class="om-cell _room" role="cell">
                    {#if o.roomName}
                      <button
                        type="button"
                        class="om-link"
                        onclick={() => {
                          closeResourceDialog();
                          jumpToRoom(o.roomName!, activeShard);
                        }}
                      >
                        {o.roomName}
                      </button>
                    {:else}
                      <span>—</span>
                    {/if}
                  </div>
                  <div class="om-cell _number _range" role="cell">{rng !== null ? rng : '—'}</div>
                {/if}
                <div class="om-cell _number _act" role="cell">
                  <button
                    type="button"
                    class="deal-btn buy"
                    disabled={(o.amount || 0) <= 0}
                    title="Quick buy from this order"
                    onclick={() => openDealModal(o)}
                  >
                    Buy
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}

        <!-- Section 2: Buying -->
        <header class="dlg-sec-head">
          <div>
            Buying <span>{buyOrders.length} order{buyOrders.length > 1 ? 's' : ''}</span>
          </div>
        </header>

        {#if ordersLoading && buyOrders.length === 0}
          <div class="dlg-no-data">Loading…</div>
        {:else if sortedBuyOrders.length === 0}
          <div class="dlg-no-data">No data</div>
        {:else}
          <div class="om-table" role="table" aria-label="Buying orders">
            <div class="om-header-row" role="row">
              <button type="button" class="om-hcell _id" onclick={() => toggleSort('buy', '_id')}>
                Order ID
                {#if buySort.col === '_id'}<span class="om-arrow">{buySort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
              </button>
              <button type="button" class="om-hcell _number" onclick={() => toggleSort('buy', 'price')}>
                {#if buySort.col === 'price'}<span class="om-arrow">{buySort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                Price
              </button>
              <button type="button" class="om-hcell _number" onclick={() => toggleSort('buy', 'amount')}>
                {#if buySort.col === 'amount'}<span class="om-arrow">{buySort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                Available
              </button>
              <button type="button" class="om-hcell _number" onclick={() => toggleSort('buy', 'remainingAmount')}>
                {#if buySort.col === 'remainingAmount'}<span class="om-arrow">{buySort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                Remaining
              </button>
              {#if !isIntershardResource}
                <button type="button" class="om-hcell _room" onclick={() => toggleSort('buy', 'roomName')}>
                  Room
                  {#if buySort.col === 'roomName'}<span class="om-arrow">{buySort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                </button>
                <button type="button" class="om-hcell _number _range" onclick={() => toggleSort('buy', 'range')}>
                  {#if buySort.col === 'range'}<span class="om-arrow">{buySort.dir === 'asc' ? '↑' : '↓'}</span>{/if}
                  Range
                </button>
              {/if}
              <div class="om-hcell _number _act"></div>
            </div>

            {#each sortedBuyOrders as o (o._id)}
              {@const rng = !isIntershardResource ? calcRoomRange(o.roomName, targetRoom) : null}
              <div class="om-row" role="row">
                <div class="om-cell _id" role="cell">
                  <button type="button" class="om-id-btn" title="Copy order ID {o._id}" onclick={() => copyId(o._id)}>
                    {o._id}
                  </button>
                </div>
                <div class="om-cell _number" role="cell">{Number(o.price || 0).toFixed(3)}</div>
                <div class="om-cell _number" role="cell">{fmtNum(o.amount)}</div>
                <div class="om-cell _number" role="cell">{fmtNum(o.remainingAmount)}</div>
                {#if !isIntershardResource}
                  <div class="om-cell _room" role="cell">
                    {#if o.roomName}
                      <button
                        type="button"
                        class="om-link"
                        onclick={() => {
                          closeResourceDialog();
                          jumpToRoom(o.roomName!, activeShard);
                        }}
                      >
                        {o.roomName}
                      </button>
                    {:else}
                      <span>—</span>
                    {/if}
                  </div>
                  <div class="om-cell _number _range" role="cell">{rng !== null ? rng : '—'}</div>
                {/if}
                <div class="om-cell _number _act" role="cell">
                  <button
                    type="button"
                    class="deal-btn sell"
                    disabled={(o.amount || 0) <= 0}
                    title="Quick sell to this order"
                    onclick={() => openDealModal(o)}
                  >
                    Sell
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}

        <!-- Section 3: Price history -->
        <header class="dlg-sec-head">
          <div>Price history</div>
        </header>

        {#if ordersLoading && stats.length === 0}
          <div class="dlg-no-data">Loading…</div>
        {:else if stats.length === 0}
          <div class="dlg-no-data">No data</div>
        {:else}
          <div class="om-table" role="table" aria-label="Price history">
            <div class="om-header-row" role="row">
              <div class="om-hcell">Date</div>
              <div class="om-hcell _number">Transactions</div>
              <div class="om-hcell _number">Total volume</div>
              <div class="om-hcell _number">Price (avg ± stddev)</div>
            </div>
            {#each stats as row (row.date)}
              <div class="om-row" role="row">
                <div class="om-cell" role="cell"><span class="om-date">{row.date}</span></div>
                <div class="om-cell _number" role="cell">{fmtStatNum(row.transactions)}</div>
                <div class="om-cell _number" role="cell">{fmtStatNum(row.volume)}</div>
                <div class="om-cell _number" role="cell">
                  {row.avgPrice} ± {Number(row.stddevPrice || 0).toFixed(3)}
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<!-- Quick Deal Modal (Buy from Sell Order / Sell to Buy Order) -->
{#if dealOrder}
  {@const isBuying = dealOrder.type === 'sell'}
  {@const insufficientCr = isBuying && dealTotalCredits > (session.user?.money ?? 0)}
  <div class="mkt-modal-backdrop" role="presentation" onclick={() => !dealSubmitting && (dealOrder = null)}>
    <div
      class="mkt-modal-wrap"
      role="dialog"
      aria-modal="true"
      aria-label="Quick market deal"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <form class="mkt-modal" onsubmit={submitDeal}>
      <div class="mm-head">
        <div class="mm-title-row">
          <ResourceBadge resource={dealOrder.resourceType} />
          <h3 class:sell-h={isBuying} class:buy-h={!isBuying}>
            {isBuying ? 'Quick Buy' : 'Quick Sell'} · {RESOURCE_LABELS[dealOrder.resourceType] || dealOrder.resourceType}
          </h3>
        </div>
        <button type="button" class="mm-close" onclick={() => (dealOrder = null)}>×</button>
      </div>

      <div class="mm-meta-strip">
        <div>
          <span class="k">Unit Price</span>
          <span class="v mono">{fmtPrice(dealOrder.price)} cr</span>
        </div>
        <div>
          <span class="k">Available</span>
          <span class="v mono">{fmtNum(dealMaxAmount)}</span>
        </div>
        <div>
          <span class="k">Order Room</span>
          <span class="v">{dealOrder.roomName || 'Intershard'}</span>
        </div>
      </div>

      <div class="mm-field">
        <div class="mm-label-row">
          <label for="deal-amt">Amount</label>
          <div class="pct-btns">
            {#each [0.1, 0.25, 0.5, 1] as pct}
              <button
                type="button"
                class="pct-btn"
                onclick={() => (dealAmount = Math.max(1, Math.floor(dealMaxAmount * pct)))}
              >
                {pct === 1 ? 'Max' : `${Math.round(pct * 100)}%`}
              </button>
            {/each}
          </div>
        </div>
        <input
          id="deal-amt"
          type="number"
          min="1"
          max={dealMaxAmount}
          step="1"
          bind:value={dealAmount}
          disabled={dealSubmitting}
        />
      </div>

      {#if !dealIsIntershard}
        <div class="mm-field">
          <label for="deal-room">Your Terminal Room</label>
          {#if sortedDealRooms.length > 0}
            <select id="deal-room" bind:value={dealRoom} disabled={dealSubmitting}>
              {#each sortedDealRooms as rm (rm)}
                {@const d = roomLinearDist(rm, dealOrder.roomName)}
                {@const ec = calcTransferEnergy(Math.max(1, Number(dealAmount) || 0), rm, dealOrder.roomName)}
                <option value={rm}>
                  {rm}{d !== null ? ` · dist ${d}` : ''}{ec !== null ? ` · ~${fmtRound(ec)} energy` : ''}
                </option>
              {/each}
            </select>
          {:else}
            <input
              id="deal-room"
              type="text"
              placeholder="e.g. W1N1"
              bind:value={dealRoom}
              disabled={dealSubmitting}
            />
          {/if}
        </div>
      {/if}

      <div class="mm-summary">
        <div class="sum-row">
          <span>Total Credits</span>
          <b class="amber mono" class:neg={insufficientCr}>{fmtCredits(dealTotalCredits)} cr</b>
        </div>
        {#if dealEnergyCost !== null}
          <div class="sum-row">
            <span>Transfer Energy Cost {dealDistance !== null ? `(dist ${dealDistance})` : ''}</span>
            <b class="mono">{fmtNum(dealEnergyCost)} energy</b>
          </div>
        {/if}
        {#if insufficientCr}
          <div class="sum-warn">Exceeds your current balance ({fmtCredits(session.user?.money ?? 0)} cr).</div>
        {/if}
      </div>

      <div class="mm-cmd-box">
        <code>{dealCommand}</code>
        <button type="button" class="copy-cmd-btn" onclick={() => copyCmd(dealCommand)}>Copy</button>
      </div>

      {#if dealError}
        <div class="mkt-banner warn">{dealError}</div>
      {/if}

      <div class="mm-actions">
        <button type="button" class="mm-btn ghost" disabled={dealSubmitting} onclick={() => (dealOrder = null)}>
          Cancel
        </button>
        <button
          type="submit"
          class="mm-btn"
          class:buy-solid={isBuying}
          class:sell-solid={!isBuying}
          disabled={dealSubmitting}
        >
          {dealSubmitting ? 'Submitting…' : isBuying ? 'Confirm Buy' : 'Confirm Sell'}
        </button>
      </div>
      </form>
    </div>
  </div>
{/if}

<!-- Quick Place Limit Order Modal -->
{#if createOrderOpen && selectedResource}
  <div class="mkt-modal-backdrop" role="presentation" onclick={() => !createOrderBusy && (createOrderOpen = false)}>
    <div
      class="mkt-modal-wrap"
      role="dialog"
      aria-modal="true"
      aria-label="Create market order"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <form class="mkt-modal" onsubmit={submitCreateOrder}>
      <div class="mm-head">
        <div class="mm-title-row">
          <ResourceBadge resource={selectedResource} />
          <h3>Place Order · {RESOURCE_LABELS[selectedResource] || selectedResource}</h3>
        </div>
        <button type="button" class="mm-close" onclick={() => (createOrderOpen = false)}>×</button>
      </div>

      <div class="mm-type-seg">
        <button type="button" class:active-buy={createOrderType === 'buy'} onclick={() => (createOrderType = 'buy')}>
          Buy Order
        </button>
        <button type="button" class:active-sell={createOrderType === 'sell'} onclick={() => (createOrderType = 'sell')}>
          Sell Order
        </button>
      </div>

      <div class="mm-row-2">
        <div class="mm-field">
          <label for="co-price">Price (credits)</label>
          <input id="co-price" type="number" step="0.001" min="0.001" bind:value={createOrderPrice} disabled={createOrderBusy} />
        </div>
        <div class="mm-field">
          <label for="co-amt">Total Amount</label>
          <input id="co-amt" type="number" step="1" min="1" bind:value={createOrderAmount} disabled={createOrderBusy} />
        </div>
      </div>

      {#if !isIntershardResource}
        <div class="mm-field">
          <label for="co-room">Terminal Room</label>
          {#if availableMyRooms.length > 0}
            <select id="co-room" bind:value={createOrderRoom} disabled={createOrderBusy}>
              {#each availableMyRooms as rm (rm)}
                <option value={rm}>{rm}</option>
              {/each}
            </select>
          {:else}
            <input id="co-room" type="text" placeholder="e.g. W1N1" bind:value={createOrderRoom} disabled={createOrderBusy} />
          {/if}
        </div>
      {/if}

      <div class="mm-summary">
        <div class="sum-row">
          <span>Order Value</span>
          <b class="amber mono">{fmtCredits((Number(createOrderPrice) || 0) * (Number(createOrderAmount) || 0))} cr</b>
        </div>
        <div class="sum-row">
          <span>5% Market Fee</span>
          <b class="mono">{fmtCredits((Number(createOrderPrice) || 0) * (Number(createOrderAmount) || 0) * 0.05)} cr</b>
        </div>
      </div>

      <div class="mm-cmd-box">
        <code>{createOrderCommand}</code>
        <button type="button" class="copy-cmd-btn" onclick={() => copyCmd(createOrderCommand)}>Copy</button>
      </div>

      {#if createOrderErr}
        <div class="mkt-banner warn">{createOrderErr}</div>
      {/if}

      <div class="mm-actions">
        <button type="button" class="mm-btn ghost" disabled={createOrderBusy} onclick={() => (createOrderOpen = false)}>
          Cancel
        </button>
        <button type="submit" class="mm-btn sell-solid" disabled={createOrderBusy}>
          {createOrderBusy ? 'Creating…' : 'Create Order'}
        </button>
      </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .market-page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: #191b21;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }

  /* Sticky section header matching official app-section-header */
  .market-header {
    flex-shrink: 0;
    background: #1d2027;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    box-shadow: 0 3px 14px rgba(0, 0, 0, 0.45);
    z-index: 5;
  }
  .mh-inner {
    max-width: 1120px;
    margin: 0 auto;
    padding: 0 24px;
    min-height: 66px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
  }
  .mh-left {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .fab-back {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: none;
    background: #3f51b5;
    color: #fff;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
    padding: 0;
    flex-shrink: 0;
  }
  .fab-back:hover {
    background: #5164d1;
  }
  .fab-back svg {
    width: 20px;
    height: 20px;
    fill: currentColor;
  }
  .mh-brand {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .mh-brand h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 500;
    color: #fff;
    line-height: 1.2;
  }
  .mh-desc {
    margin: 2px 0 0;
    font-size: 11.5px;
    color: rgba(255, 255, 255, 0.42);
  }
  .credits-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.07);
    color: #ffd180;
    font-size: 13px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .cr-ico {
    width: 15px;
    height: 15px;
    display: block;
  }

  .mh-tabs {
    display: flex;
    align-items: stretch;
    align-self: stretch;
    gap: 6px;
  }
  .mh-tab {
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    padding: 0 16px;
    color: rgba(255, 255, 255, 0.52);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    transition: color 0.15s, border-color 0.15s;
  }
  .mh-tab:hover {
    color: #fff;
  }
  .mh-tab.active {
    color: #fff;
    border-bottom-color: #5973ff;
  }
  .tab-cnt {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 10px;
    background: rgba(89, 115, 255, 0.25);
    color: #c5d0ff;
  }
  .refresh-btn {
    padding: 6px 12px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.04);
    color: #ccc;
    font-size: 12px;
    cursor: pointer;
  }
  .refresh-btn:hover {
    background: rgba(255, 255, 255, 0.09);
    color: #fff;
  }

  .market-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 18px 24px 52px;
  }

  .all-orders-wrap,
  .pane-container {
    max-width: 1104px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  /* Official Account Resources Banner (__resources) */
  .acct-resources {
    display: flex;
    justify-content: center;
    gap: 24px;
    flex-wrap: wrap;
    padding: 16px 0 4px;
  }
  .acct-card {
    width: 186px;
    padding: 12px 14px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 4px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 7px;
    cursor: pointer;
    transition: transform 0.15s, background 0.15s, border-color 0.15s;
  }
  .acct-card:hover {
    transform: translateY(-2px);
    background: rgba(34, 36, 45, 0.72);
    border-color: rgba(255, 255, 255, 0.08);
  }
  .acct-card.dim {
    opacity: 0.7;
  }
  .acct-card.dim:hover {
    opacity: 1;
  }
  .acct-ico {
    width: 60px;
    height: 60px;
    object-fit: contain;
    display: block;
  }
  .acct-name {
    font-size: 14px;
    font-weight: 600;
    color: var(--ac);
  }
  .acct-counts {
    font-size: 11px;
    color: #868686;
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .cnt-sell,
  .cnt-buy {
    color: #bbb;
  }
  .cnt-none {
    color: rgba(255, 255, 255, 0.28);
  }

  /* Official app-shard-selector with flanking fading rays */
  .shard-ray-bar {
    display: flex;
    align-items: center;
    max-width: 1000px;
    width: 100%;
    margin: 4px auto 0;
    gap: 14px;
  }
  .shard-ray-bar.divider-only {
    gap: 0;
    margin: 2px auto 0;
  }
  .ray {
    flex: 1;
    height: 1px;
    opacity: 0.14;
  }
  .ray.left {
    background: linear-gradient(90deg, rgba(238, 238, 238, 0) 0%, #d8d8d8 100%);
  }
  .ray.right {
    background: linear-gradient(270deg, rgba(238, 238, 238, 0) 0%, #d8d8d8 100%);
  }
  .shard-select-wrap {
    display: inline-flex;
    align-items: center;
  }
  .shard-select {
    background: #1d2027;
    color: rgba(255, 255, 255, 0.85);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 3px;
    padding: 5px 12px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
  }
  .shard-select:focus {
    outline: none;
    border-color: #5973ff;
  }

  .filter-bar {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 14px;
    flex-wrap: wrap;
  }
  .mkt-search {
    width: 240px;
    height: 30px;
    padding: 0 10px;
    background: #14161b;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 3px;
    color: #eee;
    font-size: 12px;
  }
  .mkt-search:focus {
    outline: none;
    border-color: #5973ff;
  }
  .mkt-check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: rgba(255, 255, 255, 0.6);
    cursor: pointer;
  }
  .mkt-check input {
    accent-color: #5973ff;
  }

  /* Category sections */
  .cat-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-bottom: 10px;
  }
  .cat-head {
    text-align: center;
  }
  .cat-head h3 {
    margin: 12px 0 2px;
    font-size: 17px;
    font-weight: 400;
    color: rgba(255, 255, 255, 0.22);
    letter-spacing: 0.4px;
  }
  .matrix-headers {
    display: grid;
    gap: 10px;
    margin-top: 4px;
    margin-bottom: -4px;
    text-align: center;
    font-size: 12px;
    font-weight: 400;
    color: rgba(255, 255, 255, 0.22);
  }
  .matrix-headers.cols-6 {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
  .tile-row {
    display: grid;
    gap: 10px;
  }
  .tile-row.cols-7 { grid-template-columns: repeat(7, minmax(0, 1fr)); }
  .tile-row.cols-6 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .tile-row.cols-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .tile-row.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .tile-row.wrap { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
  @media (max-width: 860px) {
    .tile-row.cols-7,
    .tile-row.cols-6,
    .tile-row.cols-5,
    .tile-row.cols-4 {
      grid-template-columns: repeat(auto-fill, minmax(135px, 1fr));
    }
    .matrix-headers {
      display: none;
    }
  }

  /* Exact official app-market-resource tile styles */
  .mkt-tile {
    position: relative;
    overflow: hidden;
    background-color: #22242b;
    border: none;
    border-radius: 1px;
    box-shadow: 0 0 30px 0 rgba(0, 0, 0, 0.5);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: box-shadow 0.2s ease-out, opacity 0.2s;
    color: #868686;
  }
  .mkt-tile:hover {
    z-index: 2;
    box-shadow: 0 0 30px 0 var(--glow, rgba(151, 151, 151, 0.14));
  }
  .mkt-tile.empty {
    opacity: 0.62;
  }
  .mkt-tile.empty:hover {
    opacity: 1;
  }

  /* Raw / Mineral / Bar vertical tiles (height: 136px) */
  .tile-mineral {
    flex-direction: column;
    height: 136px;
    padding: 8px 6px 10px;
    gap: 2px;
  }
  .tile-svg-box {
    width: 72px;
    height: 72px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .tile-svg-box.raw .tile-svg {
    width: 48px;
    height: 48px;
  }
  .tile-svg-box.mineral .tile-svg {
    width: 64px;
    height: 64px;
  }
  .tile-svg-box.bar .tile-svg {
    width: 48px;
    height: 48px;
  }
  .tile-svg-box.commodity {
    height: 74px;
  }
  .tile-svg-box.commodity .tile-svg {
    width: 52px;
    height: 52px;
  }
  .tile-svg {
    object-fit: contain;
    display: block;
    pointer-events: none;
  }

  /* Neutral2 & Base Compound horizontal tiles (data-type="tile rect", height: 84px) */
  .tile-rect {
    flex-direction: row;
    justify-content: flex-start;
    height: 84px;
    padding: 0 12px 0 8px;
    gap: 8px;
    text-align: left;
  }
  .rect-svg-box {
    width: 60px;
    height: 60px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .rect-svg-box .tile-svg {
    width: 44px;
    height: 44px;
  }
  .rect-main {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    z-index: 1;
  }

  /* Factory Commodity & Lab Boost square tiles (data-type="tile square", height: 140px) */
  .tile-square {
    flex-direction: column;
    height: 140px;
    padding: 10px 8px;
    gap: 4px;
  }

  /* Official Compound (OH, ZK, UL, G) & Boost (KH..XGHO2) corner constellation SVG + glowing formula */
  .tile-compound {
    padding-left: 0;
  }
  .compound-bg {
    position: absolute;
    left: 0;
    top: 0;
    width: 74px;
    height: 84px;
    object-fit: cover;
    opacity: 0.45;
    transition: opacity 0.25s;
    pointer-events: none;
  }
  .tile-compound:hover .compound-bg {
    opacity: 0.95;
  }
  .compound-sym {
    position: relative;
    z-index: 1;
    width: 74px;
    flex-shrink: 0;
    text-align: center;
    font-size: 24px;
    font-weight: 700;
    text-shadow: 0 0 20px rgba(180, 180, 180, 0.3);
  }

  .boost-bg {
    position: absolute;
    left: 0;
    top: 0;
    width: 80px;
    height: 80px;
    opacity: 0.45;
    transition: opacity 0.25s;
    pointer-events: none;
  }
  .tile-boost:hover .boost-bg {
    opacity: 0.95;
  }
  .boost-formula {
    position: relative;
    z-index: 1;
    margin-top: 14px;
    margin-bottom: 6px;
    font-size: 21px;
    font-weight: 700;
    letter-spacing: 0.5px;
    line-height: 1.2;
    text-shadow: 0 0 26px currentColor;
  }
  .boost-formula sub {
    font-size: 55%;
    bottom: -3px;
    position: relative;
  }

  .tile-label {
    position: relative;
    z-index: 1;
    color: #d4d4d4;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.3;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }
  .tile-label.left {
    text-align: left;
  }
  .tile-label.small {
    font-size: 12px;
    font-weight: 500;
    color: #bbb;
  }
  .tile-counts {
    position: relative;
    z-index: 1;
    font-size: 10.5px;
    color: #868686;
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 3px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .tile-counts.left {
    justify-content: flex-start;
  }
  .c-num {
    font-weight: 600;
    color: #c2c2c2;
  }
  .c-sub {
    opacity: 0.65;
  }
  .c-zero {
    color: rgba(255, 255, 255, 0.2);
  }
  .dot {
    opacity: 0.4;
    margin: 0 1px;
  }
  .tile-spacer {
    min-height: 1px;
  }

  /* Official app-dlg-resource-orders Modal Dialog (exact match to official MatDialog + dlg-resource-orders) */
  .dlg-backdrop {
    position: fixed;
    inset: 0;
    z-index: 160;
    background-color: rgba(25, 26, 30, 0.4);
    overflow-y: auto;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 40px 20px;
  }
  .dlg-container {
    position: relative;
    margin: auto;
    padding: 24px;
    border-radius: 5px;
    background: radial-gradient(circle, #1b1d24 0%, #18191d 100%);
    box-shadow:
      0 0 40px 0 rgba(236, 58, 60, 0.05),
      0 0 100px 0 rgba(74, 95, 210, 0.2);
    font-family: 'Open Sans', Roboto, sans-serif;
    color: #fff;
    max-width: calc(100vw - 40px);
    box-sizing: border-box;
    outline: none;
  }
  .dlg-close {
    opacity: 1;
    position: absolute;
    top: 75px;
    right: 50px;
    width: 25px;
    height: 25px;
    border: none;
    padding: 0;
    background-color: transparent;
    background-image: url('/market/cross.svg');
    background-repeat: no-repeat;
    background-position: center;
    background-size: contain;
    cursor: pointer;
    z-index: 3;
    transition: background-image 0.3s ease;
  }
  .dlg-close:hover {
    background-image: url('/market/cross-hover.svg');
  }
  .dlg-host {
    display: block;
    width: 735px;
    max-width: calc(100vw - 180px);
    min-height: 400px;
    margin: 32px 70px 17px;
  }
  @media (max-width: 960px) {
    .dlg-host {
      margin: 24px 20px 14px;
      width: auto;
      max-width: 100%;
    }
    .dlg-close {
      top: 24px;
      right: 24px;
    }
  }
  .dlg-img {
    opacity: 0.2;
    position: absolute;
    top: 56px;
    left: 94px;
    width: 220px;
    height: 220px;
    background-repeat: no-repeat;
    background-size: contain;
    background-position: top left;
    pointer-events: none;
  }
  .dlg-img.icon-hero {
    opacity: 1;
    position: relative;
    top: auto;
    left: auto;
    width: 80px;
    height: 80px;
    margin: 0 auto;
    background-position: center;
    transform: scale(1);
  }
  .dlg-img.icon-hero.scaled-80 {
    transform: scale(0.8);
  }
  .dlg-name {
    position: relative;
    z-index: 1;
    color: rgba(255, 255, 255, 0.4);
    font-size: 46px;
    font-weight: 700;
    line-height: 57px;
    text-align: center;
    text-transform: uppercase;
    margin-bottom: 5px;
  }
  .dlg-name sub {
    position: relative;
    bottom: -8px;
    font-size: 50%;
  }
  .dlg-full-name {
    position: relative;
    z-index: 1;
    margin: auto;
    color: rgba(255, 255, 255, 0.4);
    font-size: 16px;
    letter-spacing: 0.57px;
    line-height: 22px;
    text-align: center;
  }
  .dlg-actions {
    position: relative;
    z-index: 1;
    display: flex;
    justify-content: center;
    align-items: center;
    margin: 8px 0;
  }
  .dlg-refresh-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 0 16px;
    border: none;
    background: transparent;
    color: #ffffff;
    font-size: 14px;
    letter-spacing: 0.5px;
    line-height: 30px;
    cursor: pointer;
    transition: color 0.2s ease;
  }
  .dlg-refresh-btn::before {
    content: '';
    display: inline-block;
    width: 14px;
    height: 14px;
    margin-right: 6px;
    background-image: url('/market/refresh.svg');
    background-repeat: no-repeat;
    background-size: contain;
    transition: background-image 0.2s ease;
  }
  .dlg-refresh-btn:hover {
    color: #4a5fd2;
  }
  .dlg-refresh-btn:hover::before {
    background-image: url('/market/refresh-hover.svg');
  }
  .dlg-refresh-btn.spinning::before {
    animation: dlg-spin 1.4s linear infinite;
  }
  @keyframes dlg-spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
  .dlg-dot {
    display: inline-block;
    width: 4px;
    height: 4px;
    background-color: rgba(255, 255, 255, 0.2);
  }
  .dlg-shard-wrap {
    width: 92px;
    display: flex;
    justify-content: center;
  }
  .dlg-shard-select {
    background: transparent;
    border: none;
    color: rgba(255, 255, 255, 0.85);
    font-size: 14px;
    letter-spacing: 0.4px;
    padding: 4px 6px;
    cursor: pointer;
    outline: none;
  }
  .dlg-shard-select option {
    background: #1d2027;
    color: #fff;
  }
  .dlg-place-btn {
    display: inline-flex;
    align-items: center;
    margin: 0;
    padding: 0 15px;
    border: none;
    background: transparent;
    color: #5973ff;
    font-size: 14px;
    letter-spacing: 0.5px;
    line-height: 30px;
    cursor: pointer;
    transition: color 0.2s ease;
  }
  .dlg-place-btn:hover {
    color: #7c91ff;
  }

  .dlg-sec-head {
    position: relative;
    z-index: 1;
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 60px 0 20px;
    color: #ffffff;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: 0.3px;
    line-height: 27px;
    text-align: left;
  }
  .dlg-sec-head span {
    display: inline-block;
    margin-left: 10px;
    color: rgba(174, 176, 190, 0.5);
    font-size: 16px;
    font-weight: 400;
    letter-spacing: 0.24px;
    line-height: 22px;
  }
  .dlg-room {
    color: rgba(255, 255, 255, 0.3);
    font-size: 14px;
    font-weight: 400;
    letter-spacing: 0.3px;
    line-height: 19px;
    display: inline-flex;
    align-items: center;
  }
  .dlg-room input[type='text'] {
    box-sizing: border-box;
    width: 70px;
    height: 31px;
    margin-left: 7px;
    padding: 0 10px;
    color: rgba(255, 255, 255, 0.8);
    font-size: 10px;
    letter-spacing: 0.3px;
    line-height: 14px;
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 18.5px;
    background: transparent;
    text-transform: uppercase;
  }
  .dlg-room input[type='text']:hover,
  .dlg-room input[type='text']:focus {
    outline: none;
    border-color: rgba(89, 115, 255, 0.45);
  }
  .dlg-no-data {
    margin: 0 -10px;
    padding: 9px 10px;
    border-radius: 18.5px;
    background-color: rgba(255, 255, 255, 0.02);
    color: #5e6063;
    font-size: 14px;
    font-weight: 400;
    letter-spacing: 0.3px;
    text-align: left;
  }

  /* Official .app-market-table pill-row flex table (exact match to MatTable inside dlg-resource-orders) */
  .om-table {
    position: relative;
    z-index: 1;
    overflow-y: auto;
    max-height: 400px;
    margin: 0 -10px;
    background: none;
    font-family: Roboto, sans-serif;
  }
  .om-header-row,
  .om-row {
    display: flex;
    align-items: center;
    padding: 0;
  }
  .om-header-row {
    position: sticky;
    top: 0;
    z-index: 2;
    min-height: 26px;
    white-space: nowrap;
    background-color: #191b21;
  }
  .om-row {
    min-height: 38px;
    border-radius: 18.5px;
    transition: background-color 0.12s;
  }
  .om-row:nth-of-type(2n) {
    background-color: rgba(255, 255, 255, 0.02);
  }
  .om-row:hover {
    background-color: rgba(255, 255, 255, 0.05);
  }
  .om-hcell,
  .om-cell {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 10px;
    display: flex;
    align-items: center;
    white-space: nowrap;
  }
  .om-hcell {
    min-height: 26px;
    border: none;
    background: transparent;
    color: #5e6063;
    font-family: Roboto, sans-serif;
    font-size: 14px;
    font-weight: 400;
    letter-spacing: 0.3px;
    line-height: 19px;
    text-align: left;
    gap: 4px;
  }
  button.om-hcell {
    cursor: pointer;
  }
  button.om-hcell:hover {
    color: rgba(255, 255, 255, 0.72);
  }
  .om-arrow {
    font-size: 11px;
    color: rgba(255, 255, 255, 0.6);
  }
  .om-cell {
    overflow: visible;
    color: rgba(255, 255, 255, 0.8);
    font-size: 13px;
    font-weight: 300;
    letter-spacing: 0.4px;
    line-height: 18px;
    text-align: left;
    font-variant-numeric: tabular-nums;
  }
  .om-hcell._number,
  .om-cell._number {
    justify-content: flex-end;
  }
  .om-hcell._id,
  .om-cell._id {
    flex: 1.7 0 175px;
    min-width: 175px;
  }
  .om-id-btn {
    background: none;
    border: none;
    padding: 0;
    color: rgba(255, 255, 255, 0.8);
    font-family: Roboto, sans-serif;
    font-size: 10px;
    font-weight: 300;
    letter-spacing: 0.3px;
    line-height: 14px;
    cursor: pointer;
    text-align: left;
  }
  .om-id-btn:hover {
    color: #ffffff;
    text-decoration: underline;
  }
  .om-hcell._room,
  .om-cell._room {
    flex: 0.7 0 72px;
    max-width: 80px;
  }
  .om-hcell._range,
  .om-cell._range {
    flex: 0.6 0 64px;
    max-width: 80px;
  }
  .om-hcell._act,
  .om-cell._act {
    flex: 0 0 62px;
    max-width: 62px;
  }
  .om-link {
    display: inline-block;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
    color: #5973ff;
    font-family: inherit;
    font-size: 13px;
    font-weight: 300;
    text-shadow: 0 0 40px #5973ff;
    transition: all 0.3s ease;
  }
  .om-link::after {
    content: '';
    display: block;
    width: 10%;
    border-bottom: 1px solid transparent;
    transition: all 0.3s;
  }
  .om-link:hover {
    color: #6c82ff;
    text-shadow: 0 0 30px #6c82ff;
  }
  .om-link:hover::after {
    width: 100%;
    border-bottom: 1px solid rgba(89, 114, 255, 0.6);
  }
  .om-date {
    opacity: 0.8;
    font-size: 9px;
    letter-spacing: 0.3px;
    line-height: 13px;
  }

  /* Cards & Tables (My Orders & History tabs) */
  .mkt-card {
    background: #22242b;
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 4px;
    box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
    overflow: hidden;
  }
  .table-empty,
  .mkt-loading {
    padding: 28px 16px;
    text-align: center;
    color: rgba(255, 255, 255, 0.45);
    font-size: 13px;
  }
  .sell-h { color: #82e09b !important; }
  .buy-h { color: #88a4ff !important; }

  .table-wrap {
    overflow-x: auto;
  }
  .mkt-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }
  .mkt-table th {
    text-align: left;
    padding: 9px 12px;
    font-size: 11px;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.42);
    text-transform: uppercase;
    letter-spacing: 0.4px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    white-space: nowrap;
  }
  .mkt-table td {
    padding: 8px 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    vertical-align: middle;
  }
  .mkt-table tbody tr:hover {
    background: rgba(255, 255, 255, 0.03);
  }
  .mkt-table tbody tr.inactive-row {
    opacity: 0.5;
  }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .mono { font-family: var(--font-mono); font-size: 12px; }
  .bright { color: #eee; }
  .dim { color: rgba(255, 255, 255, 0.45); }
  .nowrap { white-space: nowrap; }
  .pos { color: #82e09b; }
  .neg { color: #ff7b7b; }
  .amber { color: #ffd180; }

  .room-link {
    background: none;
    border: none;
    padding: 0;
    color: #6ab0f3;
    font-size: 12px;
    cursor: pointer;
  }
  .room-link:hover {
    text-decoration: underline;
    color: #9ac9f9;
  }
  .res-link {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    background: none;
    border: none;
    padding: 0;
    color: #ddd;
    font: inherit;
    cursor: pointer;
  }
  .res-link:hover {
    color: #fff;
    text-decoration: underline;
  }
  .res-link.inline {
    gap: 4px;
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
    color: rgba(255, 255, 255, 0.65);
  }
  .pane-info b { color: #fff; }
  .pane-info b.amber { color: #ffd180; }
  .my-shard-head {
    margin-top: 8px;
    font-size: 18px;
    font-weight: 600;
    color: #fff;
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .shard-note {
    font-size: 15px;
    font-weight: 400;
    color: rgba(174, 176, 190, 0.5);
  }
  .type-pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 3px;
  }
  .type-pill.sell { background: rgba(130, 224, 155, 0.14); color: #82e09b; }
  .type-pill.buy { background: rgba(136, 164, 255, 0.14); color: #88a4ff; }
  .active-yn { font-size: 12px; font-weight: 500; }
  .active-yn.yes { color: #82e09b; }
  .active-yn.no { color: #ff7b7b; }

  .details-cell {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .no-data-card,
  .no-data-inner {
    padding: 40px 24px;
    text-align: center;
  }
  .no-data-card h2,
  .no-data-inner h2 {
    margin: 0 0 8px;
    font-size: 18px;
    font-weight: 400;
    color: rgba(226, 226, 226, 0.85);
  }
  .no-data-card p,
  .no-data-inner p {
    margin: 0;
    font-size: 13px;
    color: rgba(226, 226, 226, 0.5);
  }

  .history-footer {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
    padding: 8px 0 12px;
  }
  .hf-btn {
    background: none;
    border: none;
    padding: 6px 14px;
    color: #88a4ff;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
  }
  .hf-btn:hover:not(:disabled) { color: #fff; text-decoration: underline; }
  .hf-btn:disabled { color: rgba(255, 255, 255, 0.2); cursor: not-allowed; }
  .hf-line { width: 1px; height: 16px; background: rgba(255, 255, 255, 0.14); }

  .mkt-banner.warn {
    padding: 10px 14px;
    border-radius: 3px;
    background: rgba(236, 58, 60, 0.14);
    border-left: 3px solid #ec3a3c;
    color: #ff9e9e;
    font-size: 12.5px;
  }

  /* Quick Deal buttons & modal (styled to sit cleanly inside official pill rows) */
  .deal-btn {
    padding: 2px 10px;
    border-radius: 12px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid transparent;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
  }
  .deal-btn.buy {
    background: rgba(128, 212, 123, 0.12);
    border-color: rgba(128, 212, 123, 0.35);
    color: #80d47b;
  }
  .deal-btn.buy:hover:not(:disabled) {
    background: #3d9a57;
    border-color: #47b165;
    color: #fff;
  }
  .deal-btn.sell {
    background: rgba(89, 115, 255, 0.14);
    border-color: rgba(89, 115, 255, 0.38);
    color: #8ca0ff;
  }
  .deal-btn.sell:hover:not(:disabled) {
    background: #5973ff;
    border-color: #6c82ff;
    color: #fff;
  }
  .deal-btn:disabled {
    opacity: 0.25;
    cursor: not-allowed;
  }

  .mkt-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 260;
    background: rgba(16, 17, 21, 0.65);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .mkt-modal-wrap {
    width: 100%;
    max-width: 460px;
    outline: none;
  }
  .mkt-modal {
    width: 100%;
    background: radial-gradient(circle, #1d2028 0%, #17191f 100%);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 5px;
    box-shadow:
      0 0 40px 0 rgba(236, 58, 60, 0.05),
      0 0 80px 0 rgba(74, 95, 210, 0.22),
      0 18px 50px rgba(0, 0, 0, 0.72);
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    color: #ccc;
  }
  .mm-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .mm-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mm-title-row h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 500;
    color: #fff;
  }
  .mm-close {
    background: none;
    border: none;
    color: rgba(255, 255, 255, 0.45);
    font-size: 20px;
    cursor: pointer;
    line-height: 1;
    padding: 2px 4px;
  }
  .mm-close:hover {
    color: #fff;
  }
  .mm-meta-strip {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    padding: 10px 12px;
    background: #16181e;
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 0.05);
  }
  .mm-meta-strip > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .mm-meta-strip .k {
    font-size: 10px;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.4);
  }
  .mm-meta-strip .v {
    font-size: 13px;
    color: #eee;
    font-weight: 500;
  }
  .mm-type-seg {
    display: flex;
    gap: 6px;
  }
  .mm-type-seg button {
    flex: 1;
    height: 32px;
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: #16181e;
    color: rgba(255, 255, 255, 0.55);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .mm-type-seg button.active-buy {
    background: rgba(89, 115, 255, 0.24);
    border-color: #5973ff;
    color: #fff;
  }
  .mm-type-seg button.active-sell {
    background: rgba(71, 177, 101, 0.22);
    border-color: #47b165;
    color: #82e09b;
  }
  .mm-row-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .mm-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .mm-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .mm-field label {
    font-size: 11.5px;
    color: rgba(255, 255, 255, 0.6);
  }
  .mm-field input,
  .mm-field select {
    height: 36px;
    padding: 0 10px;
    background: #14161b;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 4px;
    color: #eee;
    font-size: 13px;
  }
  .mm-field input:focus,
  .mm-field select:focus {
    outline: none;
    border-color: #5973ff;
  }
  .pct-btns {
    display: flex;
    gap: 4px;
  }
  .pct-btn {
    padding: 2px 7px;
    border-radius: 3px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.04);
    color: #bbb;
    font-size: 10.5px;
    cursor: pointer;
  }
  .pct-btn:hover {
    background: rgba(89, 115, 255, 0.22);
    border-color: rgba(89, 115, 255, 0.5);
    color: #fff;
  }
  .mm-summary {
    padding: 10px 12px;
    background: rgba(255, 255, 255, 0.025);
    border-radius: 4px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12.5px;
  }
  .sum-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .sum-warn {
    font-size: 11.5px;
    color: #ff9a9a;
  }
  .mm-cmd-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    background: #111318;
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 4px;
  }
  .mm-cmd-box code {
    font-family: var(--font-mono);
    font-size: 11px;
    color: #a7ffeb;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .copy-cmd-btn {
    padding: 2px 8px;
    border-radius: 3px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.05);
    color: #ccc;
    font-size: 10.5px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .copy-cmd-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
  }
  .mm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
  .mm-btn {
    height: 34px;
    padding: 0 16px;
    border-radius: 4px;
    border: none;
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
  }
  .mm-btn.ghost {
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #ccc;
  }
  .mm-btn.ghost:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }
  .mm-btn.buy-solid {
    background: #3d9a57;
    color: #fff;
  }
  .mm-btn.buy-solid:hover:not(:disabled) {
    background: #47b165;
  }
  .mm-btn.sell-solid {
    background: #5973ff;
    color: #fff;
  }
  .mm-btn.sell-solid:hover:not(:disabled) {
    background: #6c82ff;
  }
  .mm-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
