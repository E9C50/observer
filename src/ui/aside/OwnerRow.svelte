<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { badgeUrl } from './helpers';
  import { ui } from '../../lib/state/ui.svelte';

  interface Props {
    label?: string;
    username: string;
    userId?: string | null;
    suffix?: string;
  }

  let { label, username, userId = null, suffix = '' }: Props = $props();

  let displayLabel = $derived(label === undefined ? t('aside.owner') : label);

  let imgFailed = $state(false);
  let url = $derived(badgeUrl(username));
  let isNpc = $derived(
    userId === '0' ||
      userId === '1' ||
      userId === '2' ||
      userId === '3' ||
      username === 'Invader' ||
      username === 'Source Keeper',
  );

  $effect(() => {
    void url;
    imgFailed = false;
  });
</script>

<div class="prop-line">
  {#if displayLabel}
    <span class="label">{displayLabel}:</span>
  {/if}
  {#if isNpc}
    <span class="owner-npc">{username}</span>
  {:else}
    <button
      type="button"
      class="owner-link"
      title={t('aside.viewProfile', { username })}
      onclick={() => ui.openProfile(username)}
    >
      {#if url && !imgFailed}
        <img class="badge" src={url} alt="" onerror={() => (imgFailed = true)} />
      {/if}
      <span class="name">{username}</span>
    </button>
  {/if}
  {#if suffix}
    <span class="suffix">{suffix}</span>
  {/if}
</div>

<style>
  .prop-line {
    line-height: 1.55;
    word-break: break-word;
  }
  .owner-link {
    background: none;
    border: none;
    padding: 0;
    font: inherit;
    color: #428bca;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    vertical-align: baseline;
    cursor: pointer;
  }
  .owner-link:hover .name {
    text-decoration: underline;
  }
  .owner-npc {
    color: #aaa;
  }
  .badge {
    width: 11px;
    height: 11px;
    border-radius: 100%;
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.4);
    position: relative;
    top: 1px;
    flex-shrink: 0;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 120px;
  }
  .suffix {
    color: #aaa;
    margin-left: 3px;
  }
</style>
