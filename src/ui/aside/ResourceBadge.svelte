<script lang="ts">
  import { RESOURCE_NAMES, resourceColor, resourceTier } from '../../lib/game/format';

  interface Props {
    resource: string;
    showTier?: boolean;
  }

  let { resource, showTier = false }: Props = $props();

  const OFFICIAL_PNG_RESOURCES = new Set([
    'energy', 'power', 'ops', 'token',
    'H', 'O', 'U', 'L', 'K', 'Z', 'X', 'G',
    'OH', 'ZK', 'UL',
    'UH', 'UO', 'KH', 'KO', 'LH', 'LO', 'ZH', 'ZO', 'GH', 'GO',
    'UH2O', 'UHO2', 'KH2O', 'KHO2', 'LH2O', 'LHO2', 'ZH2O', 'ZHO2', 'GH2O', 'GHO2',
    'XUH2O', 'XUHO2', 'XKH2O', 'XKHO2', 'XLH2O', 'XLHO2', 'XZH2O', 'XZHO2', 'XGH2O', 'XGHO2',
    'battery', 'utrium_bar', 'lemergium_bar', 'zynthium_bar', 'keanium_bar', 'ghodium_melt',
    'oxidant', 'reductant', 'purifier', 'composite', 'crystal', 'liquid',
    'metal', 'alloy', 'tube', 'fixtures', 'frame', 'hydraulics', 'machine',
    'biomass', 'cell', 'phlegm', 'tissue', 'muscle', 'organoid', 'organism',
    'silicon', 'wire', 'switch', 'transistor', 'microchip', 'circuit', 'device',
    'mist', 'condensate', 'concentrate', 'extract', 'spirit', 'emanation', 'essence',
  ]);

  const ACCOUNT_SVG_RESOURCES: Record<string, string> = {
    cpuUnlock: '/market/cpuUnlock.svg',
    pixel: '/market/pixel.svg',
    accessKey: '/market/accessKey.svg',
  };

  let imgFailed = $state(false);
  let tier = $derived(resourceTier(resource));
  let tooltip = $derived(RESOURCE_NAMES[resource] ? `${RESOURCE_NAMES[resource]} (${resource})` : resource);
  let accountSvg = $derived(ACCOUNT_SVG_RESOURCES[resource] ?? null);
  let officialPng = $derived(OFFICIAL_PNG_RESOURCES.has(resource) ? `/resources/${resource}.png` : null);
  let fallbackColor = $derived(resourceColor(resource));

  $effect(() => {
    void resource;
    imgFailed = false;
  });
</script>

<span class="res-badge-wrap" title={tooltip}>
  {#if accountSvg}
    <img class="res-img" src={accountSvg} alt={resource} />
  {:else if officialPng && !imgFailed}
    <img class="res-img" src={officialPng} alt={resource} onerror={() => (imgFailed = true)} />
  {:else}
    <span
      class="tag-fallback"
      style="background:{fallbackColor}2a;color:{fallbackColor};border-color:{fallbackColor}"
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
  .res-img {
    height: 16px;
    width: auto;
    display: inline-block;
    vertical-align: middle;
    flex-shrink: 0;
  }
  .tag-fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 16px;
    padding: 0 5px;
    border-radius: 3px;
    border: 1px solid;
    font-family: Roboto, sans-serif;
    font-size: 9.5px;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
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
