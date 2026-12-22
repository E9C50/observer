<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import AsideBlock from './AsideBlock.svelte';

  function terrainLabel(terrain?: string): string {
    if (terrain === 'plain') return t('aside.terrain.plain');
    if (terrain === 'swamp') return t('aside.terrain.swamp');
    if (terrain === 'wall') return t('aside.terrain.wall');
    return terrain || '—';
  }
</script>

<!-- Exact official room.html .cursor block: X (45%), Y (45%), Terrain below -->
<AsideBlock id="cursor" title={t('aside.cursor')} defaultOpen={true}>
  <div class="cursor">
    <div class="xy">
      <div class="x"><span class="label">{t('aside.cursor.x')}:</span>{ui.hover ? ui.hover.x : '—'}</div>
      <div class="y"><span class="label">{t('aside.cursor.y')}:</span>{ui.hover ? ui.hover.y : '—'}</div>
    </div>
    <div>
      <span class="label">{t('aside.cursor.terrain')}:</span>{terrainLabel(ui.hover?.terrain)}
    </div>
  </div>
</AsideBlock>

<style>
  .cursor {
    color: #aaa;
    line-height: 1.9;
    font-variant-numeric: tabular-nums;
  }
  .xy {
    display: flex;
  }
  .x,
  .y {
    width: 48%;
  }
</style>
