<script lang="ts">
  import { session } from '../lib/state/session.svelte';
  import { ui, type Page } from '../lib/state/ui.svelte';
  import { openExternalUrl } from '../lib/api/http';
  import { t, type CommonKey } from '../lib/i18n/index.svelte';

  interface MenuItem {
    id: Page | string;
    labelKey: CommonKey;
    icon: string;
    href?: string;
    accent?: 'arena' | 'world';
  }

  // Exact official Screeps app-menu groups & order (menu.data.ts + top.html)
  const groups: MenuItem[][] = [
    [
      {
        id: 'overview',
        labelKey: 'menu.overview',
        icon: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
      },
      {
        id: 'world',
        labelKey: 'menu.world',
        icon: 'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zm6.93 6h-2.95c-.32-1.25-.78-2.45-1.38-3.56 1.84.63 3.37 1.91 4.33 3.56zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2 0 .68.06 1.34.14 2H4.26zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56-1.84-.63-3.37-1.9-4.33-3.56zm2.95-8H5.08c.96-1.66 2.49-2.93 4.33-3.56C8.81 5.55 8.35 6.75 8.03 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2 0-.68.07-1.35.16-2h4.68c.09.65.16 1.32.16 2 0 .68-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95c-.96 1.65-2.49 2.93-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2 0-.68-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z',
      },
      {
        id: 'power',
        labelKey: 'menu.powerCreeps',
        icon: 'M11 21h-1l1-7H7.5c-.88 0-.33-.75-.31-.78C8.48 10.94 10.42 7.54 13.01 3h1l-1 7h3.51c.4 0 .62.19.4.66C12.97 17.55 11 21 11 21z',
      },
      {
        id: 'market',
        labelKey: 'menu.market',
        icon: 'M7 18a2 2 0 100 4 2 2 0 000-4zM1 2v2h2l3.6 7.6-1.4 2.4A2 2 0 007 17h12v-2H7.4l1.1-2h7.5a2 2 0 001.7-1l3.6-6.5A1 1 0 0020.4 4H5.2l-.9-2H1zm16 16a2 2 0 100 4 2 2 0 000-4z',
      },
      {
        id: 'inventory',
        labelKey: 'menu.inventory',
        icon: 'M20 6h-3V4c0-1.1-.9-2-2-2H9c-1.1 0-2 .9-2 2v2H4c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zM9 4h6v2H9V4zm11 15H4V8h16v11zm-8-9l1.45 2.95L16.7 13.4l-2.35 2.29.55 3.24L12 17.4l-2.9 1.53.55-3.24L7.3 13.4l3.25-.45L12 10z',
      },
      {
        id: 'leaderboard',
        labelKey: 'menu.leaderboard',
        icon: 'M7 21H3V10h4v11zm7 0h-4V3h4v18zm7 0h-4v-7h4v7z',
      },
    ],
    [
      {
        id: 'docs',
        labelKey: 'menu.docs',
        icon: 'M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z',
        href: 'https://docs.screeps.com/',
      },
      {
        id: 'profile',
        labelKey: 'menu.profile',
        icon: 'M12 12c2.7 0 5-2.3 5-5s-2.3-5-5-5-5 2.3-5 5 2.3 5 5 5zm0 2c-3.3 0-10 1.7-10 5v3h20v-3c0-3.3-6.7-5-10-5z',
      },
      {
        id: 'messages',
        labelKey: 'menu.messages',
        icon: 'M20 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V6a2 2 0 00-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z',
      },
      {
        id: 'settings',
        labelKey: 'menu.settings',
        icon: 'M19.4 13a7.5 7.5 0 000-2l2.1-1.6-2-3.5-2.5 1a7.3 7.3 0 00-1.7-1L15 3h-4l-.4 2.7a7.3 7.3 0 00-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 000 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1L11 21h4l.4-2.7c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5L19.4 13zM13 15.5a3.5 3.5 0 110-7 3.5 3.5 0 010 7z',
      },
      {
        id: 'change-server',
        labelKey: 'menu.changeServer',
        icon: 'M4 4h16v6H4V4zm0 10h16v6H4v-6zm3-8v2h2V6H7zm0 10v2h2v-2H7z',
      },
    ],
    [
      {
        id: 'blog',
        labelKey: 'menu.news',
        icon: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z',
        href: 'https://screeps.com/forum/',
      },
      {
        id: 'discord',
        labelKey: 'menu.discord',
        icon: 'M20 4.5A17.7 17.7 0 0015.5 3l-.6 1.2a16.4 16.4 0 00-5.8 0L8.5 3A17.7 17.7 0 004 4.5C1.2 8.7.5 12.8.8 16.8a17.9 17.9 0 005.4 2.7l1.2-1.9c-.7-.3-1.3-.6-1.9-1l.5-.4c3.7 1.7 7.8 1.7 11.4 0l.5.4c-.6.4-1.2.7-1.9 1l1.2 1.9a17.9 17.9 0 005.4-2.7c.4-4.7-.7-8.7-2.6-12.3zM8.5 14.3c-1 0-1.9-.9-1.9-2.1s.8-2.1 1.9-2.1c1 0 1.9.9 1.9 2.1s-.8 2.1-1.9 2.1zm7 0c-1 0-1.9-.9-1.9-2.1s.8-2.1 1.9-2.1c1 0 1.9.9 1.9 2.1s-.8 2.1-1.9 2.1z',
        href: 'https://chat.screeps.com/',
      },
      {
        id: 'github',
        labelKey: 'menu.github',
        icon: 'M12 2A10 10 0 008.8 21.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-4.9 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.6 0 0 .8-.3 2.7 1a9.4 9.4 0 015 0c1.9-1.3 2.7-1 2.7-1 .5 1.3.2 2.3.1 2.6.6.7 1 1.6 1 2.7 0 3.8-2.3 4.7-4.6 4.9.4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0012 2z',
        href: 'https://github.com/screeps/screeps',
      },
    ],
  ];

  function go(item: MenuItem) {
    ui.menuOpen = false;
    if (item.href) {
      void openExternalUrl(item.href);
      return;
    }
    if (item.id === 'change-server') {
      session.disconnect();
      return;
    }
    if (item.id === 'profile') {
      ui.openProfile();
      return;
    }
    ui.closeMobileDrawers();
    ui.closeMobileOverlays();
    ui.page = item.id as Page;
  }
</script>

{#if ui.menuOpen}
  <div class="backdrop" role="presentation" onclick={() => (ui.menuOpen = false)}></div>
{/if}
<nav class="menu" class:open={ui.menuOpen}>
  <div class="shadow"></div>
  <div class="wrap">
    {#each groups as group, gi}
      <div class="group" class:first={gi === 0}>
        {#each group as item}
          <a
            href="#{item.id}"
            class="item"
            class:active={ui.page === item.id}
            onclick={(e) => {
              e.preventDefault();
              go(item);
            }}
          >
            <svg viewBox="0 0 24 24" class="ico"><path d={item.icon} /></svg>
            <span>{t(item.labelKey)}</span>
            {#if item.id === 'messages' && session.unreadMessages > 0}
              <span class="badge">{session.unreadMessages}</span>
            {/if}
          </a>
        {/each}
      </div>
    {/each}
    <div class="footer">
      <div class="srv">{session.server?.name}</div>
      <div class="usr">{session.user?.username}</div>
      <div class="legal">
        <a
          href="https://docs.screeps.com/tos.html"
          onclick={(e) => {
            e.preventDefault();
            void openExternalUrl('https://docs.screeps.com/tos.html');
          }}
        >{t('menu.termsOfService')}</a>
        •
        <a
          href="https://docs.screeps.com/privacy-policy.html"
          onclick={(e) => {
            e.preventDefault();
            void openExternalUrl('https://docs.screeps.com/privacy-policy.html');
          }}
        >{t('menu.privacyPolicy')}</a>
      </div>
    </div>
  </div>
</nav>

<style>
  .backdrop {
    position: fixed;
    inset: var(--header-h) 0 0 0;
    z-index: 999;
  }
  .menu {
    position: fixed;
    top: var(--header-h);
    left: 0;
    bottom: 0;
    width: 300px;
    z-index: 1000;
    pointer-events: none;
    opacity: 0;
    transform: translateX(-20px);
    transition: opacity 0.35s ease-in-out, transform 0.35s ease-in-out;
  }
  .menu.open {
    pointer-events: auto;
    opacity: 1;
    transform: none;
  }
  .shadow {
    position: absolute;
    inset: 0;
    background: radial-gradient(33.74% 20.48% at 2.05% 17.9%, rgba(89, 115, 255, 0.16), transparent),
      linear-gradient(90deg, #191b21 0%, rgba(25, 27, 33, 0.71) 42.41%, transparent 100%);
  }
  .wrap {
    position: relative;
    width: 275px;
    height: 100%;
    overflow-y: auto;
    padding: 16px 0 24px;
  }
  .group {
    padding: 10px 0;
    position: relative;
  }
  .group + .group::before {
    content: '';
    position: absolute;
    top: 0;
    left: 50px;
    width: 156px;
    height: 1px;
    background: linear-gradient(270deg, transparent, rgba(236, 239, 255, 0.2));
  }
  .item {
    display: flex;
    align-items: center;
    min-height: 30px;
    max-width: 220px;
    padding: 6px 0 6px 50px;
    color: rgba(236, 239, 255, 0.8);
    font-weight: 300;
    font-size: 15px;
    position: relative;
    text-decoration: none;
    transition: color 0.2s;
  }
  .first .item {
    font-weight: 500;
    padding: 10px 0 10px 50px;
  }
  .item:hover,
  .item.active {
    color: #5973ff;
    text-decoration: none;
  }
  .ico {
    position: absolute;
    left: 16px;
    width: 22px;
    height: 22px;
    fill: currentColor;
    opacity: 0.85;
  }
  .badge {
    margin-left: 10px;
    background: #dc5257;
    color: #fff;
    font-size: 10px;
    font-weight: 600;
    height: 20px;
    line-height: 20px;
    border-radius: 11px;
    padding: 0 8px;
  }
  .footer {
    margin: 22px 0 0 50px;
    font-size: 12px;
    color: rgba(236, 239, 255, 0.4);
    line-height: 1.6;
  }
  .usr {
    color: var(--amber);
    margin-bottom: 6px;
  }
  .legal a {
    color: rgba(236, 239, 255, 0.4);
    text-decoration: none;
  }
  .legal a:hover {
    color: #5973ff;
  }
  :global(html.is-mobile) .backdrop {
    inset: 0;
    background: rgba(0, 0, 0, 0.56);
    z-index: 1200;
  }
  :global(html.is-mobile) .menu {
    top: 0;
    width: min(292px, 82vw);
    z-index: 1210;
  }
  :global(html.is-mobile) .shadow {
    background: #171920;
    box-shadow: 8px 0 32px rgba(0, 0, 0, 0.65);
  }
  :global(html.is-mobile) .wrap {
    width: 100%;
    padding: calc(var(--sat) + 14px) 0 calc(var(--sab) + 28px);
  }
  :global(html.is-mobile) .item {
    min-height: 44px;
    max-width: none;
    padding: 8px 16px 8px 54px;
    font-size: 15px;
  }
</style>
