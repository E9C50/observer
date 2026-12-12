/** Persisted open/collapsed state for collapsible aside blocks. */

const STORAGE_KEY = 'screeps-client.asideBlocks.v1';

function load(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

class AsideBlocksState {
  open = $state<Record<string, boolean>>(load());

  isOpen(id: string, defaultOpen = true): boolean {
    return id in this.open ? Boolean(this.open[id]) : defaultOpen;
  }

  setOpen(id: string, value: boolean) {
    this.open[id] = value;
    this.persist();
  }

  toggle(id: string, defaultOpen = true) {
    this.open[id] = !this.isOpen(id, defaultOpen);
    this.persist();
  }

  private persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify($state.snapshot(this.open)));
    } catch {
      /* ignore */
    }
  }
}

export const asideBlocks = new AsideBlocksState();
