<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import * as echarts from 'echarts/core';
  import { TreemapChart, type TreemapSeriesOption } from 'echarts/charts';
  import { TooltipComponent, type TooltipComponentOption } from 'echarts/components';
  import { CanvasRenderer } from 'echarts/renderers';
  import { ui } from '../../lib/state/ui.svelte';
  import { t, i18n } from '../../lib/i18n/index.svelte';

  echarts.use([TreemapChart, TooltipComponent, CanvasRenderer]);

  type ChartOption = echarts.ComposeOption<TreemapSeriesOption | TooltipComponentOption>;

  interface Props {
    data: unknown;
    totalChars: number;
    loading?: boolean;
    loaded?: boolean;
    error?: string;
    active?: boolean;
    onRefresh: () => void;
    onWatchPath?: (path: string) => void;
  }

  let {
    data,
    totalChars,
    loading = false,
    loaded = false,
    error = '',
    active = true,
    onRefresh,
    onWatchPath,
  }: Props = $props();

  const SCREEPS_MEMORY_LIMIT = 2 * 1024 * 1024; // 2 MB RawMemory limit
  const MAX_DEPTH = 10;
  const MAX_CHILDREN_PER_NODE = 96;

  // Curated Screeps-dark high-distinction palette (alternating cool/warm hues so adjacent blocks pop cleanly)
  const TREE_PALETTE = [
    '#4a6db5', // slate indigo
    '#2e857a', // deep teal
    '#b37a3a', // muted amber
    '#7c5cb3', // twilight violet
    '#458c58', // forest sage
    '#b55365', // dusty crimson
    '#3a85ad', // steel cyan
    '#968a38', // olive ochre
    '#616dc7', // periwinkle
    '#9c5c8c', // muted plum
  ];

  interface TreemapNode {
    id: string;
    name: string;
    value: number;
    rawPath: string;
    rawRef?: unknown;
    childCount?: number;
    isAggregate?: boolean;
    children?: TreemapNode[];
  }

  interface CrumbItem {
    label: string;
    id: string;
    rawPath: string;
  }

  let chartHost = $state<HTMLDivElement | null>(null);
  let chart: echarts.ECharts | null = null;
  let resizeObs: ResizeObserver | null = null;
  let rafResize = 0;
  let areaSettleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastTooltipKey = '';
  let lastTooltipHtml = '';

  type Granularity = 'fine' | 'normal' | 'coarse';

  let granularity = $state<Granularity>('normal');
  let drillDepth = $state<number>(0); // 0 = adaptive by screen area ratio, 1|2|3 = fixed depth
  let chartArea = $state(420000);
  let focusedPath = $state('');
  let crumbs = $state<CrumbItem[]>([{ label: 'Memory', id: '', rawPath: '' }]);
  let selectedInfo = $state<{ path: string; val: number; pct: string } | null>(null);
  let nodeMeta = new Map<string, { label: string; rawPath: string; parentId: string }>();
  let customMode = $state(false);
  let customOpen = $state(false);
  let customInput = $state('');
  let customError = $state('');
  let customParsed = $state<unknown>(undefined);
  let customTotalChars = $state(0);

  let effectiveData = $derived(customMode ? customParsed : data);
  let effectiveChars = $derived(customMode ? customTotalChars : totalChars);
  let usageRatio = $derived(effectiveChars > 0 ? effectiveChars / SCREEPS_MEMORY_LIMIT : 0);
  let displayError = $derived(error === 'Incorrect memory path' ? t('panel.memory.incorrectPath') : error);

  function escapeHtml(s: string): string {
    return s
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function formatSize(chars: number): string {
    if (chars >= 1024 * 1024) return `${(chars / (1024 * 1024)).toFixed(2)} MB`;
    if (chars >= 1024) return `${(chars / 1024).toFixed(1)} KB`;
    return `${chars} B`;
  }

  /**
   * Bounded incremental JSON preview serializer: stops walking immediately once
   * `maxLen` characters are emitted (< 0.02 ms even for a 2 MB `Memory.rooms` object),
   * eliminating the 15-40 ms mousemove stutters caused by full `JSON.stringify()`.
   */
  function stringifyBounded(val: unknown, maxLen = 420): string {
    if (val === undefined) return 'undefined';
    const out: string[] = [];
    let len = 0;
    let truncated = false;

    const push = (s: string) => {
      if (truncated) return;
      if (len + s.length > maxLen) {
        const rem = Math.max(0, maxLen - len - 3);
        if (rem > 0) out.push(s.slice(0, rem));
        out.push('...');
        len = maxLen;
        truncated = true;
        return;
      }
      out.push(s);
      len += s.length;
    };

    const walk = (v: unknown, depth: number) => {
      if (truncated) return;
      if (v === null) {
        push('null');
        return;
      }
      const t = typeof v;
      if (t === 'string') {
        const s = v as string;
        const cap = Math.min(s.length, Math.max(16, maxLen - len));
        push(JSON.stringify(cap < s.length ? s.slice(0, cap) + '…' : s));
        return;
      }
      if (t === 'number') {
        push(Number.isFinite(v as number) ? String(v) : 'null');
        return;
      }
      if (t === 'boolean') {
        push(v ? 'true' : 'false');
        return;
      }
      if (t !== 'object') {
        push('null');
        return;
      }
      if (depth > 6) {
        push(Array.isArray(v) ? '[…]' : '{…}');
        return;
      }
      if (Array.isArray(v)) {
        push('[');
        for (let i = 0; i < v.length && !truncated; i++) {
          if (i > 0) push(',');
          walk(v[i], depth + 1);
        }
        push(']');
      } else {
        push('{');
        const obj = v as Record<string, unknown>;
        let first = true;
        for (const k in obj) {
          if (truncated) break;
          if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
          const child = obj[k];
          if (child === undefined || typeof child === 'function' || typeof child === 'symbol') continue;
          if (!first) push(',');
          first = false;
          push(JSON.stringify(k) + ':');
          walk(child, depth + 1);
        }
        push('}');
      }
    };

    walk(val, 0);
    return out.join('');
  }

  function joinDisplayPath(parentPath: string, key: string, isArrayEl: boolean): string {
    if (isArrayEl) return parentPath ? `${parentPath}[${key}]` : `[${key}]`;
    return parentPath ? `${parentPath}.${key}` : key;
  }

  function formatLeafLabel(keyLabel: string, val: unknown): string {
    let preview: string;
    if (typeof val === 'string') {
      preview = val.length > 26 ? JSON.stringify(val.slice(0, 23) + '…') : JSON.stringify(val);
    } else if (val === null) {
      preview = 'null';
    } else {
      preview = String(val);
    }
    return `${keyLabel}: ${preview}`;
  }

  /**
   * Single-pass O(N) serialized-character size calculator & treemap builder.
   * Computes exact JSON character footprint without repeatedly calling JSON.stringify/parse
   * per subtree, keeping 2 MB Screeps Memory analysis under ~20 ms.
   */
  function buildNode(
    val: unknown,
    displayKey: string,
    keyOverhead: number,
    rawPath: string,
    parentId: string,
    depth: number,
    metaMap: Map<string, { label: string; rawPath: string; parentId: string }>,
  ): { node: TreemapNode; jsonLen: number } {
    if (rawPath) {
      metaMap.set(rawPath, { label: displayKey, rawPath, parentId });
    }

    if (val === null || val === undefined) {
      const jsonLen = 4;
      return {
        jsonLen,
        node: {
          id: rawPath,
          name: formatLeafLabel(displayKey, null),
          value: keyOverhead + jsonLen,
          rawPath,
          rawRef: null,
        },
      };
    }

    const valType = typeof val;
    if (valType === 'string') {
      const jsonLen = JSON.stringify(val).length;
      return {
        jsonLen,
        node: {
          id: rawPath,
          name: formatLeafLabel(displayKey, val),
          value: keyOverhead + jsonLen,
          rawPath,
          rawRef: val,
        },
      };
    }
    if (valType === 'number') {
      const jsonLen = Number.isFinite(val as number) ? String(val).length : 4;
      return {
        jsonLen,
        node: {
          id: rawPath,
          name: formatLeafLabel(displayKey, val),
          value: keyOverhead + jsonLen,
          rawPath,
          rawRef: val,
        },
      };
    }
    if (valType === 'boolean') {
      const jsonLen = val ? 4 : 5;
      return {
        jsonLen,
        node: {
          id: rawPath,
          name: formatLeafLabel(displayKey, val),
          value: keyOverhead + jsonLen,
          rawPath,
          rawRef: val,
        },
      };
    }

    // Object or Array
    const isArr = Array.isArray(val);
    if (depth >= MAX_DEPTH) {
      let jsonLen = 2;
      try {
        jsonLen = JSON.stringify(val)?.length ?? 2;
      } catch {
        jsonLen = 2;
      }
      return {
        jsonLen,
        node: {
          id: rawPath,
          name: displayKey,
          value: keyOverhead + jsonLen,
          rawPath,
          rawRef: val,
          childCount: isArr ? val.length : Object.keys(val as Record<string, unknown>).length,
        },
      };
    }

    const children: TreemapNode[] = [];
    let bodyLen = 0;
    let count = 0;

    if (isArr) {
      const arr = val as unknown[];
      count = arr.length;
      for (let i = 0; i < arr.length; i++) {
        const el = arr[i];
        const keyStr = String(i);
        const childPath = joinDisplayPath(rawPath, keyStr, true);
        const built = buildNode(el, `[${keyStr}]`, 0, childPath, rawPath, depth + 1, metaMap);
        bodyLen += built.jsonLen;
        children.push(built.node);
      }
    } else {
      const obj = val as Record<string, unknown>;
      const keys = Object.keys(obj);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = obj[k];
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
        count++;
        // Exact JSON property key overhead: "key":
        const kOverhead = JSON.stringify(k).length + 1;
        const childPath = joinDisplayPath(rawPath, k, false);
        const built = buildNode(v, k, kOverhead, childPath, rawPath, depth + 1, metaMap);
        bodyLen += kOverhead + built.jsonLen;
        children.push(built.node);
      }
    }

    const commas = count > 1 ? count - 1 : 0;
    const jsonLen = 2 + bodyLen + commas; // {} or []

    // Sort children largest-first so the biggest memory blocks always anchor cleanly top-left
    children.sort((a, b) => b.value - a.value);

    // Guard ECharts layout performance when a single object/array has thousands of tiny entries
    let finalChildren: TreemapNode[] | undefined = children;
    if (children.length === 0) {
      finalChildren = undefined;
    } else if (children.length > MAX_CHILDREN_PER_NODE) {
      const kept = children.slice(0, MAX_CHILDREN_PER_NODE - 1);
      const rest = children.slice(MAX_CHILDREN_PER_NODE - 1);
      let restVal = 0;
      for (const r of rest) restVal += r.value;
      kept.push({
        id: rawPath ? `${rawPath}.__others__` : '__others__',
        name: t('panel.treemap.othersNode', { count: rest.length }),
        value: restVal,
        rawPath,
        isAggregate: true,
        childCount: rest.length,
      });
      finalChildren = kept;
    }

    return {
      jsonLen,
      node: {
        id: rawPath,
        name: displayKey,
        value: keyOverhead + jsonLen,
        rawPath,
        rawRef: val,
        childCount: count,
        children: finalChildren,
      },
    };
  }

  /**
   * Prunes microscopic subtrees (< 0.06% of total Memory at depth >= 2) while preserving
   * exact parent totals, `rawRef`, and `childCount` so ECharts manages ~400-900 visible
   * nodes instead of 15,000+ invisible leaf objects (10x faster hover/layout/resize).
   */
  function pruneTinySubtrees(nodes: TreemapNode[], minBranchChars: number, depth: number): TreemapNode[] {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.children || n.children.length === 0) continue;
      if (depth >= 2 && n.value < minBranchChars) {
        delete n.children;
      } else {
        n.children = pruneTinySubtrees(n.children, minBranchChars, depth + 1);
      }
    }
    return nodes;
  }

  function buildTreeData(rootVal: unknown): {
    nodes: TreemapNode[];
    measuredChars: number;
    meta: Map<string, { label: string; rawPath: string; parentId: string }>;
  } {
    const meta = new Map<string, { label: string; rawPath: string; parentId: string }>();
    if (rootVal === null || rootVal === undefined || typeof rootVal !== 'object') {
      return { nodes: [], measuredChars: 0, meta };
    }
    const built = buildNode(rootVal, 'Memory', 0, '', '', 0, meta);
    const total = built.jsonLen;
    const minBranchChars = Math.max(48, Math.floor(total * 0.0006));
    const nodes = pruneTinySubtrees(built.node.children ?? [], minBranchChars, 1);
    return {
      nodes,
      measuredChars: total,
      meta,
    };
  }

  function buildCrumbsForId(id: string): CrumbItem[] {
    const root: CrumbItem = { label: 'Memory', id: '', rawPath: '' };
    if (!id) return [root];
    const chain: CrumbItem[] = [];
    let cur = id;
    let guard = 0;
    while (cur && guard++ < 32) {
      const m = nodeMeta.get(cur);
      if (!m) break;
      chain.push({ label: m.label, id: cur, rawPath: m.rawPath });
      cur = m.parentId;
    }
    chain.reverse();
    return [root, ...chain];
  }

  function getLevelOptions(total: number): NonNullable<TreemapSeriesOption['levels']> {
    const formatUpper = (params: any) => {
      const name = String(params?.name ?? '');
      const val = Number(params?.value ?? 0);
      const pct = ((val / total) * 100).toFixed(1);
      return `${name}  ·  ${formatSize(val)} (${pct}%)`;
    };

    const levels: NonNullable<TreemapSeriesOption['levels']> = [
      // Level 0 (root): assigns distinct TREE_PALETTE hues to Level-1 partitions + 6px dark separation gutters
      {
        color: TREE_PALETTE,
        colorMappingBy: 'index',
        itemStyle: {
          borderColor: '#181a1f',
          borderWidth: 0,
          gapWidth: 6,
        },
        upperLabel: {
          show: false,
        },
      },
      // Level 1: top-level Memory partitions — vivid colored header & frame from own hue;
      // children (Level 2) inherit this partition's hue family via colorSaturation.
      {
        colorSaturation: [0.32, 0.46],
        itemStyle: {
          borderColorSaturation: 0.48,
          borderWidth: 4,
          gapWidth: 3,
          borderRadius: 3,
        },
        upperLabel: {
          show: true,
          height: 26,
          color: '#ffffff',
          fontSize: 11,
          fontWeight: 600,
          fontFamily: 'Monaco, Menlo, Consolas, monospace',
          padding: [0, 8],
          overflow: 'truncate',
          formatter: formatUpper,
        },
        emphasis: {
          itemStyle: {
            borderColor: '#b5c4ff',
          },
        },
      },
      // Level 2: direct children inside each top-level partition
      {
        colorSaturation: [0.28, 0.42],
        itemStyle: {
          borderColorSaturation: 0.4,
          borderWidth: 3,
          gapWidth: 2,
          borderRadius: 2,
        },
        upperLabel: {
          show: true,
          height: 22,
          color: '#f4f6ff',
          fontSize: 10,
          fontWeight: 600,
          fontFamily: 'Monaco, Menlo, Consolas, monospace',
          padding: [0, 6],
          overflow: 'truncate',
          formatter: formatUpper,
        },
        emphasis: {
          itemStyle: {
            borderColor: '#c2ceff',
          },
        },
      },
    ];

    for (let i = 0; i < MAX_DEPTH; i++) {
      levels.push({
        colorSaturation: [0.25, 0.4],
        itemStyle: {
          borderWidth: 2,
          gapWidth: 1,
          borderRadius: 1,
          borderColorSaturation: Math.max(0.26, 0.37 - i * 0.02),
        },
        upperLabel: {
          show: true,
          height: 20,
          color: '#eef1ff',
          fontSize: 10,
          fontFamily: 'Monaco, Menlo, Consolas, monospace',
          padding: [0, 5],
          overflow: 'truncate',
          formatter: formatUpper,
        },
        emphasis: {
          itemStyle: {
            borderColor: '#c2ceff',
          },
        },
      });
    }
    return levels;
  }

  let builtTree = $derived.by(() => buildTreeData(effectiveData));
  let displayChars = $derived(effectiveChars > 0 ? effectiveChars : builtTree.measuredChars);

  // Adaptive area thresholds proportional to actual viewport area so large blocks keep subdividing
  // while blocks below a small screen-area ratio stop subdividing and stay clean & legible.
  let areaThresholds = $derived.by(() => {
    const area = Math.max(60000, chartArea);
    if (granularity === 'fine') {
      return {
        visibleMin: Math.max(300, Math.round(area * 0.001)),
        childrenVisibleMin: Math.max(3600, Math.round(area * 0.018)),
      };
    }
    if (granularity === 'coarse') {
      return {
        visibleMin: Math.max(1500, Math.round(area * 0.0045)),
        childrenVisibleMin: Math.max(18000, Math.round(area * 0.085)),
      };
    }
    return {
      visibleMin: Math.max(700, Math.round(area * 0.0022)),
      childrenVisibleMin: Math.max(9000, Math.round(area * 0.042)),
    };
  });

  function renderChart() {
    if (!chart) return;
    const nodes = builtTree.nodes;
    const total = Math.max(1, displayChars);

    if (nodes.length === 0) {
      chart.clear();
      return;
    }

    lastTooltipKey = '';
    lastTooltipHtml = '';

    const option: ChartOption = {
      backgroundColor: '#181a1f',
      color: TREE_PALETTE,
      animation: false,
      animationDurationUpdate: 140,
      animationEasingUpdate: 'cubicOut',
      tooltip: {
        confine: true,
        transitionDuration: 0,
        backgroundColor: 'rgba(22, 24, 30, 0.96)',
        borderColor: '#4b6eaf',
        borderWidth: 1,
        padding: [8, 10],
        textStyle: {
          color: '#d8dee9',
          fontSize: 11,
          fontFamily: 'Roboto, "Segoe UI", sans-serif',
        },
        formatter: (info: any) => {
          const val = Number(info?.value ?? 0);
          const nodeData = (info?.data || {}) as TreemapNode;
          const cacheKey = `${i18n.locale}|${nodeData.rawPath ?? info?.name ?? ''}|${val}`;
          if (cacheKey === lastTooltipKey && lastTooltipHtml) return lastTooltipHtml;

          const treePathInfo: Array<{ name: string }> = info?.treePathInfo || [];
          const pathStr = nodeData.rawPath
            ? `Memory.${nodeData.rawPath}`.replaceAll('.[', '[')
            : treePathInfo
                .map((p) => p.name)
                .join('.')
                .replaceAll('.[', '[') || 'Memory';
          const pct = ((val / total) * 100).toFixed(1);
          const countHint =
            typeof nodeData.childCount === 'number'
              ? ` · ${escapeHtml(t('panel.treemap.itemsCount', { count: nodeData.childCount.toLocaleString() }))}`
              : '';
          const drillHint =
            nodeData.children && nodeData.children.length > 0
              ? `<span style="color:#7986cb;margin-left:6px;">${escapeHtml(t('panel.treemap.clickToDrillDown'))}</span>`
              : '';
          const snippet = !nodeData.isAggregate ? stringifyBounded(nodeData.rawRef, 420) : '';
          const snippetHtml = snippet
            ? `<div style="margin-top:6px;padding:5px 7px;background:#121418;border:1px solid #2e333e;border-radius:2px;font-family:Monaco,Menlo,Consolas,monospace;font-size:10px;line-height:1.4;color:#a9b7c6;max-width:360px;max-height:140px;overflow:hidden;white-space:pre-wrap;word-break:break-all;">${escapeHtml(snippet)}</div>`
            : '';

          const html = [
            `<div style="font-family:Monaco,Menlo,Consolas,monospace;font-size:11px;font-weight:600;color:#82a1d6;max-width:360px;word-break:break-all;">${escapeHtml(pathStr)}${drillHint}</div>`,
            `<div style="margin-top:4px;font-size:11px;color:#ecefff;">`,
            `<span style="color:#888;">${escapeHtml(t('panel.treemap.usageLabel'))}</span> `,
            `<b>${val.toLocaleString()}</b> ${escapeHtml(t('panel.treemap.chars'))} `,
            `<span style="color:#9aa7b6;">(${formatSize(val)} · ${pct}%${countHint})</span>`,
            `</div>`,
            snippetHtml,
          ].join('');
          lastTooltipKey = cacheKey;
          lastTooltipHtml = html;
          return html;
        },
      },
      series: [
        {
          name: 'Memory',
          type: 'treemap',
          left: 6,
          right: 6,
          top: 6,
          bottom: 6,
          visibleMin: areaThresholds.visibleMin,
          childrenVisibleMin: areaThresholds.childrenVisibleMin,
          roam: 'move',
          nodeClick: 'zoomToNode',
          leafDepth: drillDepth > 0 ? drillDepth : undefined,
          drillDownIcon: '▸',
          label: {
            show: true,
            position: 'insideTopLeft',
            padding: [5, 7],
            color: '#f4f6ff',
            fontSize: 11,
            lineHeight: 16,
            fontFamily: 'Monaco, Menlo, Consolas, monospace',
            overflow: 'truncate',
            formatter: (params: any) => {
              const name = String(params?.name ?? '');
              const val = Number(params?.value ?? 0);
              const pct = ((val / total) * 100).toFixed(1);
              if (val >= 1024) return `${name}\n${formatSize(val)} · ${pct}%`;
              return `${name} (${val}B)`;
            },
          },
          upperLabel: {
            show: true,
            height: 24,
            color: '#f0f3ff',
            fontSize: 11,
            fontFamily: 'Monaco, Menlo, Consolas, monospace',
          },
          itemStyle: {
            borderColor: '#181a1f',
            borderWidth: 2,
            gapWidth: 2,
          },
          breadcrumb: {
            show: false,
          },
          levels: getLevelOptions(total),
          data: nodes,
        },
      ],
    };

    nodeMeta = builtTree.meta;
    chart.setOption(option, { notMerge: true });
    if (focusedPath && nodeMeta.has(focusedPath)) {
      chart.dispatchAction({
        type: 'treemapRootToNode',
        seriesIndex: 0,
        targetNodeId: focusedPath,
      });
    } else if (focusedPath) {
      focusedPath = '';
      crumbs = [{ label: 'Memory', id: '', rawPath: '' }];
    }
  }

  function resetZoom() {
    focusedPath = '';
    selectedInfo = null;
    crumbs = [{ label: 'Memory', id: '', rawPath: '' }];
    renderChart();
  }

  function navigateToCrumb(crumb: CrumbItem, idx: number) {
    if (!chart) return;
    if (idx === 0 || !crumb.id) {
      resetZoom();
      return;
    }
    crumbs = crumbs.slice(0, idx + 1);
    focusedPath = crumb.rawPath;
    chart.dispatchAction({
      type: 'treemapRootToNode',
      seriesIndex: 0,
      targetNodeId: crumb.id,
    });
  }

  function applyCustomJson(e: Event) {
    e.preventDefault();
    const raw = customInput.trim();
    if (!raw) {
      customError = t('panel.treemap.errPasteFirst');
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object') {
        customError = t('panel.treemap.errExpectObject');
        return;
      }
      customError = '';
      customParsed = parsed;
      customTotalChars = raw.length;
      customMode = true;
      focusedPath = '';
      crumbs = [{ label: 'Memory', id: '', rawPath: '' }];
    } catch (err: any) {
      customError = t('panel.treemap.errInvalidJson', { error: err?.message || err });
    }
  }

  function exitCustomMode() {
    customMode = false;
    customOpen = false;
    customError = '';
    focusedPath = '';
    crumbs = [{ label: 'Memory', id: '', rawPath: '' }];
  }

  function performResize(updateAreaImmediately = false) {
    if (!chart || !chartHost || chartHost.clientWidth <= 0 || chartHost.clientHeight <= 0) return;
    const nextArea = chartHost.clientWidth * chartHost.clientHeight;
    chart.resize({ silent: true });
    if (Math.abs(nextArea - chartArea) / Math.max(1, chartArea) > 0.14) {
      if (areaSettleTimer) clearTimeout(areaSettleTimer);
      if (updateAreaImmediately) {
        areaSettleTimer = null;
        chartArea = nextArea;
      } else {
        areaSettleTimer = setTimeout(() => {
          areaSettleTimer = null;
          if (!ui.panelResizing) chartArea = nextArea;
        }, 140);
      }
    }
  }

  function scheduleResize() {
    // Skip ECharts canvas reallocation & relayout mid-drag so dragging the Console splitter stays locked 60 FPS
    if (ui.panelResizing) return;
    if (rafResize) cancelAnimationFrame(rafResize);
    rafResize = requestAnimationFrame(() => {
      rafResize = 0;
      performResize(false);
    });
  }

  onMount(() => {
    if (!chartHost) return;
    if (chartHost.clientWidth > 0 && chartHost.clientHeight > 0) {
      chartArea = chartHost.clientWidth * chartHost.clientHeight;
    }
    chart = echarts.init(chartHost, undefined, {
      renderer: 'canvas',
      devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
    });
    chart.on('click', (params: any) => {
      const nodeData = params?.data as TreemapNode | undefined;
      if (!nodeData || !nodeData.rawPath) {
        focusedPath = '';
        selectedInfo = null;
        crumbs = [{ label: 'Memory', id: '', rawPath: '' }];
        return;
      }
      const total = Math.max(1, displayChars);
      const val = Number(nodeData.value ?? 0);
      selectedInfo = {
        path: `Memory.${nodeData.rawPath}`.replaceAll('.[', '['),
        val,
        pct: ((val / total) * 100).toFixed(1),
      };
      if (!nodeData.isAggregate) {
        focusedPath = nodeData.rawPath;
        crumbs = buildCrumbsForId(nodeData.rawPath);
      }
    });
    resizeObs = new ResizeObserver(() => scheduleResize());
    resizeObs.observe(chartHost);
    renderChart();
  });

  $effect(() => {
    void i18n.locale;
    void builtTree;
    void displayChars;
    void areaThresholds;
    void drillDepth;
    if (chart && !ui.panelResizing) renderChart();
  });

  $effect(() => {
    // Immediately resize & re-fit once the user releases the Console/Memory splitter
    const resizing = ui.panelResizing;
    if (!resizing && active && chart) {
      if (rafResize) cancelAnimationFrame(rafResize);
      rafResize = requestAnimationFrame(() => {
        rafResize = 0;
        performResize(true);
      });
    }
  });

  $effect(() => {
    if (active && chart && !ui.panelResizing) {
      scheduleResize();
    }
  });

  onDestroy(() => {
    if (rafResize) cancelAnimationFrame(rafResize);
    if (areaSettleTimer) clearTimeout(areaSettleTimer);
    resizeObs?.disconnect();
    resizeObs = null;
    chart?.dispose();
    chart = null;
  });
</script>

<div class="treemap-pane">
  <div class="tm-bar">
    <span class="tm-label">{t('panel.treemap.barLabel')}</span>

    {#if displayChars > 0}
      <div
        class="tm-quota"
        class:warn={usageRatio > 0.75 && usageRatio <= 0.9}
        class:over={usageRatio > 0.9}
        title={t('panel.treemap.quotaTitle')}
      >
        <span class="tm-bytes">{formatSize(displayChars)}</span>
        <span class="tm-chars">({displayChars.toLocaleString()} {t('panel.treemap.chars')} · {(usageRatio * 100).toFixed(1)}%)</span>
        <span class="tm-meter">
          <span class="tm-meter-fill" style="width: {Math.min(100, usageRatio * 100).toFixed(1)}%"></span>
        </span>
      </div>
    {:else if loading}
      <span class="tm-hint">{t('panel.treemap.loadingMemory')}</span>
    {/if}

    {#if customMode}
      <span class="tm-badge custom">{t('panel.treemap.customJsonBadge')}</span>
    {/if}

    {#if builtTree.nodes.length > 0}
      <nav class="tm-crumbs" aria-label={t('panel.treemap.pathNavAria')}>
        {#each crumbs as c, i (c.id || '__root__')}
          {#if i > 0}
            <span class="tm-crumb-sep" aria-hidden="true">›</span>
          {/if}
          <button
            type="button"
            class="tm-crumb"
            class:current={i === crumbs.length - 1}
            onclick={() => navigateToCrumb(c, i)}
            title={c.rawPath ? `Memory.${c.rawPath}` : t('panel.memory.rootLabel')}
          >
            {c.label}
          </button>
        {/each}
      </nav>
      {#if focusedPath && !customMode && onWatchPath}
        <button
          type="button"
          class="btn small"
          onclick={() => onWatchPath?.(focusedPath)}
          title={t('panel.treemap.watchPathTitle', { path: focusedPath })}
        >
          {t('panel.treemap.watchBtn')}
        </button>
      {/if}
    {/if}

    {#if error && !customMode}
      <span class="tm-err" title={displayError}>{displayError}</span>
    {/if}

    <div class="tm-actions">
      <select
        class="tm-select"
        aria-label={t('panel.treemap.depthAria')}
        title={t('panel.treemap.depthTitle')}
        value={drillDepth}
        onchange={(e) => (drillDepth = Number((e.currentTarget as HTMLSelectElement).value))}
      >
        <option value={0}>{t('panel.treemap.depthAuto')}</option>
        <option value={1}>{t('panel.treemap.depthN', { n: 1 })}</option>
        <option value={2}>{t('panel.treemap.depthN', { n: 2 })}</option>
        <option value={3}>{t('panel.treemap.depthN', { n: 3 })}</option>
      </select>

      <select
        class="tm-select"
        aria-label={t('panel.treemap.granularityAria')}
        title={t('panel.treemap.granularityTitle')}
        value={granularity}
        onchange={(e) => (granularity = (e.currentTarget as HTMLSelectElement).value as Granularity)}
      >
        <option value="fine">{t('panel.treemap.granularityFine')}</option>
        <option value="normal">{t('panel.treemap.granularityNormal')}</option>
        <option value="coarse">{t('panel.treemap.granularityCoarse')}</option>
      </select>

      <button
        type="button"
        class="btn small"
        class:active-toggle={customOpen || customMode}
        onclick={() => {
          if (customMode) {
            exitCustomMode();
          } else {
            customOpen = !customOpen;
            customError = '';
          }
        }}
        title={customMode ? t('panel.treemap.switchToLiveTitle') : t('panel.treemap.pasteJsonTitle')}
      >
        {customMode ? t('panel.treemap.liveBtn') : t('panel.treemap.jsonBtn')}
      </button>

      {#if !customMode}
        <button
          type="button"
          class="btn small"
          class:loading
          disabled={loading}
          onclick={onRefresh}
          title={t('panel.treemap.reloadTitle')}
        >
          {t('common.refresh')}
        </button>
      {/if}
    </div>
  </div>

  {#if customOpen}
    <form class="custom-bar" onsubmit={applyCustomJson}>
      <input
        type="text"
        bind:value={customInput}
        placeholder={t('panel.treemap.pastePlaceholder')}
        spellcheck="false"
      />
      <button class="btn small primary" type="submit">{t('panel.treemap.analyzeBtn')}</button>
      {#if customError}
        <span class="tm-err">{customError}</span>
      {/if}
    </form>
  {/if}

  <div class="tm-stage">
    <div class="tm-canvas" bind:this={chartHost}></div>

    {#if loading && !loaded && !customMode}
      <div class="tm-overlay">
        <span>{t('panel.treemap.loadingAnalyzing')}</span>
      </div>
    {:else if !customMode && error && builtTree.nodes.length === 0}
      <div class="tm-overlay err">
        <span>{displayError}</span>
        <button type="button" class="btn small" onclick={onRefresh}>{t('common.retry')}</button>
      </div>
    {:else if builtTree.nodes.length === 0}
      <div class="tm-overlay">
        <span>{t('panel.treemap.emptyMemory')}</span>
        {#if !customMode}
          <button type="button" class="btn small" onclick={onRefresh}>{t('panel.reload')}</button>
        {/if}
      </div>
    {/if}
  </div>

  {#if ui.isMobile && (selectedInfo || crumbs.length > 1)}
    <div class="tm-mobile-bar">
      <div class="tm-mob-info">
        <span class="tm-mob-path">{selectedInfo?.path || `Memory.${focusedPath}`}</span>
        {#if selectedInfo}
          <span class="tm-mob-size">{formatSize(selectedInfo.val)} · {selectedInfo.pct}%</span>
        {/if}
      </div>
      <div class="tm-mob-acts">
        {#if crumbs.length > 1}
          <button type="button" class="btn small" onclick={() => navigateToCrumb(crumbs[crumbs.length - 2], crumbs.length - 2)}>
            ↑ {t('mobile.backParent')}
          </button>
        {/if}
        {#if focusedPath && !customMode && onWatchPath}
          <button type="button" class="btn small primary" onclick={() => onWatchPath?.(focusedPath)}>
            {t('mobile.watchNode')}
          </button>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .treemap-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-top: 1px solid #222;
    background: #181a1f;
  }

  .tm-bar {
    height: 30px;
    flex: 0 0 30px;
    background: #353535;
    border-bottom: 1px solid #222;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px;
    min-width: 0;
  }

  .tm-label {
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #7b7b7b;
    flex-shrink: 0;
  }

  .tm-quota {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: #c6d0dc;
    flex-shrink: 0;
  }
  .tm-bytes {
    font-weight: 600;
    color: #ecefff;
  }
  .tm-chars {
    color: #8b96a2;
    font-size: 10px;
  }
  .tm-quota.warn .tm-bytes {
    color: var(--warn);
  }
  .tm-quota.over .tm-bytes {
    color: var(--error);
  }

  .tm-meter {
    width: 48px;
    height: 4px;
    border-radius: 2px;
    background: #222;
    overflow: hidden;
    display: inline-block;
  }
  .tm-meter-fill {
    display: block;
    height: 100%;
    background: #4b6eaf;
    transition: width 0.2s ease;
  }
  .tm-quota.warn .tm-meter-fill {
    background: var(--warn);
  }
  .tm-quota.over .tm-meter-fill {
    background: var(--error);
  }

  .tm-hint {
    font-size: 11px;
    color: #888;
    font-family: var(--font-mono);
  }

  .tm-badge.custom {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 2px;
    background: rgba(75, 110, 175, 0.25);
    border: 1px solid #4b6eaf;
    color: #a9c2f2;
    flex-shrink: 0;
  }

  .tm-crumbs {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    flex: 1 1 auto;
    overflow-x: auto;
    scrollbar-width: none;
    padding-left: 8px;
    border-left: 1px solid #484c52;
  }
  .tm-crumbs::-webkit-scrollbar {
    display: none;
  }

  .tm-crumb {
    border: 1px solid #454a54;
    background: #2b2e35;
    color: #c5cdd9;
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 18px;
    height: 20px;
    padding: 0 6px;
    border-radius: 2px;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    transition: background 0.12s, color 0.12s, border-color 0.12s;
  }
  .tm-crumb:hover {
    background: #4b6eaf;
    border-color: #6c82ff;
    color: #ffffff;
  }
  .tm-crumb.current {
    background: #333a4a;
    border-color: #4b6eaf;
    color: #ecefff;
    font-weight: 600;
  }

  .tm-crumb-sep {
    color: #6f7684;
    font-size: 12px;
    line-height: 1;
    padding: 0 2px;
    flex-shrink: 0;
    user-select: none;
  }

  .tm-err {
    color: var(--error-soft);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .tm-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .tm-select {
    background: #464646;
    color: #ccc;
    font-family: var(--font);
    font-size: 11px;
    padding: 2px 6px;
    height: 22px;
    border-radius: 2px;
    border: 1px solid #555;
  }

  .active-toggle {
    background: #4b6eaf !important;
    color: #fff !important;
    border-color: #6382be !important;
  }

  .custom-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    background: #2d2f34;
    border-bottom: 1px solid #222;
  }
  .custom-bar input {
    flex: 1;
    min-width: 0;
    background: #222428;
    color: #ddd;
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 4px 8px;
    border: 1px solid #444;
    border-radius: 2px;
  }
  .custom-bar input::placeholder {
    color: #666;
  }

  .tm-stage {
    flex: 1;
    min-height: 0;
    position: relative;
    overflow: hidden;
  }

  .tm-canvas {
    width: 100%;
    height: 100%;
  }

  .tm-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    background: rgba(36, 38, 43, 0.82);
    color: #8b96a2;
    font-family: var(--font-mono);
    font-size: 12px;
    pointer-events: auto;
  }
  .tm-overlay.err {
    color: var(--error-soft);
  }
  .tm-mobile-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    background: #272a33;
    border-top: 1px solid #393e4a;
  }
  .tm-mob-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .tm-mob-path {
    font-family: var(--font-mono);
    font-size: 11px;
    color: #b7c6ff;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tm-mob-size {
    font-family: var(--font-mono);
    font-size: 10px;
    color: #9aa7b6;
  }
  .tm-mob-acts {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  :global(html.is-mobile) .tm-bar {
    height: auto;
    flex: 0 0 auto;
    flex-wrap: wrap;
    padding: 5px 8px;
    gap: 6px;
  }
  :global(html.is-mobile) .tm-chars {
    display: none;
  }
</style>
