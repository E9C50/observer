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

  interface Props {
    badge: BadgeData;
    customBadge?: CustomBadgeShape | null;
    compact?: boolean;
  }

  let { badge = $bindable(), customBadge = null, compact = false }: Props = $props();

  let activeColorSlot = $state<'color1' | 'color2' | 'color3' | null>(null);

  let previewUrl = $derived(badgeToDataUrl(badge, true));
  let previewNoBorderUrl = $derived(badgeToDataUrl(badge, false));
  let canFlip = $derived(badgeSupportsFlip(badge.type));

  function selectType(t: number | CustomBadgeShape) {
    badge = { ...badge, type: t, param: 0, flip: false };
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

  function symbolPreviewUrl(t: number | CustomBadgeShape): string {
    return badgeToDataUrl(
      {
        type: t,
        color1: badge.color1,
        color2: badge.color2,
        color3: badge.color3,
        param: 0,
        flip: false,
      },
      true,
    );
  }
</script>

<div class="badge-editor" class:compact>
  <!-- Top preview + controls -->
  <div class="editor-top">
    <div class="preview-col">
      <div class="main-preview" title="Badge preview">
        <img src={previewUrl} alt="Badge preview" />
      </div>
      {#if !compact}
        <div class="ingame-previews" title="In-game Spawn & Creep preview">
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
        Random
      </button>
    </div>

    <div class="controls-col">
      {#if typeof badge.type === 'number'}
        <div class="ctrl-row">
          <div class="ctrl-label">
            <span>Shape</span>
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
                <span>Flip</span>
              </label>
            {/if}
          </div>
        </div>
      {/if}

      <div class="colors-grid">
        {#each [
          { key: 'color1' as const, label: 'Color 1' },
          { key: 'color2' as const, label: 'Color 2' },
          { key: 'color3' as const, label: 'Color 3' },
        ] as slot}
          {@const hex = badge[slot.key]}
          <div class="color-item">
            <span class="ctrl-label">{slot.label}</span>
            <div class="color-box">
              <label class="swatch-pick" style="background:{hex}" title="Pick custom color">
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
                title="Official Screeps color palette"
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
        <div class="palette-pop">
          <div class="palette-head">
            <span>Official Palette · {slot === 'color1' ? 'Color 1' : slot === 'color2' ? 'Color 2' : 'Color 3'}</span>
            <button type="button" class="pal-close" onclick={() => (activeColorSlot = null)}>×</button>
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

  <!-- 24 Official Symbols Grid (+ optional custom badge) -->
  <div class="symbols-section">
    <div class="ctrl-label">Symbol (24 official patterns)</div>
    <div class="symbols-grid">
      {#each BADGE_TYPES as t (t)}
        <button
          type="button"
          class="sym-btn"
          class:active={isSameType(badge.type, t)}
          title={`Symbol #${t}`}
          onclick={() => selectType(t)}
        >
          <img src={symbolPreviewUrl(t)} alt={`#${t}`} />
        </button>
      {/each}
      {#if customBadge}
        <button
          type="button"
          class="sym-btn"
          class:active={isSameType(badge.type, customBadge)}
          title="Custom Badge"
          onclick={() => selectType(customBadge)}
        >
          <img src={symbolPreviewUrl(customBadge)} alt="Custom" />
        </button>
      {/if}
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
    border-radius: 50%;
    overflow: hidden;
    display: block;
  }
  .spawn-ring img,
  .creep-ring img {
    width: 100%;
    height: 100%;
    display: block;
  }
  .mini-creep {
    width: 24px;
    height: 24px;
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
    aspect-ratio: 1;
    padding: 3px;
    border-radius: 50%;
    border: 2px solid transparent;
    background: #14161b;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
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
    width: 100%;
    height: 100%;
    border-radius: 50%;
    display: block;
  }
</style>
