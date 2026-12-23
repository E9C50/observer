<script lang="ts">
  import { session } from '../lib/state/session.svelte';
  import { ui } from '../lib/state/ui.svelte';
  import { proxify } from '../lib/api/http';
  import { badgeToDataUrl, normalizeBadge } from '../lib/game/badgeSvg';
  import { t, LOCALE_OPTIONS, i18n, setLocale } from '../lib/i18n/index.svelte';

  let badgeUrl = $derived.by(() => {
    const v = session.badgeVersion;
    if (session.user?.badge && (!session.isOfficial || session.resolvedOfficialBadge)) {
      return badgeToDataUrl(normalizeBadge(session.user.badge), true);
    }
    if (session.server && session.user?.username) {
      const bust = v > 0 ? `&_v=${v}` : '';
      return proxify(`${session.server.url}api/user/badge-svg?username=${encodeURIComponent(session.user.username)}&border=1${bust}`);
    }
    return '';
  });

  let profileOpen = $state(false);
  let langOpen = $state(false);
  let currentLocaleOpt = $derived(LOCALE_OPTIONS.find((o) => o.value === i18n.locale) ?? LOCALE_OPTIONS[0]);

  let cpuLimit = $derived(session.user?.cpu || 100);
  let cpuUsedNum = $derived(typeof session.cpu.cpu === 'number' ? session.cpu.cpu : 0);
  let cpuPct = $derived(Math.min(100, cpuLimit > 0 ? (cpuUsedNum / cpuLimit) * 100 : 0));
  let cpuWarnOpacity = $derived(Math.min(1, cpuLimit > 0 ? cpuUsedNum / cpuLimit : 0));
  let memPct = $derived(Math.min(100, (session.cpu.memory / (2048 * 1024)) * 100));
  let memWarnOpacity = $derived(Math.min(1, session.cpu.memory / (2048 * 1024)));
  let isPtr = $derived(session.server?.id === 'ptr' || Boolean(session.server?.url?.includes('/ptr')));

  function fmtCredits(n: number) {
    if (!Number.isFinite(n)) return '0.000';
    return n >= 1e6
      ? n.toLocaleString('en-US', { maximumFractionDigits: 0 })
      : n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  }
</script>

<svelte:window
  onclick={() => {
    profileOpen = false;
    langOpen = false;
  }}
/>

<header class="navbar">
  <div class="navbar-header">
    <button
      type="button"
      class="burger"
      class:active={ui.menuOpen}
      onclick={(e) => (e.stopPropagation(), (ui.menuOpen = !ui.menuOpen))}
      aria-label={t('header.menu')}
    >
      <span class="b1"><i></i><i></i></span>
      <span class="b2"></span>
      <span class="b3"></span>
      {#if session.unreadMessages > 0}
        <span class="navbar-counter">{session.unreadMessages}</span>
      {/if}
    </button>

    <button
      type="button"
      class="navbar-brand"
      onclick={() => {
        ui.menuOpen = false;
        ui.page = 'world';
      }}
      title={t('header.brandTitle')}
    >
      <img class="logotype" src="/icons/logotype.svg" alt="Screeps" />
    </button>
  </div>

  <div class="navbar-spacer"></div>

  <div class="navbar-right">
    <!-- Official .navbar-resources -->
    <div class="navbar-resources">
      {#if session.user?.money !== undefined}
        <button
          type="button"
          class="res-link credits"
          onclick={() => (ui.page = 'market')}
          title={t('header.creditsTitle', {
            amount: session.user.money.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 }),
          })}
        >
          <img class="res-ico" src="/icons/resource-credits.svg" alt="" />
          <span>{fmtCredits(session.user.money)}</span>
        </button>
      {/if}
      {#if session.isOfficial && session.user?.resources}
        <button
          type="button"
          class="res-group"
          onclick={() => (ui.page = 'inventory')}
          title={t('header.inventoryTitle')}
        >
          <span class="res-item cpu-unlock" title={t('header.cpuUnlocks')}>
            <img class="res-ico" src="/icons/resource-cpu-unlock.svg" alt="" />
            <span>{session.user.resources.cpuUnlock || 0}</span>
          </span>
          <span class="res-item pixels" title={t('header.pixels')}>
            <img class="res-ico" src="/icons/resource-pixel.svg" alt="" />
            <span>{session.user.resources.pixel || 0}</span>
          </span>
          <span class="res-item keys" title={t('header.accessKeys')}>
            <img class="res-ico" src="/icons/resource-access-key.svg" alt="" />
            <span>{session.user.resources.accessKey || 0}</span>
          </span>
        </button>
      {/if}
    </div>

    <!-- Optional server welcome announcement reopen button (when server provides welcomeText) -->
    {#if session.welcomeText}
      <button
        type="button"
        class="navbar-notice"
        class:active={ui.welcomeOpen}
        onclick={() => (ui.welcomeOpen = true)}
        title={t('header.serverAnnouncement')}
        aria-label={t('header.serverAnnouncement')}
      >
        <svg class="notice-ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M18 11v2h4v-2h-4zm-2 6.61c.96.71 2.21 1.65 3.2 2.39.4-.53.8-1.07 1.2-1.6-.99-.74-2.24-1.68-3.2-2.4-.4.54-.8 1.08-1.2 1.61zM20.4 5.6c-.4-.53-.8-1.07-1.2-1.6-.99.74-2.24 1.68-3.2 2.4.4.53.8 1.07 1.2 1.6.96-.72 2.21-1.65 3.2-2.4zM4 9c-1.1 0-2 .9-2 2v2c0 1.1.9 2 2 2h1v4h2v-4h1l5 3V6L8 9H4zm11.5 3c0-1.33-.58-2.53-1.5-3.35v6.69c.92-.81 1.5-2.01 1.5-3.34z" />
        </svg>
      </button>
    {/if}

    <!-- Subtle compact language switcher dropdown -->
    <div class="navbar-lang" class:open={langOpen} role="presentation" onclick={(e) => e.stopPropagation()}>
      <button
        type="button"
        class="navbar-lang-btn"
        class:active={langOpen}
        onclick={() => {
          langOpen = !langOpen;
          if (langOpen) profileOpen = false;
        }}
        title={`${t('common.language')}: ${currentLocaleOpt.label}`}
        aria-label={t('common.language')}
        aria-expanded={langOpen}
      >
        <svg class="lang-ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2a10 10 0 100 20 10 10 0 000-20zm6.93 6h-2.95a15.65 15.65 0 00-1.38-3.56A8.03 8.03 0 0118.93 8zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2H4.26zm.81 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 015.07 16zm2.95-8H5.07a7.99 7.99 0 014.33-3.56A15.65 15.65 0 008.02 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2s.07-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2zm.26 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 01-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z" />
        </svg>
        <span class="lang-short">{currentLocaleOpt.short}</span>
      </button>

      {#if langOpen}
        <div class="lang-dd" role="menu">
          {#each LOCALE_OPTIONS as opt (opt.value)}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={i18n.locale === opt.value}
              class:selected={i18n.locale === opt.value}
              onclick={() => {
                setLocale(opt.value);
                langOpen = false;
              }}
            >
              <span class="lang-opt-label">{opt.label}</span>
              <span class="lang-opt-tag">{opt.short}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Official .navbar-messages -->
    <button
      type="button"
      class="navbar-messages"
      class:unread={session.unreadMessages > 0}
      onclick={() => (ui.page = 'messages')}
      title={t('header.messages')}
    >
      <svg class="mail-ico" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z" />
      </svg>
      <span class="msg-count">{session.unreadMessages}</span>
    </button>

    <!-- Official .navbar-profile (209px, #223F34, with embedded right-flush 50px #22523E .navbar-sysbar) -->
    <div class="navbar-profile" class:open={profileOpen} role="presentation" onclick={(e) => e.stopPropagation()}>
      <button
        type="button"
        class="navbar-profile-btn"
        class:open={profileOpen}
        onclick={() => {
          profileOpen = !profileOpen;
          if (profileOpen) langOpen = false;
        }}
        title={t('header.sysbarTitle', { cpu: cpuUsedNum, cpuLimit, mem: Math.round(session.cpu.memory / 1024) })}
      >
        <span class="profile-left">
          {#if badgeUrl}
            <img class="profile-icon" src={badgeUrl} alt="" />
          {:else}
            <span class="profile-icon"></span>
          {/if}
          <span class="username">{session.user?.username}</span>
        </span>
        {#if !profileOpen}
          <span class="navbar-sysbar">
            <span class="sys-row cpu">
              <span class="sysbar-indicator">
                <span class="sysbar-progress" style="width:{cpuPct}%">
                  <span class="sys-warn" style="opacity:{cpuWarnOpacity}"></span>
                  {#if cpuPct >= 100}<span class="sys-err"></span>{/if}
                </span>
              </span>
            </span>
            <span class="sys-row mem">
              <span class="sysbar-indicator">
                <span class="sysbar-progress" style="width:{memPct}%">
                  <span class="sys-warn" style="opacity:{memWarnOpacity}"></span>
                </span>
              </span>
            </span>
          </span>
        {/if}
      </button>

      {#if profileOpen}
        <div class="profile-dd">
          <div class="dd-sysbar">
            <div class="dd-bar-block">
              <div class="dd-bar-track">
                <div class="dd-bar-fill" style="width:{cpuPct}%">
                  <div class="sys-warn" style="opacity:{cpuWarnOpacity}"></div>
                  {#if cpuPct >= 100}<div class="sys-err"></div>{/if}
                </div>
              </div>
              <div class="dd-bar-title">
                <span>CPU:</span> <strong>{cpuUsedNum}</strong> / {cpuLimit}
              </div>
            </div>
            <div class="dd-bar-block">
              <div class="dd-bar-track">
                <div class="dd-bar-fill" style="width:{memPct}%">
                  <div class="sys-warn" style="opacity:{memWarnOpacity}"></div>
                </div>
              </div>
              <div class="dd-bar-title">
                <span>{t('header.memLabel')}</span> <strong>{Math.round(session.cpu.memory / 1024)}</strong> / 2048 KB
              </div>
            </div>
          </div>

          <div class="profile-options">
            <button type="button" onclick={() => ((profileOpen = false), ui.openProfile())}>{t('header.viewProfile')}</button>
            <button type="button" onclick={() => ((profileOpen = false), (ui.badgeEditorOpen = true))}>{t('header.changeBadge')}</button>
            <button type="button" onclick={() => ((ui.page = 'inventory'), (profileOpen = false))}>{t('header.inventorySkins')}</button>
            <button type="button" onclick={() => ((ui.page = 'overview'), (profileOpen = false))}>{t('menu.overview')}</button>
            <button type="button" onclick={() => ((ui.page = 'power'), (profileOpen = false))}>{t('menu.powerCreeps')}</button>
            <button type="button" onclick={() => ((ui.page = 'leaderboard'), (profileOpen = false))}>{t('menu.leaderboard')}</button>
            <button type="button" onclick={() => ((ui.page = 'settings'), (profileOpen = false))}>{t('header.manageAccount')}</button>
            <button type="button" onclick={() => ((profileOpen = false), session.disconnect())}>{t('menu.changeServer')}</button>
            <button type="button" class="danger" onclick={() => ((profileOpen = false), session.logout())}>{t('header.signOut')}</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
</header>

{#if isPtr}
  <div class="ptr-header">
    {t('header.ptrBanner')}
  </div>
{/if}

<style>
  header.navbar {
    height: var(--header-h);
    flex: 0 0 var(--header-h);
    background: #191a1e;
    border-bottom: 1px solid #111;
    display: flex;
    align-items: stretch;
    position: relative;
    z-index: 1100;
  }
  .navbar-header {
    display: flex;
    align-items: stretch;
    flex-shrink: 0;
  }
  .burger {
    width: 52px;
    padding: 0 16px;
    background: none;
    border: none;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    opacity: 0.65;
    position: relative;
    transition: opacity 0.2s, transform 0.25s;
  }
  .burger:hover,
  .burger.active {
    opacity: 1;
  }
  .burger span {
    display: block;
    height: 2px;
    border-radius: 2px;
    transition: transform 0.28s, width 0.28s, opacity 0.2s;
  }
  .b1 {
    display: flex !important;
    gap: 4px;
    background: none;
  }
  .b1 i {
    display: block;
    height: 2px;
    border-radius: 2px;
  }
  .b1 i:first-child {
    width: 10px;
    background: rgba(236, 239, 255, 0.45);
  }
  .b1 i:last-child {
    width: 6px;
    background: rgba(89, 115, 255, 0.7);
  }
  .b2 {
    width: 14px;
    background: rgba(236, 239, 255, 0.8);
  }
  .b3 {
    width: 20px;
    background: rgba(236, 239, 255, 0.45);
  }
  .burger.active .b1 {
    transform: translateY(7px) rotate(45deg);
    width: 18px;
  }
  .burger.active .b1 i:first-child {
    width: 18px;
    background: rgba(236, 239, 255, 0.85);
  }
  .burger.active .b1 i:last-child {
    display: none;
  }
  .burger.active .b2 {
    opacity: 0;
  }
  .burger.active .b3 {
    transform: translateY(-7px) rotate(-45deg);
    width: 18px;
    background: rgba(236, 239, 255, 0.85);
  }
  .navbar-counter {
    position: absolute;
    top: 7px;
    right: 7px;
    min-width: 15px;
    height: 15px !important;
    line-height: 15px;
    border-radius: 50% !important;
    background: #e43838;
    color: #fff;
    font-size: 9px;
    font-weight: 700;
    text-align: center;
    padding: 0 3px;
  }

  .navbar-brand {
    background: none;
    border: none;
    cursor: pointer;
    padding: 0 15px 0 4px;
    display: flex;
    align-items: center;
  }
  .logotype {
    height: 22px;
    width: auto;
    display: block;
  }

  .navbar-spacer {
    flex: 1;
    min-width: 0;
  }

  .navbar-right {
    display: flex;
    align-items: stretch;
    flex-shrink: 0;
  }

  /* Official .navbar-resources */
  .navbar-resources {
    display: flex;
    align-items: stretch;
    margin-right: 4px;
    font-size: 13px;
    color: rgba(236, 239, 255, 0.8);
  }
  .res-link {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 10px;
    background: none;
    border: none;
    color: rgba(236, 239, 255, 0.8);
    cursor: pointer;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .res-link:hover {
    background: #292929;
  }
  .res-group {
    display: inline-flex;
    align-items: center;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }
  .res-group:hover {
    background: #292929;
  }
  .res-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 8px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .res-item.cpu-unlock {
    color: #47b165;
  }
  .res-item.pixels {
    color: #ff7378;
  }
  .res-item.keys {
    color: #ccbc30;
  }
  .res-ico {
    height: 15px;
    width: auto;
    display: block;
  }

  /* Server welcome announcement reopen button */
  .navbar-notice {
    width: 42px;
    height: 100%;
    background: none;
    border: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: rgba(236, 239, 255, 0.55);
    transition: background 0.15s, color 0.15s;
  }
  .navbar-notice:hover,
  .navbar-notice.active {
    background: #292929;
    color: #5db4ff;
  }
  .notice-ico {
    width: 17px;
    height: 17px;
    fill: currentColor;
    display: block;
  }

  /* Subtle compact language switcher */
  .navbar-lang {
    position: relative;
    display: flex;
    align-items: stretch;
  }
  .navbar-lang-btn {
    height: 100%;
    padding: 0 9px;
    background: none;
    border: none;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: rgba(236, 239, 255, 0.5);
    font-size: 11px;
    font-weight: 500;
    transition: background 0.15s, color 0.15s;
  }
  .navbar-lang-btn:hover,
  .navbar-lang-btn.active {
    background: #292929;
    color: rgba(236, 239, 255, 0.92);
  }
  .lang-ico {
    width: 15px;
    height: 15px;
    fill: currentColor;
    display: block;
    flex-shrink: 0;
  }
  .lang-short {
    letter-spacing: 0.2px;
    line-height: 1;
  }
  .lang-dd {
    position: absolute;
    top: 100%;
    right: 0;
    min-width: 132px;
    padding: 4px;
    background: #1e2028;
    border: 1px solid rgba(236, 239, 255, 0.12);
    border-top: none;
    border-radius: 0 0 4px 4px;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
    display: flex;
    flex-direction: column;
    gap: 2px;
    z-index: 1200;
  }
  .lang-dd button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    padding: 6px 9px;
    border: none;
    border-radius: 3px;
    background: transparent;
    color: rgba(236, 239, 255, 0.78);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .lang-dd button:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
  }
  .lang-dd button.selected {
    background: rgba(89, 115, 255, 0.22);
    color: #b7c6ff;
    font-weight: 500;
  }
  .lang-opt-tag {
    font-size: 10px;
    opacity: 0.6;
  }

  /* Official .navbar-messages */
  .navbar-messages {
    width: 50px;
    height: 100%;
    background: none;
    border: none;
    cursor: pointer;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    color: rgba(255, 255, 255, 0.22);
    transition: background 0.15s, color 0.15s;
  }
  .navbar-messages:hover {
    background: #333;
    color: rgba(255, 255, 255, 0.5);
  }
  .navbar-messages.unread {
    color: rgba(255, 255, 255, 0.55);
  }
  .mail-ico {
    width: 24px;
    height: 24px;
    fill: currentColor;
  }
  .msg-count {
    position: absolute;
    top: 5px;
    right: 6px;
    min-width: 17px;
    height: 17px;
    line-height: 17px;
    border-radius: 50%;
    font-size: 10px;
    font-weight: 600;
    background: rgba(136, 136, 136, 0.53);
    color: #bbb;
    text-align: center;
    padding: 0 3px;
  }
  .navbar-messages.unread .msg-count {
    background: rgba(255, 46, 46, 0.72);
    color: #fff;
  }

  /* Official .navbar-profile (209px, #223F34 + embedded right 50px #22523E .navbar-sysbar) */
  .navbar-profile {
    position: relative;
    display: flex;
    align-items: stretch;
  }
  .navbar-profile-btn {
    width: 209px;
    height: 100%;
    padding: 0 0 0 10px;
    border: 0;
    background: #223f34;
    color: #ccc;
    font-weight: bold;
    font-size: 12px;
    cursor: pointer;
    display: flex;
    align-items: stretch;
    justify-content: space-between;
    text-align: left;
  }
  .navbar-profile-btn:hover {
    background: #2a4b3e;
  }
  .navbar-profile-btn:hover .navbar-sysbar {
    background: #2e5f44;
  }
  .navbar-profile-btn.open {
    background: #fff;
    color: #888;
  }
  .profile-left {
    display: flex;
    align-items: center;
    min-width: 0;
    flex: 1;
    padding-right: 6px;
  }
  .profile-icon {
    width: 22px;
    height: 22px;
    border-radius: 100%;
    background: #555;
    margin-right: 7px;
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.45);
    flex-shrink: 0;
    display: inline-block;
  }
  .username {
    font-size: 13px;
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .navbar-sysbar {
    width: 50px;
    height: 100%;
    background: #22523e;
    padding: 3px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .sys-row {
    display: block;
    position: relative;
    height: 8px;
  }
  .sysbar-indicator {
    display: block;
    position: relative;
    width: 100%;
    height: 8px;
    background: #1e3c2c;
    overflow: hidden;
  }
  .sysbar-progress {
    display: block;
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: #609f82;
    transition: width 0.33s;
  }
  .sys-warn {
    display: block;
    position: absolute;
    inset: 0;
    background: #ffd180;
    pointer-events: none;
  }
  .sys-err {
    display: block;
    position: absolute;
    inset: 0;
    background: #ff5154;
    pointer-events: none;
  }

  /* Official white 209px profile dropdown */
  .profile-dd {
    position: absolute;
    top: 100%;
    right: 0;
    width: 209px;
    background: #fff;
    color: #444;
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.45);
    z-index: 1200;
  }
  .dd-sysbar {
    padding: 8px 10px 10px;
    background: #fff;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .dd-bar-block {
    position: relative;
    height: 20px;
  }
  .dd-bar-track {
    position: absolute;
    inset: 0;
    background: #e0e0e0;
    overflow: hidden;
  }
  .dd-bar-fill {
    position: relative;
    height: 100%;
    background: #46db78;
    transition: width 0.33s;
  }
  .dd-bar-title {
    position: relative;
    z-index: 1;
    line-height: 20px;
    padding: 0 7px;
    font-size: 11px;
    color: #333;
  }
  .dd-bar-title span {
    color: #555;
  }
  .profile-options {
    background: #e0e0e0;
    padding: 4px 0;
    display: flex;
    flex-direction: column;
  }
  .profile-options button {
    background: none;
    border: none;
    text-align: left;
    padding: 6px 12px;
    font-size: 12px;
    color: #428bca;
    cursor: pointer;
  }
  .profile-options button:hover {
    background: #d5d5d5;
    text-decoration: underline;
  }
  .profile-options button.danger {
    color: #ff3336;
  }

  .ptr-header {
    height: 30px;
    flex: 0 0 30px;
    line-height: 30px;
    text-align: center;
    background: #2b2820;
    color: #a2a288;
    font-size: 12px;
    border-bottom: 1px solid #111;
  }
</style>
