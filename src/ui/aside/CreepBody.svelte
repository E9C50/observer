<script lang="ts">
  import { BODYPART_COLORS } from '../../lib/game/format';
  import { normalizeBody, type BodyPart } from './helpers';

  interface Props {
    body: unknown;
    showCount?: boolean;
  }

  let { body, showCount = true }: Props = $props();

  let parts = $derived<BodyPart[]>(normalizeBody(body));

  function partTooltip(p: BodyPart): string {
    const boost = p.boost ? `\nboost: ${p.boost}` : '';
    const hits = typeof p.hits === 'number' ? p.hits : 100;
    return `type: ${p.type}\nhits: ${hits}/100${boost}`;
  }
</script>

{#if parts.length > 0}
  <div class="body">
    <div class="body-header">
      <span class="label">Body</span>
      {#if showCount}
        <span class="pull-right">{parts.length} {parts.length === 1 ? 'part' : 'parts'}</span>
      {/if}
    </div>
    <div class="body-dots">
      {#each parts as part, idx (idx)}
        {@const hits = typeof part.hits === 'number' ? part.hits : 100}
        {@const bg = BODYPART_COLORS[part.type] || '#888'}
        <div
          class="bodypart"
          class:boost={!!part.boost}
          style="background-color:{bg}"
          title={partTooltip(part)}
        >
          {#if hits < 100}
            <div class="dead-overlay">
              <i style="bottom:{Math.max(0, Math.min(100, hits))}%"></i>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .body {
    margin: 6px -10px 8px -10px;
    background-color: #222;
    padding: 5px 10px 7px 10px;
  }
  .body-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 5px;
  }
  .body-header .label {
    margin-right: 0;
  }
  .pull-right {
    font-weight: normal;
    color: #aaa;
  }
  .body-dots {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }
  .bodypart {
    position: relative;
    display: inline-block;
    width: 13px;
    height: 13px;
    border-radius: 100%;
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.6);
    overflow: hidden;
    flex-shrink: 0;
  }
  .bodypart.boost {
    width: 17px;
    height: 17px;
    border: 2px solid #fff;
    margin: -2px;
  }
  .dead-overlay {
    position: absolute;
    left: 1px;
    right: 1px;
    top: 1px;
    bottom: 1px;
    z-index: 2;
    overflow: hidden;
    border-radius: 100%;
  }
  .dead-overlay i {
    position: absolute;
    z-index: 1;
    top: 0;
    left: 0;
    right: 0;
    background-color: #000;
  }
</style>
