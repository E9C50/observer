<script lang="ts">
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { CONTROLLER_STRUCTURES } from '../../lib/game/format';
  import AsideBlock from './AsideBlock.svelte';

  interface StructItem {
    type: string;
    name: string;
    icon: string;
    note: string;
  }

  // Exact official room.html Construct block order & descriptions
  const ITEMS: StructItem[] = [
    { type: 'extension', name: 'Extension', icon: 'extension', note: 'Contains additional energy which can be used by spawns for spawning bigger creeps.' },
    { type: 'road', name: 'Road', icon: 'road', note: 'Decreases movement cost. Decays over time and requires repair.' },
    { type: 'constructedWall', name: 'Wall', icon: 'constructedWall', note: 'Blocks movement of all creeps. Requires repair after construction.' },
    { type: 'rampart', name: 'Rampart', icon: 'rampart', note: 'Defends creeps and structures on the same tile and blocks enemy movement.' },
    { type: 'tower', name: 'Tower', icon: 'tower', note: 'Remotely attacks or heals any creep in a room, or repairs a structure.' },
    { type: 'container', name: 'Container', icon: 'container', note: 'Stores up to 2,000 resource units. Decays over time and requires repair.' },
    { type: 'storage', name: 'Storage', icon: 'storage', note: 'Stores up to 1,000,000 resource units.' },
    { type: 'link', name: 'Link', icon: 'link', note: 'Remotely transfers energy to another Link in the same room.' },
    { type: 'extractor', name: 'Extractor', icon: 'extractor', note: 'Allows to mine a mineral deposit.' },
    { type: 'lab', name: 'Lab', icon: 'lab', note: 'Produces mineral compounds and boosts creeps.' },
    { type: 'terminal', name: 'Terminal', icon: 'terminal', note: 'Sends any resources to a Terminal in another room.' },
    { type: 'factory', name: 'Factory', icon: 'factory', note: 'Produces trade commodities.' },
    { type: 'spawn', name: 'Spawn', icon: 'spawn', note: 'Spawns creeps using energy contained in the room spawns and extensions.' },
    { type: 'observer', name: 'Observer', icon: 'observer', note: 'Provides visibility into a distant room from your script.' },
    { type: 'powerSpawn', name: 'Power Spawn', icon: 'tbd', note: 'Spawns power creeps with special unique powers.' },
    { type: 'nuker', name: 'Nuker', icon: 'nuker', note: 'Launches a nuke to a distant room dealing huge damage to the landing area.' },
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
    if (!table) return { ok: false, text: 'Not available' };
    const max = table[roomInfo.rcl] ?? 0;
    if (max === 0) {
      let reqRcl = -1;
      for (let lvl = 1; lvl <= 8; lvl++) {
        if ((table[lvl] ?? 0) > 0) {
          reqRcl = lvl;
          break;
        }
      }
      return { ok: false, text: reqRcl > 0 ? `RCL ${reqRcl} required` : 'No controller' };
    }
    const have = roomInfo.counts[type] || 0;
    const rem = Math.max(0, max - have);
    if (rem <= 0) return { ok: false, text: 'Available: 0' };
    return { ok: true, text: rem > 200 ? 'Available' : `Available: ${rem}` };
  }
</script>

<AsideBlock id="construct" title="Construct" highlight={true} defaultOpen={true}>
  <div class="construct-hint">Click tiles to place continuously · Right-click or Esc to exit</div>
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
          <strong>{item.name}</strong>
          <span class={avail.ok ? 'c-avail' : 'c-unavail'}>{avail.text}</span>
        </div>
        <div class="c-note">{item.note}</div>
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
