/** UI-level reactive state shared by game components. */
import type { WorldView, HoverInfo } from '../world/WorldView';
import type { RoomObject } from '../game/RoomState';
import type { CustomBadgeShape } from '../game/badgeSvg';

export type ToolMode = 'view' | 'construct' | 'flag' | 'moveFlag' | 'spawn';
export type Page = 'world' | 'overview' | 'inventory' | 'power' | 'market' | 'leaderboard' | 'messages' | 'settings' | 'profile';
export type MobileDrawer = null | 'inspector' | 'console';

function computeViewport() {
  if (typeof window === 'undefined') {
    return { vw: 1440, vh: 900, vvh: 900, isMobile: false, isLandscape: true, isTouch: false };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const vvh = window.visualViewport ? Math.round(window.visualViewport.height) : vh;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isPhoneUa = /iPhone|iPod|Android.*Mobile|Mobile Safari/i.test(ua);
  const isCoarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  let forced = false;
  let forcedOff = false;
  try {
    const params = new URLSearchParams(window.location.search);
    forced = params.get('mobile') === '1' || localStorage.getItem('screeps-client.forceMobile') === '1';
    forcedOff = params.get('mobile') === '0';
  } catch {
    /* ignore */
  }
  const minDim = Math.min(vw, vh);
  const maxDim = Math.max(vw, vh);
  const isPhoneSize = vw <= 768 || (minDim <= 540 && maxDim <= 980);
  const isMobile = !forcedOff && (forced || isPhoneUa || isPhoneSize);
  return {
    vw,
    vh,
    vvh,
    isMobile,
    isLandscape: vw > vh,
    isTouch: isCoarse || 'ontouchstart' in window || forced,
  };
}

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

  /** Responsive mobile viewport & overlay/drawer state (Android & iOS phones) */
  viewportW = $state(1440);
  viewportH = $state(900);
  visualViewportHeight = $state(900);
  isMobile = $state(false);
  isLandscape = $state(true);
  isTouch = $state(false);
  mobileDrawer = $state<MobileDrawer>(null);
  mobileInspectorExpanded = $state(false);
  mobileConsoleExpanded = $state(false);
  mobileAccountOpen = $state(false);
  mobileSearchOpen = $state(false);
  mobileLayoutOpen = $state(false);
  mobileReplayOpen = $state(false);
  mobileUnreadErrors = $state(0);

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

  constructor() {
    this.syncViewport();
    if (typeof window !== 'undefined') {
      const onResize = () => this.syncViewport();
      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('orientationchange', onResize, { passive: true });
      window.visualViewport?.addEventListener('resize', onResize, { passive: true });
    }
  }

  syncViewport() {
    const vp = computeViewport();
    this.viewportW = vp.vw;
    this.viewportH = vp.vh;
    this.visualViewportHeight = vp.vvh;
    this.isMobile = vp.isMobile;
    this.isLandscape = vp.isLandscape;
    this.isTouch = vp.isTouch;
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('is-mobile', vp.isMobile);
      document.documentElement.classList.toggle('is-mobile-landscape', vp.isMobile && vp.isLandscape);
      document.documentElement.classList.toggle('is-touch', vp.isTouch);
    }
  }

  openMobileDrawer(kind: Exclude<MobileDrawer, null>) {
    this.mobileDrawer = kind;
    this.mobileAccountOpen = false;
    this.mobileSearchOpen = false;
    if (kind === 'console') {
      this.mobileUnreadErrors = 0;
    }
  }

  closeMobileDrawers() {
    this.mobileDrawer = null;
    this.mobileInspectorExpanded = false;
    this.mobileConsoleExpanded = false;
  }

  closeMobileOverlays() {
    this.mobileAccountOpen = false;
    this.mobileSearchOpen = false;
  }

  openProfile(username?: string | null) {
    this.profileUsername = username ? username.trim() : null;
    this.closeMobileDrawers();
    this.closeMobileOverlays();
    this.page = 'profile';
  }

  openMessagesWith(target: { id?: string; username?: string }) {
    this.messageTarget = target;
    this.closeMobileDrawers();
    this.closeMobileOverlays();
    this.page = 'messages';
  }

  openSettingsSection(sectionId: string) {
    this.settingsFocusSection = sectionId;
    this.closeMobileDrawers();
    this.closeMobileOverlays();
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
