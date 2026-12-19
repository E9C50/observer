<script lang="ts">
  import { ui } from '../../lib/state/ui.svelte';
  import Overview from './Overview.svelte';
  import Inventory from './Inventory.svelte';
  import Profile from './Profile.svelte';
  import PowerCreeps from './PowerCreeps.svelte';
  import Market from './Market.svelte';
  import Leaderboard from './Leaderboard.svelte';
  import Messages from './Messages.svelte';
  import Settings from './Settings.svelte';
</script>

<div class="page-host">
  {#key `${ui.page}:${ui.profileUsername ?? ''}`}
    <div class="page-frame fade-in">
      {#if ui.page === 'overview'}
        <Overview />
      {:else if ui.page === 'inventory'}
        <Inventory />
      {:else if ui.page === 'profile'}
        <Profile />
      {:else if ui.page === 'power'}
        <PowerCreeps />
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
    background: #1b1b1b;
    color: #ccc;
    font-family: Roboto, sans-serif;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .page-frame {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
</style>
