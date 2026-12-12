/**
 * Created by vedi on 18/03/2017.
 */

import _all from './objects/_all.metadata';
import constructedWall from './objects/constructedWall.metadata';
import constructionSite from './objects/constructionSite.metadata';
import container from './objects/container.metadata';
import controller from './objects/controller.metadata';
import creep from './objects/creep.metadata';
import deposit from './objects/deposit.metadata';
import energy from './objects/energy.metadata';
import extension from './objects/extension.metadata';
import extractor from './objects/extractor.metadata';
import factory from './objects/factory.metadata';
import flag from './objects/flag.metadata';
import keeperLair from './objects/keeperLair.metadata';
import lab from './objects/lab.metadata';
import link from './objects/link.metadata';
import mineral from './objects/mineral.metadata';
import nuke from './objects/nuke.metadata';
import nuker from './objects/nuker.metadata';
import observer from './objects/observer.metadata';
import portal from './objects/portal.metadata';
import powerBank from './objects/powerBank.metadata';
import powerCreep from './objects/powerCreep.metadata';
import powerSpawn from './objects/powerSpawn.metadata';
import rampart from './objects/rampart.metadata';
import road from './objects/road.metadata';
import source from './objects/source.metadata';
import spawn from './objects/spawn.metadata';
import storage from './objects/storage.metadata';
// import tbd from './objects/tbd.metadata';
import terminal from './objects/terminal.metadata';
import tombstone from './objects/tombstone.metadata';
import tower from './objects/tower.metadata';
import invaderCore from './objects/invaderCore.metadata';
import ruin from './objects/ruin.metadata';
import terminalNode from './objects/terminalNode.metadata';

// [multi-room fork] Layer hooks (room exits, ambient lighting, lighting filter)
// are implemented by MultiRoomRenderer / World because layers are shared by all
// rooms rendered on the world map.
export default {
    preprocessors: [
        'setBadgeUrls',
        'terrain',
    ],
    layers: [
        { id: 'terrain' },
        { id: 'wallGraffiti' },
        { id: 'objects', isDefault: true },
        { id: 'lighting', isLighting: true },
        { id: 'effects' },
    ],
    objects: {
        _all,
        constructedWall,
        constructionSite,
        container,
        controller,
        creep,
        deposit,
        energy,
        extension,
        extractor,
        factory,
        flag,
        keeperLair,
        lab,
        link,
        mineral,
        nuke,
        nuker,
        observer,
        portal,
        powerBank,
        powerCreep,
        powerSpawn,
        road,
        source,
        spawn,
        storage,
        terminal,
        tombstone,
        tower,
        rampart,
        invaderCore,
        ruin,
        terminalNode
    },
};
