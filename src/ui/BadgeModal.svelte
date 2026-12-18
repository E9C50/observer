<script lang="ts">
  import { session } from '../lib/state/session.svelte';
  import { ui } from '../lib/state/ui.svelte';
  import { normalizeBadge, randomBadge, type BadgeData } from '../lib/game/badgeSvg';
  import BadgeEditor from './BadgeEditor.svelte';

  let draft = $state<BadgeData>(randomBadge());
  let saving = $state(false);
  let error = $state('');

  $effect(() => {
    if (ui.badgeEditorOpen) {
      draft = session.user?.badge ? normalizeBadge(session.user.badge) : randomBadge();
      error = '';
    }
  });

  function close() {
    if (saving) return;
    ui.badgeEditorOpen = false;
  }

  async function save() {
    if (saving) return;
    saving = true;
    error = '';
    try {
      await session.updateBadge(draft);
      ui.badgeEditorOpen = false;
      ui.showToast('Badge updated');
    } catch (e: any) {
      error = e?.message || String(e);
    } finally {
      saving = false;
    }
  }
</script>

{#if ui.badgeEditorOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="badge-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="Customize badge"
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) close();
    }}
    onkeydown={(e) => {
      if (e.key === 'Escape') close();
    }}
  >
    <div class="badge-modal">
      <header class="bm-head">
        <h3>Customize Badge</h3>
        <button type="button" class="bm-close" onclick={close} aria-label="Close">×</button>
      </header>
      <div class="bm-body">
        <BadgeEditor bind:badge={draft} customBadge={session.user?.customBadge ?? null} />
        {#if error}
          <div class="bm-err">{error}</div>
        {/if}
      </div>
      <footer class="bm-foot">
        <button type="button" class="bm-btn ghost" disabled={saving} onclick={close}>Cancel</button>
        <button type="button" class="bm-btn primary" disabled={saving} onclick={save}>
          {saving ? 'Saving…' : 'Save badge'}
        </button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .badge-backdrop {
    position: fixed;
    inset: 0;
    z-index: 230;
    background: rgba(0, 0, 0, 0.62);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px 16px;
  }
  .badge-modal {
    width: 540px;
    max-width: 100%;
    max-height: calc(100vh - 40px);
    background: #22252e;
    border: 1px solid rgba(236, 239, 255, 0.12);
    border-radius: 6px;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .bm-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    background: #3f51b5;
    color: #fff;
  }
  .bm-head h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 500;
  }
  .bm-close {
    border: none;
    background: transparent;
    color: rgba(255, 255, 255, 0.8);
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
    padding: 0 4px;
  }
  .bm-close:hover {
    color: #fff;
  }
  .bm-body {
    padding: 16px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .bm-err {
    padding: 8px 10px;
    border-radius: 3px;
    background: rgba(220, 60, 60, 0.16);
    border: 1px solid rgba(220, 60, 60, 0.35);
    color: #ff9a9a;
    font-size: 12px;
  }
  .bm-foot {
    padding: 12px 16px;
    border-top: 1px solid rgba(236, 239, 255, 0.08);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    background: #1b1d24;
  }
  .bm-btn {
    min-width: 88px;
    padding: 7px 14px;
    border-radius: 3px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    border: none;
  }
  .bm-btn:disabled {
    opacity: 0.5;
    cursor: wait;
  }
  .bm-btn.ghost {
    background: transparent;
    color: #b7bed8;
    border: 1px solid rgba(236, 239, 255, 0.14);
  }
  .bm-btn.ghost:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }
  .bm-btn.primary {
    background: #3f51b5;
    color: #fff;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.28);
  }
  .bm-btn.primary:hover:not(:disabled) {
    background: #4e62cf;
  }
</style>
