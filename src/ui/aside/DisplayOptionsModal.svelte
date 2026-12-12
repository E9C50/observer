<script lang="ts">
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';

  function save() {
    session.saveSettings();
  }

  function close() {
    ui.displayOptionsOpen = false;
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') close();
  }
</script>

<svelte:window onkeydown={onKey} />

<!-- Exact official dlg-display-options.html 2-column #494949 modal -->
<div class="modal-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="modal-dialog" role="dialog" aria-modal="true" aria-label="Display options" tabindex="-1">
    <div class="modal-header">
      <span>Display options</span>
      <button type="button" class="close" onclick={close} aria-label="Close">&times;</button>
    </div>

    <div class="modal-body">
      <div class="col">
        <div class="section">
          <div class="section-label">Show names</div>
          <label class="chk">
            <input type="checkbox" bind:checked={session.settings.showMyNames} onchange={save} />
            <span>My creeps</span>
          </label>
          <label class="chk">
            <input type="checkbox" bind:checked={session.settings.showEnemyNames} onchange={save} />
            <span>Hostile creeps</span>
          </label>
        </div>

        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showFlagsNames} onchange={save} />
          <span>Show flags names</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showCreepSpeech} onchange={save} />
          <span>Show creeps speech</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showRoomVisuals} onchange={save} />
          <span>Show visuals</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showMapVisuals} onchange={save} />
          <span>Show map visuals</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showRoomNames} onchange={save} />
          <span>Show room names</span>
        </label>
      </div>

      <div class="col">
        <label class="field">
          <span>Lighting:</span>
          <select bind:value={session.settings.lighting} onchange={save}>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
            <option value="disabled">Disabled</option>
          </select>
        </label>

        <label class="field">
          <span>Swamp texture:</span>
          <select bind:value={session.settings.swampTexture} onchange={save}>
            <option value="animated">Animated</option>
            <option value="static">Static</option>
            <option value="disabled">Disabled</option>
          </select>
        </label>

        <label class="field">
          <span>Map overlay:</span>
          <select bind:value={session.settings.mapOverlay} onchange={save}>
            <option value="owner">Owner control level</option>
            <option value="minerals">Minerals</option>
            <option value="none">None</option>
          </select>
        </label>

        <label class="field">
          <span>Max detailed rooms: <b>{session.settings.maxDetailRooms}</b></span>
          <input type="range" min="1" max="9" step="1" bind:value={session.settings.maxDetailRooms} onchange={save} />
        </label>

        <label class="field">
          <span>Detail threshold: <b>{session.settings.detailMinRoomPx} px</b></span>
          <input type="range" min="120" max="600" step="10" bind:value={session.settings.detailMinRoomPx} onchange={save} />
        </label>
      </div>
    </div>

    <div class="modal-footer">
      <button type="button" class="btn primary" onclick={close}>OK</button>
    </div>
  </div>
</div>

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 2000;
  }
  .modal-dialog {
    width: 480px;
    max-width: calc(100vw - 32px);
    background: #494949;
    color: #dedede;
    border-radius: 6px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.65);
    overflow: hidden;
  }
  .modal-header {
    background: #3f51b5;
    color: #fff;
    padding: 10px 16px;
    font-size: 14px;
    font-weight: 500;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .close {
    background: none;
    border: none;
    color: rgba(255, 255, 255, 0.8);
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
    padding: 0 4px;
  }
  .close:hover {
    color: #fff;
  }
  .modal-body {
    padding: 18px 20px;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 20px;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .section {
    display: flex;
    flex-direction: column;
    gap: 7px;
    margin-bottom: 4px;
  }
  .section-label {
    font-size: 11px;
    font-weight: 600;
    color: #bbb;
    text-transform: uppercase;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: #ddd;
    cursor: pointer;
  }
  .chk input[type='checkbox'] {
    accent-color: #3f51b5;
    width: 15px;
    height: 15px;
    margin: 0;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    color: #ccc;
  }
  .field select {
    background-color: #363636;
    color: #eee;
    padding: 6px 24px 6px 8px;
    border-radius: 2px;
  }
  .field input[type='range'] {
    accent-color: #3f51b5;
  }
  .modal-footer {
    padding: 10px 20px 14px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    border-top: 1px solid #3c3c3c;
  }
</style>
