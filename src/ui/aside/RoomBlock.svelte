<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { session } from '../../lib/state/session.svelte';
  import { ui } from '../../lib/state/ui.svelte';
  import { fmtNum } from '../../lib/game/format';
  import { isHighway, isCenterOrSK } from '../../lib/game/rooms';
  import AsideBlock from './AsideBlock.svelte';
  import SignBox from './SignBox.svelte';
  import { badgeUrl, resolveUsername } from './helpers';

  let roomName = $derived(ui.selectedRoom || ui.cameraRoom || '');
  let heading = $derived(
    roomName
      ? session.shards.length > 1 && session.shard
        ? t('aside.roomHeadingShard', { shard: session.shard, room: roomName })
        : t('aside.roomHeading', { room: roomName })
      : t('aside.room'),
  );

  let roomInfo = $derived.by(() => {
    void ui.roomTick;
    void ui.detailRooms;
    const gameTime = session.gameTime;
    const room = roomName;
    if (!room || !ui.world) return null;

    const state = ui.world.getRoomState(room);
    const stats = ui.world.getRoomStats(room);
    const now = Date.now();
    const novice = stats?.novice && stats.novice > now ? stats.novice : null;
    const respawn = stats?.respawnArea && stats.respawnArea > now ? stats.respawnArea : null;
    const outOfBorders = stats && stats.status && stats.status !== 'normal' && !stats.safeMode;

    if (state && state.initialized) {
      const gt = state.gameTime || gameTime;
      const ctrl = state.controller();
      const ownerId = ctrl?.user || null;
      const ownerName = ownerId ? resolveUsername(state, ownerId) : '';
      const isNpc = ownerId === '2' || ownerId === '3';
      const safeTicks = ctrl?.safeMode && gt && ctrl.safeMode > gt ? ctrl.safeMode - gt : null;
      const res = ctrl?.reservation;
      const resActive = Boolean(res?.user && (!res.endTime || !gt || res.endTime > gt));
      const resUser = resActive ? resolveUsername(state, res.user) : '';
      const sign = ctrl?.hardSign || ctrl?.sign || null;
      const signAuthor = ctrl?.hardSign ? 'Screeps' : sign?.user ? resolveUsername(state, sign.user) : '';

      return {
        ownerId,
        ownerName,
        isNpc,
        resUser,
        safeTicks,
        sign,
        signAuthor,
        signIsHard: Boolean(ctrl?.hardSign),
        novice,
        respawn,
        outOfBorders,
        highway: isHighway(room),
        center: isCenterOrSK(room),
      };
    }

    const ownId = stats?.own?.user || null;
    const ownUser = ownId ? ui.world.getMapUser(ownId) : null;
    const ownName = ownUser?.username || (ownId === '2' ? 'Invader' : ownId === '3' ? 'Source Keeper' : ownId || '');
    const isNpc = ownId === '2' || ownId === '3';
    const sign = stats?.sign || null;
    const signAuthor = sign?.user ? ui.world.getMapUser(sign.user)?.username || '' : '';

    return {
      ownerId: stats?.own?.level ? ownId : null,
      ownerName: ownName,
      isNpc,
      resUser: !stats?.own?.level && ownId ? ownName : '',
      safeTicks: stats?.safeMode ? -1 : null,
      sign,
      signAuthor,
      signIsHard: false,
      novice,
      respawn,
      outOfBorders,
      highway: isHighway(room),
      center: isCenterOrSK(room),
    };
  });

  function elapsedDays(ts: number): string {
    const ms = Math.max(0, ts - Date.now());
    const days = Math.floor(ms / 86400000);
    if (days >= 1) return t('aside.room.days', { n: days });
    const hours = Math.max(1, Math.floor(ms / 3600000));
    return t('aside.room.hours', { n: hours });
  }
</script>

<AsideBlock id="worldRoom" title={heading} defaultOpen={true}>
  <div class="world-room">
    {#if roomInfo}
      <div class="owner-line">
        <span class="label">{t('aside.owner')}:</span>
        {#if roomInfo.ownerId}
          {#if roomInfo.isNpc}
            <span class="owner-npc">{roomInfo.ownerName}</span>
          {:else}
            <span class="owner-link">
              {#if badgeUrl(roomInfo.ownerName)}
                <img class="tiny-badge" src={badgeUrl(roomInfo.ownerName)} alt="" />
              {/if}
              {roomInfo.ownerName}
            </span>
          {/if}
        {:else if roomInfo.resUser}
          <span class="owner-link" title={t('aside.reserved')}>
            {#if badgeUrl(roomInfo.resUser)}
              <img class="tiny-badge" src={badgeUrl(roomInfo.resUser)} alt="" />
            {/if}
            {roomInfo.resUser}
          </span>
        {:else}
          <span>{t('aside.none')}</span>
        {/if}
      </div>

      {#if roomInfo.novice}
        <div class="room-novice">{t('aside.room.noviceArea', { time: elapsedDays(roomInfo.novice) })}</div>
      {/if}
      {#if roomInfo.respawn}
        <div class="room-respawn">{t('aside.room.respawnArea', { time: elapsedDays(roomInfo.respawn) })}</div>
      {/if}
      {#if roomInfo.outOfBorders}
        <div class="room-disabled">{t('aside.notAvailable')}</div>
      {/if}
      {#if roomInfo.safeTicks !== null}
        <div class="room-protected">
          {t('aside.safeMode')}{#if roomInfo.safeTicks > 0} ({fmtNum(roomInfo.safeTicks)}){/if}
        </div>
      {/if}

      {#if roomInfo.sign}
        <SignBox sign={roomInfo.sign} author={roomInfo.signAuthor} isHard={roomInfo.signIsHard} />
      {/if}
    {:else}
      <div class="muted">{t('aside.none')}</div>
    {/if}
  </div>
</AsideBlock>

<style>
  .world-room {
    text-align: center;
    color: #aaa;
  }
  .owner-line {
    line-height: 1.6;
  }
  .owner-link {
    color: #428bca;
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .owner-npc {
    color: #aaa;
  }
  .tiny-badge {
    width: 12px;
    height: 12px;
    border-radius: 100%;
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.4);
    vertical-align: middle;
  }
  .room-novice {
    color: #63ca63;
    font-size: 11px;
    margin-top: 4px;
  }
  .room-respawn {
    color: #76aff9;
    font-size: 11px;
    margin-top: 4px;
  }
  .room-disabled {
    color: #e87b82;
    font-size: 11px;
    margin-top: 4px;
  }
  .room-protected {
    color: #ffd180;
    font-size: 11px;
    margin-top: 4px;
  }
</style>
