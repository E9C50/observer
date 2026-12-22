<script lang="ts">
  import { onMount } from 'svelte';
  import { session } from './lib/state/session.svelte';
  import { getLastServerId } from './lib/state/config';
  import Login from './ui/Login.svelte';
  import Game from './ui/Game.svelte';

  let autoTried = $state(false);

  $effect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = session.settings.language;
    }
  });

  onMount(async () => {
    // auto-login with saved credentials
    const id = getLastServerId();
    const server = session.servers.find((s) => s.id === id);
    if (server && (server.token || (server.email && server.password))) {
      await session.connect(server, server.token ? { token: server.token } : { email: server.email, password: server.password });
    }
    autoTried = true;
  });
</script>

{#if session.status === 'online'}
  <Game />
{:else if autoTried || session.status === 'error'}
  <Login />
{:else}
  <div class="splash">
    <div class="logo">SCREEPS</div>
    <div class="bar"></div>
  </div>
{/if}

<style>
  .splash {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 16px;
    background: linear-gradient(to bottom, #222 0%, #111 100%);
  }
  .logo {
    font-size: 34px;
    letter-spacing: 8px;
    font-weight: 300;
    color: var(--amber);
  }
  .bar {
    width: 200px;
    height: 2px;
    background: #00695c;
    position: relative;
    overflow: hidden;
  }
  .bar::after {
    content: '';
    position: absolute;
    left: -40%;
    width: 40%;
    height: 100%;
    background: var(--amber);
    animation: slide 1.2s ease-in-out infinite;
  }
  @keyframes slide {
    to {
      left: 100%;
    }
  }
</style>
