<script lang="ts">
  import {
    BADGE_COLORS,
    BADGE_TYPES,
    badgeSupportsFlip,
    badgeToDataUrl,
    randomBadge,
    type BadgeData,
    type CustomBadgeShape,
  } from '../lib/game/badgeSvg';
  import type { BadgeDecorationSkin } from '../lib/state/session.svelte';
  import { t, type CommonKey } from '../lib/i18n/index.svelte';

  const RARITY_COLOR: Record<number, string> = {
    1: '#6e787c',
    2: '#558761',
    3: '#567cc3',
    4: '#f9499d',
    5: '#f0ea57',
  };

  interface Props {
    badge: BadgeData;
    customBadge?: CustomBadgeShape | null;
    badgeDecorations?: BadgeDecorationSkin[];
    activatingSkinId?: string | null;
    onActivateBadgeSkin?: (skin: BadgeDecorationSkin) => void;
    compact?: boolean;
  }

  let {
    badge = $bindable(),
    customBadge = null,
    badgeDecorations = [],
    activatingSkinId = null,
    onActivateBadgeSkin,
    compact = false,
  }: Props = $props();

  let activeColorSlot = $state<'color1' | 'color2' | 'color3' | null>(null);

  let previewUrl = $derived(badgeToDataUrl(badge, true));
  let previewNoBorderUrl = $derived(badgeToDataUrl(badge, false));
  let canFlip = $derived(badgeSupportsFlip(badge.type));

  function selectType(badgeType: number | CustomBadgeShape) {
    badge = { ...badge, type: badgeType, param: 0, flip: false };
  }

  function randomize() {
    badge = randomBadge();
  }

  function setColor(slot: 'color1' | 'color2' | 'color3', value: string) {
    if (/^#[a-f0-9]{6}$/i.test(value)) {
      badge = { ...badge, [slot]: value.toLowerCase() };
    }
  }

  function isSameType(a: BadgeData['type'], b: BadgeData['type']): boolean {
    if (typeof a === 'number' && typeof b === 'number') return a === b;
    if (typeof a === 'object' && typeof b === 'object' && a && b) {
      return a.path1 === b.path1 && a.path2 === b.path2;
    }
    return false;
  }

  let showCustomBadge = $derived(
    Boolean(customBadge) && !badgeDecorations.some((s) => customBadge && isSameType(s.shape, customBadge)),
  );
  let hasCustomSection = $derived(showCustomBadge || badgeDecorations.length > 0);

  function selectBadgeSkin(skin: BadgeDecorationSkin) {
    if (skin.active) {
      selectType(skin.shape);
    } else if (onActivateBadgeSkin && activatingSkinId !== skin.id) {
      onActivateBadgeSkin(skin);
    }
  }

  function symbolPreviewUrl(badgeType: number | CustomBadgeShape): string {
    return badgeToDataUrl(
      {
        type: badgeType,
        color1: badge.color1,
        color2: badge.color2,
        color3: badge.color3,
        param: 0,
        flip: false,
      },
      true,
    );
  }

  const COLOR_SLOTS: ReadonlyArray<{ key: 'color1' | 'color2' | 'color3'; labelKey: CommonKey }> = [
    { key: 'color1', labelKey: 'badge.color1' },
    { key: 'color2', labelKey: 'badge.color2' },
    { key: 'color3', labelKey: 'badge.color3' },
  ];
</script>

<div class="badge-editor" class:compact>
  <!-- Top preview + controls -->
  <div class="editor-top">
    <div class="preview-col">
      <div class="main-preview" title={t('badge.previewAlt')}>
        <img src={previewUrl} alt={t('badge.previewAlt')} />
      </div>
      {#if !compact}
        <div class="ingame-previews" title={t('badge.ingamePreviewTitle')}>
          <div class="mini-spawn">
            <span class="spawn-ring">
              <img src={previewNoBorderUrl} alt="" />
            </span>
          </div>
          <div class="mini-creep">
            <span class="creep-ring">
              <img src={previewNoBorderUrl} alt="" />
            </span>
          </div>
        </div>
      {/if}
      <button type="button" class="rand-btn" onclick={randomize}>
        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
          <path
            fill="currentColor"
            d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"
          />
        </svg>
        {t('common.random')}
      </button>
    </div>

    <div class="controls-col">
      {#if typeof badge.type === 'number'}
        <div class="ctrl-row">
          <div class="ctrl-label">
            <span>{t('badge.shape')}</span>
            <span class="param-val">{badge.param}</span>
          </div>
          <div class="shape-line">
            <input
              type="range"
              min="-100"
              max="100"
              step="1"
              value={badge.param}
              oninput={(e) => (badge = { ...badge, param: Number((e.currentTarget as HTMLInputElement).value) })}
            />
            {#if canFlip}
              <label class="flip-chk">
                <input
                  type="checkbox"
                  checked={badge.flip}
                  onchange={(e) => (badge = { ...badge, flip: (e.currentTarget as HTMLInputElement).checked })}
                />
                <span>{t('badge.flip')}</span>
              </label>
            {/if}
          </div>
        </div>
      {/if}

      <div class="colors-grid">
        {#each COLOR_SLOTS as slot}
          {@const hex = badge[slot.key]}
          <div class="color-item">
            <span class="ctrl-label">{t(slot.labelKey)}</span>
            <div class="color-box">
              <label class="swatch-pick" style="background:{hex}" title={t('badge.pickColor')}>
                <input
                  type="color"
                  value={hex}
                  oninput={(e) => setColor(slot.key, (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <input
                type="text"
                class="hex-in"
                value={hex}
                maxlength="7"
                spellcheck="false"
                onchange={(e) => setColor(slot.key, (e.currentTarget as HTMLInputElement).value.trim())}
              />
              <button
                type="button"
                class="pal-btn"
                class:active={activeColorSlot === slot.key}
                title={t('badge.officialPaletteTitle')}
                onclick={() => (activeColorSlot = activeColorSlot === slot.key ? null : slot.key)}
              >
                ▾
              </button>
            </div>
          </div>
        {/each}
      </div>

      {#if activeColorSlot}
        {@const slot = activeColorSlot}
        {@const slotLabel = t(slot === 'color1' ? 'badge.color1' : slot === 'color2' ? 'badge.color2' : 'badge.color3')}
        <div class="palette-pop">
          <div class="palette-head">
            <span>{t('badge.officialPaletteSlot', { slot: slotLabel })}</span>
            <button type="button" class="pal-close" aria-label={t('common.close')} onclick={() => (activeColorSlot = null)}>×</button>
          </div>
          <div class="palette-grid">
            {#each BADGE_COLORS as c (c.index)}
              <button
                type="button"
                class="pal-cell"
                class:selected={badge[slot].toLowerCase() === c.rgb.toLowerCase()}
                style="background:{c.rgb}"
                title={c.rgb}
                onclick={() => setColor(slot, c.rgb)}
              ></button>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  </div>

  <!-- Custom & Official Badge Skins -->
  {#if hasCustomSection}
    <div class="symbols-section">
      <div class="ctrl-label">
        <span>{t('badge.customAndSkins', { count: (showCustomBadge ? 1 : 0) + badgeDecorations.length })}</span>
        {#if badgeDecorations.some((s) => !s.active)}
          <span class="skin-hint">{t('badge.clickToActivateHint')}</span>
        {/if}
      </div>
      <div class="skins-grid">
        {#if showCustomBadge && customBadge}
          <button
            type="button"
            class="skin-btn"
            class:active={isSameType(badge.type, customBadge)}
            style="--rarity:#5973ff"
            title={t('badge.accountCustomTitle')}
            onclick={() => selectType(customBadge)}
          >
            <span class="skin-thumb"><img src={symbolPreviewUrl(customBadge)} alt={t('common.custom')} /></span>
            <span class="skin-name">{t('badge.customBadge')}</span>
          </button>
        {/if}
        {#each badgeDecorations as skin (skin.id)}
          {@const rarityCol = RARITY_COLOR[skin.rarity] || RARITY_COLOR[1]}
          {@const busy = activatingSkinId === skin.id}
          <button
            type="button"
            class="skin-btn"
            class:active={isSameType(badge.type, skin.shape)}
            class:inactive={!skin.active}
            style="--rarity:{rarityCol}"
            disabled={busy}
            title={skin.active ? t('badge.skinActiveTitle', { name: skin.name }) : t('badge.skinInactiveTitle', { name: skin.name })}
            onclick={() => selectBadgeSkin(skin)}
          >
            <span class="skin-thumb">
              <img src={symbolPreviewUrl(skin.shape)} alt={skin.name} />
              {#if !skin.active}
                <span class="skin-lock">{busy ? '…' : t('badge.activate')}</span>
              {/if}
            </span>
            <span class="skin-name">{skin.name}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <!-- 24 Official Symbols Grid -->
  <div class="symbols-section">
    <div class="ctrl-label">{t('badge.symbolsTitle')}</div>
    <div class="symbols-grid">
      {#each BADGE_TYPES as sym (sym)}
        <button
          type="button"
          class="sym-btn"
          class:active={isSameType(badge.type, sym)}
          title={t('badge.symbolNum', { num: sym })}
          onclick={() => selectType(sym)}
        >
          <img src={symbolPreviewUrl(sym)} alt={`#${sym}`} />
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .badge-editor {
    display: flex;
    flex-direction: column;
    gap: 14px;
    color: #ccc;
    font-family: Roboto, sans-serif;
  }
  .badge-editor.compact {
    gap: 10px;
  }
  .editor-top {
    display: flex;
    gap: 16px;
    align-items: flex-start;
  }
  .badge-editor.compact .editor-top {
    gap: 12px;
  }
  .preview-col {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .main-preview {
    width: 96px;
    height: 96px;
    aspect-ratio: 1 / 1;
    flex-shrink: 0;
    border-radius: 50%;
    background: #14161b;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 3px 12px rgba(0, 0, 0, 0.45);
  }
  .badge-editor.compact .main-preview {
    width: 68px;
    height: 68px;
  }
  .main-preview img {
    width: 100%;
    height: 100%;
    aspect-ratio: 1 / 1;
    object-fit: contain;
    display: block;
    border-radius: 50%;
  }
  .ingame-previews {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 10px;
    border-radius: 4px;
    background: #181a20;
    border: 1px solid rgba(255, 255, 255, 0.06);
  }
  .mini-spawn {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    border-radius: 50%;
    background: #2b2b2b;
    border: 3px solid #6b6b6b;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: inset 0 0 0 2px #ffe56d;
  }
  .spawn-ring {
    width: 22px;
    height: 22px;
    flex-shrink: 0;
    border-radius: 50%;
    overflow: hidden;
    display: block;
  }
  .spawn-ring img,
  .creep-ring img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .mini-creep {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    border-radius: 50%;
    background: #1e1e1e;
    border: 2.5px solid #8fbb93;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .creep-ring {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
    border-radius: 50%;
    overflow: hidden;
    display: block;
  }
  .rand-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: 3px;
    border: 1px solid rgba(236, 239, 255, 0.14);
    background: #2b2e38;
    color: #d6daec;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  .rand-btn:hover {
    background: #353946;
    color: #fff;
    border-color: rgba(89, 115, 255, 0.45);
  }

  .controls-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ctrl-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ctrl-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 500;
    color: #8f96b0;
    text-transform: uppercase;
    letter-spacing: 0.4px;
  }
  .param-val {
    font-family: var(--font-mono, monospace);
    color: #b7bed8;
    font-size: 11px;
  }
  .shape-line {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .shape-line input[type='range'] {
    flex: 1;
    min-width: 0;
    accent-color: #5973ff;
    cursor: pointer;
  }
  .flip-chk {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: #ccc;
    cursor: pointer;
    user-select: none;
    white-space: nowrap;
  }
  .flip-chk input {
    accent-color: #5973ff;
    cursor: pointer;
  }

  .colors-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  .badge-editor.compact .colors-grid {
    gap: 6px;
  }
  .color-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .color-box {
    display: flex;
    align-items: center;
    height: 28px;
    background: #14161b;
    border: 1px solid rgba(236, 239, 255, 0.12);
    border-radius: 3px;
    overflow: hidden;
  }
  .swatch-pick {
    width: 24px;
    height: 100%;
    flex-shrink: 0;
    cursor: pointer;
    position: relative;
    border-right: 1px solid rgba(255, 255, 255, 0.14);
  }
  .swatch-pick input[type='color'] {
    position: absolute;
    inset: 0;
    opacity: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
    padding: 0;
    border: none;
  }
  .hex-in {
    flex: 1;
    min-width: 0;
    width: 0;
    height: 100%;
    border: none;
    background: transparent;
    color: #d8dcef;
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    padding: 0 5px;
    outline: none;
  }
  .pal-btn {
    width: 20px;
    height: 100%;
    border: none;
    border-left: 1px solid rgba(236, 239, 255, 0.08);
    background: transparent;
    color: #8f96b0;
    cursor: pointer;
    font-size: 11px;
    flex-shrink: 0;
    padding: 0;
  }
  .pal-btn:hover,
  .pal-btn.active {
    background: #2a2d3a;
    color: #fff;
  }

  .palette-pop {
    background: #14161b;
    border: 1px solid rgba(89, 115, 255, 0.35);
    border-radius: 4px;
    padding: 7px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .palette-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: #9ba3be;
  }
  .pal-close {
    border: none;
    background: transparent;
    color: #8f96b0;
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    padding: 0 3px;
  }
  .pal-close:hover {
    color: #fff;
  }
  .palette-grid {
    display: grid;
    grid-template-columns: repeat(20, minmax(0, 1fr));
    gap: 2px;
  }
  .pal-cell {
    width: 100%;
    aspect-ratio: 1;
    border: 1px solid rgba(0, 0, 0, 0.35);
    border-radius: 2px;
    cursor: pointer;
    padding: 0;
    transition: transform 0.1s;
  }
  .pal-cell:hover {
    transform: scale(1.25);
    z-index: 2;
    border-color: #fff;
  }
  .pal-cell.selected {
    outline: 2px solid #fff;
    outline-offset: -1px;
    z-index: 2;
  }

  .symbols-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .symbols-grid {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 6px;
  }
  .badge-editor.compact .symbols-grid {
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 4px;
  }
  .sym-btn {
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 1 / 1;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border-radius: 50%;
    border: 2px solid transparent;
    background: #14161b;
    cursor: pointer;
    transition: border-color 0.12s, transform 0.12s;
  }
  .sym-btn:hover {
    border-color: rgba(255, 255, 255, 0.35);
    transform: scale(1.06);
  }
  .sym-btn.active {
    border-color: #5973ff;
    box-shadow: 0 0 0 2px rgba(89, 115, 255, 0.3);
  }
  .sym-btn img {
    position: absolute;
    inset: 3px;
    width: calc(100% - 6px);
    height: calc(100% - 6px);
    aspect-ratio: 1 / 1;
    object-fit: contain;
    border-radius: 50%;
    display: block;
  }
  .skin-hint {
    font-size: 10px;
    text-transform: none;
    letter-spacing: 0;
    color: #7d859f;
    font-weight: 400;
  }
  .skins-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .skin-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    padding: 7px 6px 6px;
    border-radius: 5px;
    border: 1px solid rgba(236, 239, 255, 0.1);
    border-top: 2px solid var(--rarity, #6e787c);
    background: #16181f;
    color: #cfd4e6;
    cursor: pointer;
    transition: border-color 0.12s, background 0.12s, transform 0.12s;
  }
  .skin-btn:hover:not(:disabled) {
    background: #1d202b;
    border-color: var(--rarity, #5973ff);
    transform: translateY(-1px);
  }
  .skin-btn.active {
    background: rgba(89, 115, 255, 0.16);
    border-color: #5973ff;
    box-shadow: 0 0 0 1px rgba(89, 115, 255, 0.45);
  }
  .skin-btn.inactive {
    opacity: 0.72;
  }
  .skin-btn.inactive:hover:not(:disabled) {
    opacity: 1;
  }
  .skin-thumb {
    position: relative;
    width: 46px;
    height: 46px;
    aspect-ratio: 1 / 1;
    flex-shrink: 0;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .skin-thumb img {
    width: 100%;
    height: 100%;
    aspect-ratio: 1 / 1;
    object-fit: contain;
    border-radius: 50%;
    display: block;
  }
  .skin-lock {
    position: absolute;
    bottom: -4px;
    left: 50%;
    transform: translateX(-50%);
    padding: 1px 5px;
    border-radius: 8px;
    background: #2b3248;
    border: 1px solid rgba(89, 115, 255, 0.55);
    color: #d6deff;
    font-size: 9px;
    font-weight: 500;
    white-space: nowrap;
  }
  .skin-name {
    width: 100%;
    font-size: 11px;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  :global(html.is-mobile) .editor-top {
    gap: 12px;
  }
  :global(html.is-mobile) .main-preview {
    width: 82px;
    height: 82px;
  }
  :global(html.is-mobile) .colors-grid {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  :global(html.is-mobile) .color-box {
    height: 30px;
  }
  :global(html.is-mobile) .hex-in {
    font-size: 12px;
    padding: 0 7px;
  }
  :global(html.is-mobile) .palette-grid {
    grid-template-columns: repeat(10, minmax(0, 1fr));
    gap: 3px;
  }
  :global(html.is-mobile) .skins-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 7px;
  }
  :global(html.is-mobile) .symbols-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    justify-items: center;
    align-items: center;
    gap: 7px 6px;
  }
  :global(html.is-mobile) .sym-btn {
    width: 44px;
    height: 44px;
    flex: none;
  }
</style>
