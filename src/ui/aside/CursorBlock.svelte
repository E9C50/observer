<script lang="ts">
  import { ui } from '../../lib/state/ui.svelte';
  import AsideBlock from './AsideBlock.svelte';
</script>

<!-- Exact official room.html .cursor block: X (45%), Y (45%), Terrain below -->
<AsideBlock id="cursor" title="Cursor" defaultOpen={true}>
  <div class="cursor">
    <div class="xy">
      <div class="x"><span class="label">X:</span>{ui.hover ? ui.hover.x : '—'}</div>
      <div class="y"><span class="label">Y:</span>{ui.hover ? ui.hover.y : '—'}</div>
    </div>
    <div>
      <span class="label">Terrain:</span>{ui.hover?.terrain || '—'}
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
