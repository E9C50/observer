<script lang="ts">
  import { ui } from '../../lib/state/ui.svelte';
  import Overview from './Overview.svelte';
  import Market from './Market.svelte';
  import Leaderboard from './Leaderboard.svelte';
  import Messages from './Messages.svelte';
  import Settings from './Settings.svelte';
</script>

<div class="page-host">
  {#key ui.page}
    <div class="page-frame fade-in">
      {#if ui.page === 'overview' || ui.page === 'profile'}
        <Overview />
      {:else if ui.page === 'market'}
        <Market />
      {:else if ui.page === 'leaderboard'}
        <Leaderboard />
      {:else if ui.page === 'messages'}
        <Messages />
      {:else if ui.page === 'settings'}
        <Settings />
      {:else}
        <Overview />
      {/if}
    </div>
  {/key}
</div>

<style>
  .page-host {
    position: absolute;
    inset: 0;
    z-index: 50;
    background: radial-gradient(50% 35% at 15% 0%, rgba(89, 115, 255, 0.09), transparent),
      linear-gradient(180deg, var(--ui-bg) 0%, var(--ui-bg2) 100%);
    color: var(--ui-text-80);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .page-frame {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
</style>
