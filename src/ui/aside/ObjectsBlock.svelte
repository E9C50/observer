<script lang="ts">
  import { ui } from '../../lib/state/ui.svelte';
  import { selectObject } from '../actions';
  import { STRUCTURE_NAMES, fmtShort } from '../../lib/game/format';
  import type { RoomObject } from '../../lib/game/RoomState';
  import AsideBlock from './AsideBlock.svelte';
  import { objectTypeLabel } from './helpers';

  function subtitle(obj: RoomObject): string {
    if (obj.name) return String(obj.name);
    if (obj.type === 'constructionSite' && obj.structureType) {
      return STRUCTURE_NAMES[obj.structureType] || obj.structureType;
    }
    if (obj.type === 'energy') {
      const res = obj.resourceType || 'energy';
      const amt = obj.amount ?? obj.energy ?? 0;
      return `${res} · ${fmtShort(amt)}`;
    }
    if (obj.type === 'mineral' && obj.mineralType) return obj.mineralType;
    if (obj.type === 'tombstone' && obj.creepName) return obj.creepName;
    if (obj.type === 'ruin' && obj.structure?.type) {
      return STRUCTURE_NAMES[obj.structure.type] || obj.structure.type;
    }
    return obj._id.length > 8 ? `…${obj._id.slice(-6)}` : obj._id;
  }
</script>

{#if ui.tileObjects.length > 1}
  <AsideBlock id="objects" title="Objects" badge={ui.tileObjects.length} defaultOpen={true}>
    <div class="picker-list">
      {#each ui.tileObjects as obj (obj._id)}
        <button
          type="button"
          class="picker-item"
          class:active={obj._id === ui.selectedId}
          onclick={() => selectObject(obj._id)}
        >
          <span class="obj-type">{objectTypeLabel(obj)}</span>
          <span class="obj-sub" title={subtitle(obj)}>{subtitle(obj)}</span>
        </button>
      {/each}
    </div>
  </AsideBlock>
{/if}

<style>
  .picker-list {
    margin: -10px;
    display: flex;
    flex-direction: column;
  }
  .picker-item {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 5px 10px;
    border: none;
    border-top: 1px solid #4d4d4d;
    border-bottom: 1px solid #2b2b2b;
    background: #3e3e3e;
    color: #bbb;
    font-size: 11px;
    text-align: left;
    cursor: pointer;
    transition: background 0.12s;
  }
  .picker-item:hover {
    background: #4f4f4f;
    color: #eee;
  }
  .picker-item.active {
    background: var(--primary);
    border-top-color: #5566c9;
    border-bottom-color: #293680;
    color: #fff;
  }
  .obj-type {
    font-weight: 500;
    white-space: nowrap;
  }
  .obj-sub {
    color: #888;
    font-size: 10px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 95px;
    text-align: right;
  }
  .picker-item.active .obj-sub {
    color: rgba(255, 255, 255, 0.8);
  }
</style>
