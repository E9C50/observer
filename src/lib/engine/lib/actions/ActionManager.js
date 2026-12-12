import ActionHandle from './ActionHandle';

// [multi-room fork] Actions are additionally indexed by their container so that
// cancelling actions of a destroyed object is O(actions of that object) instead
// of O(all actions in all rooms).
export default class ActionManager {
    constructor() {
        this.actions = new Map(); // id -> { actionHandle, container }
        this.byContainer = new Map(); // container -> Set<actionHandle>
        this._actionsToDelete = [];

        this._last = 0;
    }

    update(delta) {
        this._removeActions();
        let deltaMs;
        // calculate deltaMs
        if (!delta && delta !== 0) {
            deltaMs = this._getDeltaMs();
        } else {
            deltaMs = delta * 1000;
        }
        this.actions.forEach(({ actionHandle }) => {
            actionHandle.update(deltaMs);
            // if action is end, remove it.
            if (actionHandle.isEnded()) {
                this._markDelete(actionHandle);
            }
        });
        this._removeActions();
    }

    // run action
    runAction(container, action) {
        // add into actions to be done.
        const actionHandle = new ActionHandle(container, action);
        this.actions.set(actionHandle._id, { actionHandle, container });
        let set = this.byContainer.get(container);
        if (!set) {
            set = new Set();
            this.byContainer.set(container, set);
        }
        set.add(actionHandle);
        return actionHandle;
    }

    // cancel action
    cancelAction(actionHandle) {
        this._markDelete(actionHandle);
    }

    _markDelete(actionHandle) {
        if (!actionHandle._deleting) {
            actionHandle._deleting = true;
            this._actionsToDelete.push(actionHandle);
        }
    }

    // finish action
    finishAction(actionHandle) {
        if (this.actions.has(actionHandle._id) && !actionHandle._deleting) {
            actionHandle.action.finish(actionHandle.container);
            this._markDelete(actionHandle);
        }
    }

    // cancel action for container
    cancelActionForContainer(container) {
        const set = this.byContainer.get(container);
        if (set) {
            set.forEach(actionHandle => this._markDelete(actionHandle));
        }
    }

    get count() {
        return this.actions.size;
    }

    _remove(actionHandle) {
        this.actions.delete(actionHandle._id);
        const set = this.byContainer.get(actionHandle.container);
        if (set) {
            set.delete(actionHandle);
            if (!set.size) {
                this.byContainer.delete(actionHandle.container);
            }
        }
    }

    _removeActions() {
        if (this._actionsToDelete.length) {
            for (let i = 0; i < this._actionsToDelete.length; i += 1) {
                this._remove(this._actionsToDelete[i]);
            }
            this._actionsToDelete.length = 0;
        }
    }

    _getDeltaMs() {
        if (this._last === 0) this._last = Date.now();
        const now = Date.now();
        const deltaMS = now - this._last;
        this._last = now;
        // Avoid huge jumps after the window was hidden / throttled.
        return Math.min(deltaMS, 250);
    }
}
