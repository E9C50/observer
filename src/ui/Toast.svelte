<script lang="ts">
  import { ui } from '../lib/state/ui.svelte';
</script>

{#if ui.toast}
  <div class="toast" class:error={ui.toast.kind === 'error'}>{ui.toast.text}</div>
{/if}

<style>
  .toast {
    position: fixed;
    bottom: 40px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(40, 40, 40, 0.95);
    color: #ddd;
    padding: 8px 16px;
    border-radius: 3px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    z-index: 3000;
    font-size: 13px;
    animation: fadein 0.2s;
    max-width: 70vw;
  }
  .toast.error {
    background: #6b2f2f;
    color: #ffd0d0;
  }
  :global(html.is-mobile) .toast {
    bottom: calc(var(--sab) + 74px);
    max-width: calc(100vw - 24px);
    border-radius: 10px;
    text-align: center;
  }
  @keyframes fadein {
    from {
      opacity: 0;
      transform: translate(-50%, 8px);
    }
  }
</style>
