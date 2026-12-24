/**
 * Turn-by-turn on the iPhone lock screen and Dynamic Island, through an iOS
 * Live Activity (the expo-live-activity module's widget). The next turn's
 * arrow, distance and instruction, the arrival time, and route progress.
 *
 * Pure logic plus a small controller, so it runs under node:test; the hook
 * in useNavigationLiveActivity.ts supplies the native module.
 */

export interface NavigationLiveActivityInput {
  /** Only trusted provider metadata; an existing text-only step has no glyph. */
  maneuver?: string;
  instruction: string;
  /** "420 ft", already in the rider's units. */
  distanceLabel: string;
  /** "21:27" */
  arrivalLabel: string;
  /** 0 to 1 of the route done. */
  progress: number;
  /** The navigation GPS health monitor has detected an unusable fix stream. */
  gpsUnavailable?: boolean;
}

export interface NavigationLiveActivityContent {
  title: string;
  subtitle: string;
  /** Route progress; a group ride without navigation has none. */
  progressBar?: { progress: number };
  imageName?: string;
  dynamicIslandImageName?: string;
}

export interface LiveActivityApi {
  startActivity(state: NavigationLiveActivityContent, config?: Record<string, unknown>): string | void;
  updateActivity(id: string, state: NavigationLiveActivityContent): void;
  stopActivity(id: string, state: NavigationLiveActivityContent): void;
}

const LIVE_ACTIVITY_MANEUVER_IMAGES: Readonly<Record<string, string>> = Object.freeze({
  arrive: 'nav_arrive',
  straight: 'nav_straight',
  'turn-left': 'nav_left',
  'turn-sharp-left': 'nav_left',
  'turn-right': 'nav_right',
  'turn-sharp-right': 'nav_right',
  'turn-slight-left': 'nav_slight_left',
  'turn-slight-right': 'nav_slight_right',
  'fork-left': 'nav_slight_left',
  'fork-right': 'nav_slight_right',
  'ramp-left': 'nav_slight_left',
  'ramp-right': 'nav_slight_right',
  'roundabout-left': 'nav_roundabout',
  'roundabout-right': 'nav_roundabout',
  'uturn-left': 'nav_uturn',
  'uturn-right': 'nav_uturn',
});

/** No inference from prose: an unknown maneuver must never look like straight/arrival. */
export function liveActivityImageForManeuver(maneuver?: string): string | undefined {
  return maneuver && Object.hasOwn(LIVE_ACTIVITY_MANEUVER_IMAGES, maneuver) ? LIVE_ACTIVITY_MANEUVER_IMAGES[maneuver] : undefined;
}

export function hasStructuredNavigationManeuver(maneuver?: string): boolean {
  return liveActivityImageForManeuver(maneuver) !== undefined
    || maneuver === 'merge' || maneuver === 'ferry' || maneuver === 'ferry-train';
}

export function navigationLiveActivityContent(input: NavigationLiveActivityInput): NavigationLiveActivityContent {
  if (input.gpsUnavailable) {
    // Never re-publish a cached maneuver or ETA as current with lost GPS.
    return { title: 'GPS unavailable', subtitle: 'Open Rider Comms to check navigation' };
  }

  const image = liveActivityImageForManeuver(input.maneuver);
  const progress = Number.isFinite(input.progress) ? Math.max(0, Math.min(1, input.progress)) : 0;
  return {
    title: `${input.distanceLabel} · ${input.instruction}`.trim(),
    subtitle: input.arrivalLabel ? `Arrive ${input.arrivalLabel}` : '',
    // Whole percent steps, so riding along doesn't push an update every fix.
    progressBar: { progress: Math.round(progress * 100) / 100 },
    ...(image ? { imageName: image, dynamicIslandImageName: image } : {}),
  };
}

export interface RideLiveActivityInput {
  riderCount: number;
  /** Where the host has asked the group to meet, if anywhere. */
  regroupLabel?: string | null;
}

/**
 * A group ride on the lock screen while not navigating: how many are riding
 * and the regroup point when there is one. Invite codes stay in the app.
 */
export function rideLiveActivityContent(input: RideLiveActivityInput): NavigationLiveActivityContent {
  const riders = Math.max(1, Math.round(input.riderCount));
  const regroup = input.regroupLabel?.trim();
  return {
    title: `Group ride · ${riders} ${riders === 1 ? 'rider' : 'riders'}`,
    subtitle: regroup ? `Regroup at ${regroup}` : 'Riding together',
    imageName: 'ride_group',
    dynamicIslandImageName: 'ride_group',
  };
}

/** The instruction part of a "420 ft · Turn left onto …" title. */
function instructionOf(title: string): string {
  const separator = title.indexOf(' · ');
  return separator >= 0 ? title.slice(separator + 3) : title;
}

export const NAVIGATION_LIVE_ACTIVITY_CONFIG = {
  backgroundColor: '#0E1418',
  titleColor: '#FFFFFF',
  subtitleColor: '#B5C2C9',
  progressViewTint: '#2FA8D3',
  progressViewLabelColor: '#FFFFFF',
  imagePosition: 'left',
  imageAlign: 'center',
  imageSize: { width: 44, height: 44 },
  contentFit: 'contain',
} as const;

/** Distance ticks down on every GPS fix; the lock screen needn't. A new
 * turn (different arrow) still updates immediately. */
export const LIVE_ACTIVITY_MIN_UPDATE_MS = 5000;
/** After iOS refuses to start one, wait this long before trying again. */
export const LIVE_ACTIVITY_START_RETRY_MS = 60_000;

type TimerHandle = ReturnType<typeof setTimeout>;

/**
 * Starts the activity on the first update, skips identical updates, limits
 * how often the distance refreshes, and ends it when navigation stops.
 * Every native call is guarded: a Live Activity is a nice-to-have and must
 * never break navigation.
 */
export class NavigationLiveActivity {
  private readonly api: LiveActivityApi | null;
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, ms: number) => TimerHandle;
  private readonly clearTimer: (handle: TimerHandle) => void;
  private id: string | null = null;
  private last: string | null = null;
  private lastContent: NavigationLiveActivityContent | null = null;
  private lastSentAt = 0;
  private pending: NavigationLiveActivityContent | null = null;
  private pendingTimer: TimerHandle | null = null;
  private startRefusedAt: number | null = null;

  constructor(
    api: LiveActivityApi | null,
    clock: {
      now?: () => number;
      setTimer?: (callback: () => void, ms: number) => TimerHandle;
      clearTimer?: (handle: TimerHandle) => void;
    } = {},
  ) {
    this.api = api;
    this.now = clock.now ?? Date.now;
    this.setTimer = clock.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = clock.clearTimer ?? ((handle) => clearTimeout(handle));
  }

  get active(): boolean {
    return this.id !== null;
  }

  /**
   * `urgent` (the turn is close) skips the throttle so the distance counts
   * down live when it matters most.
   */
  update(content: NavigationLiveActivityContent, { urgent = false }: { urgent?: boolean } = {}): void {
    if (!this.api) return;
    const key = JSON.stringify(content);
    if (key === this.last) {
      this.cancelPending();
      return;
    }
    // iOS refused to start one (Live Activities off): don't retry every fix.
    if (this.id === null && this.startRefusedAt !== null && this.now() - this.startRefusedAt < LIVE_ACTIVITY_START_RETRY_MS) return;
    // Same maneuver *and* same instruction: two consecutive left turns share
    // an arrow but are different steps, and the new one must show at once.
    const sameTurn = this.id !== null && this.lastContent !== null
      && this.lastContent.imageName === content.imageName
      && instructionOf(this.lastContent.title) === instructionOf(content.title);
    const wait = LIVE_ACTIVITY_MIN_UPDATE_MS - (this.now() - this.lastSentAt);
    if (sameTurn && !urgent && wait > 0) {
      // Keep only the newest content and send it once the interval passes.
      this.pending = content;
      this.pendingTimer ??= this.setTimer(() => {
        this.pendingTimer = null;
        const next = this.pending;
        this.pending = null;
        if (next) this.update(next);
      }, wait);
      return;
    }
    this.cancelPending();
    this.send(content, key);
  }

  private cancelPending(): void {
    if (this.pendingTimer !== null) this.clearTimer(this.pendingTimer);
    this.pendingTimer = null;
    this.pending = null;
  }

  private send(content: NavigationLiveActivityContent, key: string): void {
    if (!this.api) return;
    // Counted as an attempt even if it throws (Live Activities turned off,
    // dismissed), so a failing native call is throttled too.
    this.lastSentAt = this.now();
    try {
      if (this.id) {
        this.api.updateActivity(this.id, content);
      } else {
        const id = this.api.startActivity(content, NAVIGATION_LIVE_ACTIVITY_CONFIG);
        if (typeof id !== 'string' || !id) {
          this.startRefusedAt = this.now();
          return;
        }
        this.id = id;
        this.startRefusedAt = null;
      }
      this.last = key;
      this.lastContent = content;
    } catch {
      // Live Activities turned off in Settings, Expo Go, or an older iOS.
      if (!this.id) this.startRefusedAt = this.now();
    }
  }

  stop(finalTitle?: string): void {
    // The closing card shows the newest state, including one still waiting.
    const latest = this.pending ?? this.lastContent;
    this.cancelPending();
    this.startRefusedAt = null;
    if (!this.api || !this.id) return;
    const id = this.id;
    this.id = null;
    this.last = null;
    const final = latest
      ? { ...latest, ...(finalTitle ? { title: finalTitle, subtitle: '' } : {}) }
      : { title: finalTitle ?? 'Navigation ended', subtitle: '', progressBar: { progress: 1 }, imageName: 'nav_arrive', dynamicIslandImageName: 'nav_arrive' };
    this.lastContent = null;
    try {
      this.api.stopActivity(id, final);
    } catch {
      // Already dismissed by the rider.
    }
  }
}
