<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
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
  <div class="modal-dialog" role="dialog" aria-modal="true" aria-label={t('aside.display.title')} tabindex="-1">
    <div class="modal-header">
      <span>{t('aside.display.title')}</span>
      <button type="button" class="close" onclick={close} aria-label={t('aside.display.close')}>&times;</button>
    </div>

    <div class="modal-body">
      <div class="col">
        <div class="section">
          <div class="section-label">{t('aside.display.showNames')}</div>
          <label class="chk">
            <input type="checkbox" bind:checked={session.settings.showMyNames} onchange={save} />
            <span>{t('aside.display.myCreeps')}</span>
          </label>
          <label class="chk">
            <input type="checkbox" bind:checked={session.settings.showEnemyNames} onchange={save} />
            <span>{t('aside.display.hostileCreeps')}</span>
          </label>
        </div>

        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showFlagsNames} onchange={save} />
          <span>{t('aside.display.showFlagsNames')}</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showCreepSpeech} onchange={save} />
          <span>{t('aside.display.showCreepSpeech')}</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showRoomVisuals} onchange={save} />
          <span>{t('aside.display.showVisuals')}</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showMapVisuals} onchange={save} />
          <span>{t('aside.display.showMapVisuals')}</span>
        </label>
        <label class="chk">
          <input type="checkbox" bind:checked={session.settings.showRoomNames} onchange={save} />
          <span>{t('aside.display.showRoomNames')}</span>
        </label>
      </div>

      <div class="col">
        <label class="field">
          <span>{t('aside.display.lighting')}:</span>
          <select bind:value={session.settings.lighting} onchange={save}>
            <option value="normal">{t('aside.display.lightingNormal')}</option>
            <option value="low">{t('aside.display.lightingLow')}</option>
            <option value="disabled">{t('aside.display.disabled')}</option>
          </select>
        </label>

        <label class="field">
          <span>{t('aside.display.swampTexture')}:</span>
          <select bind:value={session.settings.swampTexture} onchange={save}>
            <option value="animated">{t('aside.display.swampAnimated')}</option>
            <option value="static">{t('aside.display.swampStatic')}</option>
            <option value="disabled">{t('aside.display.disabled')}</option>
          </select>
        </label>

        <label class="field">
          <span>{t('aside.display.mapOverlay')}:</span>
          <select bind:value={session.settings.mapOverlay} onchange={save}>
            <option value="owner">{t('aside.display.overlayOwner')}</option>
            <option value="minerals">{t('aside.display.overlayMinerals')}</option>
            <option value="none">{t('aside.none')}</option>
          </select>
        </label>

        <label class="field">
          <span>{t('aside.display.maxDetailRooms')}: <b>{session.settings.maxDetailRooms}</b></span>
          <input type="range" min="1" max="25" step="1" bind:value={session.settings.maxDetailRooms} onchange={save} />
        </label>

        <label class="field">
          <span>{t('aside.display.detailThreshold')}: <b>{session.settings.detailMinRoomPx} px</b></span>
          <input type="range" min="90" max="600" step="10" bind:value={session.settings.detailMinRoomPx} onchange={save} />
        </label>
      </div>
    </div>

    <div class="modal-footer">
      <button type="button" class="btn primary" onclick={close}>{t('aside.display.ok')}</button>
    </div>
  </div>
</div>

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    pointer-events: auto;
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
  @media (max-width: 640px) {
    .modal-dialog {
      max-height: calc(100dvh - var(--sat) - var(--sab) - 24px);
      display: flex;
      flex-direction: column;
    }
    .modal-body {
      grid-template-columns: 1fr;
      gap: 14px;
      padding: 14px 16px;
      overflow-y: auto;
    }
    .chk {
      min-height: 30px;
      font-size: 13px;
    }
  }
</style>
