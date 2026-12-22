<script lang="ts">
  import { t, type AsideKey } from '../../lib/i18n/index.svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { CONTROLLER_STRUCTURES } from '../../lib/game/format';
  import AsideBlock from './AsideBlock.svelte';

  interface StructItem {
    type: string;
    nameKey: AsideKey;
    icon: string;
    noteKey: AsideKey;
  }

  // Exact official room.html Construct block order & descriptions
  const ITEMS: StructItem[] = [
    { type: 'extension', nameKey: 'aside.construct.name.extension', icon: 'extension', noteKey: 'aside.construct.note.extension' },
    { type: 'road', nameKey: 'aside.construct.name.road', icon: 'road', noteKey: 'aside.construct.note.road' },
    { type: 'constructedWall', nameKey: 'aside.construct.name.constructedWall', icon: 'constructedWall', noteKey: 'aside.construct.note.constructedWall' },
    { type: 'rampart', nameKey: 'aside.construct.name.rampart', icon: 'rampart', noteKey: 'aside.construct.note.rampart' },
    { type: 'tower', nameKey: 'aside.construct.name.tower', icon: 'tower', noteKey: 'aside.construct.note.tower' },
    { type: 'container', nameKey: 'aside.construct.name.container', icon: 'container', noteKey: 'aside.construct.note.container' },
    { type: 'storage', nameKey: 'aside.construct.name.storage', icon: 'storage', noteKey: 'aside.construct.note.storage' },
    { type: 'link', nameKey: 'aside.construct.name.link', icon: 'link', noteKey: 'aside.construct.note.link' },
    { type: 'extractor', nameKey: 'aside.construct.name.extractor', icon: 'extractor', noteKey: 'aside.construct.note.extractor' },
    { type: 'lab', nameKey: 'aside.construct.name.lab', icon: 'lab', noteKey: 'aside.construct.note.lab' },
    { type: 'terminal', nameKey: 'aside.construct.name.terminal', icon: 'terminal', noteKey: 'aside.construct.note.terminal' },
    { type: 'factory', nameKey: 'aside.construct.name.factory', icon: 'factory', noteKey: 'aside.construct.note.factory' },
    { type: 'spawn', nameKey: 'aside.construct.name.spawn', icon: 'spawn', noteKey: 'aside.construct.note.spawn' },
    { type: 'observer', nameKey: 'aside.construct.name.observer', icon: 'observer', noteKey: 'aside.construct.note.observer' },
    { type: 'powerSpawn', nameKey: 'aside.construct.name.powerSpawn', icon: 'tbd', noteKey: 'aside.construct.note.powerSpawn' },
    { type: 'nuker', nameKey: 'aside.construct.name.nuker', icon: 'nuker', noteKey: 'aside.construct.note.nuker' },
  ];

  let roomInfo = $derived.by(() => {
    void ui.roomTick;
    const room = ui.selectedRoom || ui.cameraRoom;
    const state = ui.world?.getRoomState(room);
    if (!state) return { rcl: 0, hasCtrl: false, mine: false, counts: {} as Record<string, number> };
    const ctrl = state.controller();
    const me = session.userId;
    const mine = !!ctrl && ctrl.user === me;
    const rcl = mine ? ctrl!.level || 0 : 0;
    const counts: Record<string, number> = {};
    state.objects.forEach((o) => {
      if (o.user !== me && o.type !== 'road' && o.type !== 'container' && o.type !== 'constructedWall') return;
      const t = o.type === 'constructionSite' ? o.structureType : o.type;
      counts[t] = (counts[t] || 0) + 1;
    });
    return { rcl, hasCtrl: !!ctrl, mine, counts };
  });

  function availability(type: string) {
    const table = CONTROLLER_STRUCTURES[type];
    if (!table) return { ok: false, text: t('aside.notAvailable') };
    const max = table[roomInfo.rcl] ?? 0;
    if (max === 0) {
      let reqRcl = -1;
      for (let lvl = 1; lvl <= 8; lvl++) {
        if ((table[lvl] ?? 0) > 0) {
          reqRcl = lvl;
          break;
        }
      }
      return {
        ok: false,
        text: reqRcl > 0 ? t('aside.construct.rclRequired', { level: reqRcl }) : t('aside.construct.noController'),
      };
    }
    const have = roomInfo.counts[type] || 0;
    const rem = Math.max(0, max - have);
    if (rem <= 0) return { ok: false, text: t('aside.construct.availableCount', { count: 0 }) };
    return {
      ok: true,
      text: rem > 200 ? t('aside.construct.available') : t('aside.construct.availableCount', { count: rem }),
    };
  }
</script>

<AsideBlock id="construct" title={t('aside.construct')} highlight={true} defaultOpen={true}>
  <div class="construct-hint">{t('aside.construct.hint')}</div>
  <div class="construct-list">
    {#each ITEMS as item (item.type)}
      {@const avail = availability(item.type)}
      <button
        type="button"
        class="c-item"
        class:selected={ui.constructType === item.type}
        class:disabled={!avail.ok}
        onclick={() => (ui.constructType = item.type)}
      >
        <div class="c-head">
          <img
            class="c-ico"
            src="/renderer/{item.icon}.svg"
            alt=""
            onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')}
          />
          <strong>{t(item.nameKey)}</strong>
          <span class={avail.ok ? 'c-avail' : 'c-unavail'}>{avail.text}</span>
        </div>
        <div class="c-note">{t(item.noteKey)}</div>
      </button>
    {/each}
  </div>
</AsideBlock>

<style>
  .construct-hint {
    margin: -10px -10px 10px;
    padding: 5px 10px;
    background: rgba(63, 81, 181, 0.16);
    border-bottom: 1px solid #383838;
    font-size: 10px;
    color: #b7c2ff;
    line-height: 1.35;
  }
  .construct-list {
    margin: -10px;
    display: flex;
    flex-direction: column;
  }
  .c-item {
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border: none;
    border-bottom: 1px solid #383838;
    background: transparent;
    color: #eee;
    cursor: pointer;
    transition: background 0.12s;
  }
  .c-item:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .c-item.selected {
    background: #3f51b5;
  }
  .c-item.disabled {
    color: #888;
  }
  .c-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .c-ico {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
  }
  .c-head strong {
    font-size: 12px;
    font-weight: 500;
    flex: 1;
  }
  .c-avail {
    font-size: 10px;
    color: #78a178;
    white-space: nowrap;
  }
  .c-item.selected .c-avail {
    color: #d7ffd7;
  }
  .c-unavail {
    font-size: 10px;
    color: #6f6f6f;
    white-space: nowrap;
  }
  .c-note {
    margin-top: 3px;
    font-size: 10px;
    line-height: 1.35;
    color: #888;
  }
  .c-item.selected .c-note {
    color: rgba(255, 255, 255, 0.8);
  }
</style>
