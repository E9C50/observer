/** UI-level reactive state shared by game components. */
import type { WorldView, HoverInfo } from '../world/WorldView';
import type { RoomObject } from '../game/RoomState';
import type { CustomBadgeShape } from '../game/badgeSvg';

export type ToolMode = 'view' | 'construct' | 'flag' | 'moveFlag' | 'spawn';
export type Page = 'world' | 'overview' | 'inventory' | 'power' | 'market' | 'leaderboard' | 'messages' | 'settings' | 'profile';

class UiState {
  page = $state<Page>('world');
  menuOpen = $state(false);
  displayOptionsOpen = $state(false);
  welcomeOpen = $state(false);
  badgeEditorOpen = $state(false);
  /** Optional custom badge skin pre-selected when opening BadgeModal from Inventory */
  pendingBadgeShape = $state<CustomBadgeShape | null>(null);
  asideOpen = $state(true);
  bottomOpen = $state(true);
  bottomHeight = $state(260);
  bottomTab = $state<'console' | 'memory' | 'script'>('console');
  /** true while user is actively dragging the Console/Memory/Script splitter */
  panelResizing = $state(false);
  mode = $state<ToolMode>('view');
  constructType = $state<string>('road');
  flagName = $state('');
  flagColor = $state(1);
  flagSecondary = $state(1);
  movingFlag = $state<{ room: string; name: string; color: number; secondaryColor: number } | null>(null);

  hover = $state<HoverInfo | null>(null);
  /** clicked tile */
  selectedRoom = $state<string | null>(null);
  selectedX = $state(-1);
  selectedY = $state(-1);
  selectedId = $state<string | null>(null);
  /** all object IDs selected on the clicked tile (tracked by ID so moving creeps stay visible) */
  selectedIds = $state<string[]>([]);
  /** increments on every explicit user selection to reset default-open card state */
  selectionSeq = $state(0);
  /** objects at the selected tile (snapshot refreshed on room updates) */
  tileObjects = $state<RoomObject[]>([]);
  /** bumps whenever a detailed room receives an update (used to refresh panels) */
  roomTick = $state(0);
  detailRooms = $state<{ name: string; status: string }[]>([]);
  cameraRoom = $state('');
  roomPx = $state(0);
  fps = $state(0);
  maxMs = $state(0);
  metrics = $state<{ rooms: number; objects: number; actions: number }>({ rooms: 0, objects: 0, actions: 0 });
  toast = $state<{ text: string; kind: 'info' | 'error' } | null>(null);
  /** target username for the Profile page (null = currently signed-in user) */
  profileUsername = $state<string | null>(null);
  /** optional target respondent userId/username to open directly in Messages */
  messageTarget = $state<{ id?: string; username?: string } | null>(null);
  /** optional section anchor to scroll into view when opening Settings */
  settingsFocusSection = $state<string | null>(null);
  /** set when a memory path should be watched (from inspector) */
  memoryWatchRequest = $state<string | null>(null);

  world: WorldView | null = null;
  private toastTimer: any = null;

  openProfile(username?: string | null) {
    this.profileUsername = username ? username.trim() : null;
    this.page = 'profile';
  }

  openMessagesWith(target: { id?: string; username?: string }) {
    this.messageTarget = target;
    this.page = 'messages';
  }

  openSettingsSection(sectionId: string) {
    this.settingsFocusSection = sectionId;
    this.page = 'settings';
  }

  openBadgeEditor(shape?: CustomBadgeShape | null) {
    this.pendingBadgeShape = shape ? { ...shape } : null;
    this.badgeEditorOpen = true;
  }

  showToast(text: string, kind: 'info' | 'error' = 'info') {
    this.toast = { text, kind };
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toast = null), 3500);
  }
}

export const ui = new UiState();
