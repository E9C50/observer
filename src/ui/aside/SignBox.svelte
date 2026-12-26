<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { fmtDate } from '../../lib/game/format';
  import { badgeUrl } from './helpers';

  interface SignData {
    text?: string;
    datetime?: number | string;
    time?: number;
    user?: string;
  }

  interface Props {
    sign: SignData;
    author?: string;
    isHard?: boolean;
  }

  let { sign, author = '', isHard = false }: Props = $props();

  let imgFailed = $state(false);
  let url = $derived(!isHard && author ? badgeUrl(author) : '');
  let dateStr = $derived(sign.datetime ? fmtDate(sign.datetime) : '');

  $effect(() => {
    void url;
    imgFailed = false;
  });
</script>

{#if sign && sign.text}
  <div class="controller-sign">
    <div class="controller-sign__text selectable">
      <span class="label">{t('aside.sign')}:</span>
      &ldquo;{sign.text}&rdquo;
    </div>
    {#if isHard || author}
      <div class="controller-sign__author">
        &mdash;&nbsp;
        {#if isHard}
          <span>Screeps</span>
        {:else}
          <span class="author-link" title={author}>
            {#if url && !imgFailed}
              <img class="tiny-badge" src={url} alt="" onerror={() => (imgFailed = true)} />
            {/if}
            {author}
          </span>
        {/if}
      </div>
    {/if}
    {#if dateStr || sign.time}
      <div class="controller-sign__date" title={sign.time ? t('aside.tickNum', { tick: sign.time }) : undefined}>
        {dateStr || t('aside.tickNum', { tick: sign.time ?? '' })}
      </div>
    {/if}
  </div>
{/if}

<style>
  .controller-sign {
    margin: 8px -10px 6px -10px;
    background-color: #222;
    padding: 8px 10px 6px 10px;
    text-align: left;
  }
  .controller-sign:last-child {
    margin-bottom: -10px;
  }
  :global(.object-properties.mobile) .controller-sign {
    margin: 8px 0 2px 0;
    padding: 7px 0 2px 0;
    background-color: transparent;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }
  .controller-sign__text {
    color: #aaa;
    font-size: 12px;
    line-height: 1.4;
    word-break: break-word;
    white-space: pre-wrap;
  }
  .controller-sign__author {
    margin-top: 2px;
    text-align: right;
    font-size: 12px;
    color: #aaa;
  }
  .author-link {
    color: #428bca;
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .tiny-badge {
    width: 10px;
    height: 10px;
    border-radius: 100%;
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.4);
    position: relative;
    top: -1px;
    flex-shrink: 0;
  }
  .controller-sign__date {
    text-align: right;
    color: #777;
    font-size: 11px;
    margin-top: 1px;
  }
</style>
