<script lang="ts">
  import { RESOURCE_NAMES, resourceColor, resourceTier } from '../../lib/game/format';

  interface Props {
    resource: string;
    showTier?: boolean;
  }

  let { resource, showTier = false }: Props = $props();

  const BASE_MINERALS = new Set(['H', 'O', 'U', 'L', 'K', 'Z', 'X', 'G']);
  const BARS = new Set([
    'battery',
    'utrium_bar',
    'lemergium_bar',
    'keanium_bar',
    'zynthium_bar',
    'purifier',
    'oxidant',
    'reductant',
    'ghodium_melt',
    'composite',
    'crystal',
    'liquid',
  ]);
  const COMMODITIES = new Set([
    'silicon', 'wire', 'switch', 'transistor', 'microchip', 'circuit', 'device',
    'metal', 'alloy', 'tube', 'fixtures', 'frame', 'hydraulics', 'machine',
    'biomass', 'cell', 'phlegm', 'tissue', 'muscle', 'organoid', 'organism',
    'mist', 'condensate', 'concentrate', 'extract', 'spirit', 'emanation', 'essence',
  ]);

  const FILL_MAP: Record<string, { bg: string; fg: string; bd: string }> = {
    H: { bg: '#4d4d4d', fg: '#e6e6e6', bd: '#cccccc' },
    O: { bg: '#4d4d4d', fg: '#e6e6e6', bd: '#cccccc' },
    U: { bg: '#1b617f', fg: '#88d6f7', bd: '#50d7f9' },
    L: { bg: '#265c3a', fg: '#89f4a5', bd: '#00f4a2' },
    K: { bg: '#331a80', fg: '#b89cff', bd: '#a071ff' },
    Z: { bg: '#594d33', fg: '#f7d492', bd: '#fdd388' },
    X: { bg: '#4f2626', fg: '#ff8a8a', bd: '#ff7b7b' },
    G: { bg: '#555555', fg: '#ffffff', bd: '#ffffff' },
    OH: { bg: '#444444', fg: '#e6e6e6', bd: '#bbbbbb' },
    ZK: { bg: '#473645', fg: '#e6c8df', bd: '#d0b4c8' },
    UL: { bg: '#1e524a', fg: '#8cf0de', bd: '#4ae6ca' },
  };

  function resolvePalette(r: string): { bg: string; fg: string; bd: string } {
    if (FILL_MAP[r]) return FILL_MAP[r];
    if (r === 'battery') return { bg: '#5a4f1b', fg: '#ffe56d', bd: '#ffe56d' };
    if (r === 'purifier') return { bg: '#4f2626', fg: '#ff8a8a', bd: '#ff7b7b' };
    if (r === 'reductant' || r === 'oxidant' || r === 'composite' || r === 'crystal' || r === 'liquid') {
      return { bg: '#3f3f3f', fg: '#e2e2e2', bd: '#b8b8b8' };
    }
    if (r === 'ghodium_melt') return { bg: '#4e4e4e', fg: '#ffffff', bd: '#ffffff' };
    if (r.includes('utrium') || /U/.test(r)) return FILL_MAP.U;
    if (r.includes('lemergium') || /L/.test(r)) return FILL_MAP.L;
    if (r.includes('keanium') || /K/.test(r)) return FILL_MAP.K;
    if (r.includes('zynthium') || /Z/.test(r)) return FILL_MAP.Z;
    if (/G/.test(r)) return FILL_MAP.G;
    const c = resourceColor(r);
    return { bg: `${c}2a`, fg: c, bd: c };
  }

  let palette = $derived(resolvePalette(resource));
  let tier = $derived(resourceTier(resource));
  let tooltip = $derived(RESOURCE_NAMES[resource] ? `${RESOURCE_NAMES[resource]} (${resource})` : resource);
  let isBase = $derived(BASE_MINERALS.has(resource));
  let isBar = $derived(BARS.has(resource));
  let isCommodity = $derived(COMMODITIES.has(resource));
  let displayLabel = $derived(resource.replace(/_/g, ' '));
</script>

<span class="res-badge-wrap" title={tooltip}>
  {#if resource === 'energy'}
    <span class="ico-energy" aria-label="Energy">
      <svg viewBox="0 0 18 18" class="ico-svg">
        <circle cx="9" cy="9" r="6.5" fill="#ffe56d" stroke="#8f7822" stroke-width="1.5" />
        <circle cx="7.5" cy="7.5" r="2.2" fill="#fff7c2" opacity="0.7" />
      </svg>
    </span>
  {:else if resource === 'power'}
    <span class="ico-power" aria-label="Power">
      <svg viewBox="0 0 18 18" class="ico-svg">
        <circle cx="9" cy="9" r="6.5" fill="#f41f33" stroke="#7d0914" stroke-width="1.5" />
        <circle cx="9" cy="9" r="3" fill="#ff7c89" opacity="0.7" />
      </svg>
    </span>
  {:else if resource === 'ops'}
    <span class="ico-ops" aria-label="Ops">
      <svg viewBox="0 0 18 18" class="ico-svg">
        <polygon points="9,1.8 16,9 9,16.2 2,9" fill="#f042c7" stroke="#781061" stroke-width="1.4" />
        <polygon points="9,5 12.5,9 9,13 5.5,9" fill="#ffb3ef" opacity="0.55" />
      </svg>
    </span>
  {:else if resource === 'cpuUnlock'}
    <img class="acc-ico" src="/icons/resource-cpu-unlock.svg" alt="CPU Unlock" />
  {:else if resource === 'pixel'}
    <img class="acc-ico" src="/icons/resource-pixel.svg" alt="Pixel" />
  {:else if resource === 'accessKey'}
    <img class="acc-ico" src="/icons/resource-access-key.svg" alt="Access Key" />
  {:else if isBase}
    <span
      class="tag-mineral"
      style="background:{palette.bg};color:{palette.fg};border-color:{palette.bd}"
    >
      {resource}
    </span>
  {:else if isBar}
    <span
      class="tag-bar"
      style="background:{palette.bg};color:{palette.fg};border-color:{palette.bd}"
    >
      {displayLabel}
    </span>
  {:else if isCommodity}
    <span
      class="tag-commodity"
      style="background:{palette.bg};color:{palette.fg};border-color:{palette.bd}"
    >
      {displayLabel}
    </span>
  {:else}
    <span
      class="tag-compound"
      class:t3={tier === 'T3'}
      class:t2={tier === 'T2'}
      style="background:{palette.bg};color:{palette.fg};border-color:{palette.bd}"
    >
      {resource}
    </span>
  {/if}
  {#if showTier && tier}
    <span class="tier-pill tier-{tier.toLowerCase()}">{tier}</span>
  {/if}
</span>

<style>
  .res-badge-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    vertical-align: middle;
    line-height: 1;
  }
  .ico-energy,
  .ico-power,
  .ico-ops {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    flex-shrink: 0;
  }
  .ico-svg {
    width: 15px;
    height: 15px;
    display: block;
  }
  .acc-ico {
    height: 15px;
    width: auto;
    display: inline-block;
    vertical-align: middle;
  }
  /* Official circular base mineral icon (H, O, U, L, K, Z, X, G) */
  .tag-mineral {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    border-radius: 50%;
    border: 1.5px solid;
    font-family: Roboto, sans-serif;
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
    flex-shrink: 0;
  }
  /* Official pill badge for chemical compounds (UH, UH2O, XUH2O, OH, ZK, UL) */
  .tag-compound {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 16px;
    padding: 0 5px;
    border-radius: 3px;
    border: 1.5px solid;
    font-family: Roboto, sans-serif;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.25px;
    line-height: 1;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
    white-space: nowrap;
  }
  .tag-compound.t3 {
    box-shadow: 0 0 5px rgba(255, 255, 255, 0.18), inset 0 0 0 0.5px rgba(255, 255, 255, 0.25);
  }
  /* Official rectangular ingot tag for bars & battery */
  .tag-bar {
    display: inline-flex;
    align-items: center;
    height: 16px;
    padding: 0 5px;
    border-radius: 2px;
    border: 1.5px solid;
    font-family: Roboto, sans-serif;
    font-size: 9.5px;
    font-weight: 600;
    line-height: 1;
    text-transform: lowercase;
    white-space: nowrap;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 1px 2px rgba(0, 0, 0, 0.5);
  }
  /* Commodity tag */
  .tag-commodity {
    display: inline-flex;
    align-items: center;
    height: 16px;
    padding: 0 6px;
    border-radius: 8px;
    border: 1px solid;
    font-family: Roboto, sans-serif;
    font-size: 9.5px;
    font-weight: 600;
    line-height: 1;
    text-transform: lowercase;
    white-space: nowrap;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  }
  .tier-pill {
    font-size: 8.5px;
    font-weight: 700;
    line-height: 1;
    padding: 1px 3px;
    border-radius: 2px;
    letter-spacing: 0.2px;
  }
  .tier-pill.tier-t3 {
    background: rgba(255, 123, 123, 0.2);
    color: #ff9e9e;
  }
  .tier-pill.tier-t2 {
    background: rgba(121, 134, 203, 0.22);
    color: #9fa8da;
  }
  .tier-pill.tier-t1 {
    background: rgba(255, 255, 255, 0.08);
    color: #999;
  }
</style>
