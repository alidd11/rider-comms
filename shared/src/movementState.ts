import { haversineMeters } from './distance.ts';

export type MovementState = 'stationary' | 'moving' | 'unknown';

export interface LocationFix {
  lat: number;
  lon: number;
  /** Unix ms timestamp this fix was taken at. */
  timestampMs: number;
  /** Horizontal accuracy radius, in meters, as reported by the OS. */
  accuracyMeters: number;
  /** OS-reported ground speed in meters/second, when available. */
  speedMps?: number;
}

// Only used to determine whether Android Nearby Voice can open or submit
// a report. Missing or ambiguous GPS evidence never establishes a stop.
const MAX_ACCURACY_METERS = 25;
const MAX_REST_SPEED_MPS = 0.3;
const CONFIRM_STOP_MS = 6_000;
const FRESH_FIX_MS = 4_000;

export class MovementStateTracker {
  private state: MovementState = 'unknown';
  private lastFix: LocationFix | null = null;
  private stopAnchor: LocationFix | null = null;

  get currentState(): MovementState {
    return this.state;
  }

  addFix(fix: LocationFix): MovementState {
    if (this.lastFix && fix.timestampMs <= this.lastFix.timestampMs) return this.state;
    if (!isValidFix(fix)) return this.markUnavailable();
    const previous = this.lastFix;
    this.lastFix = fix;
    if (!previous || fix.timestampMs - previous.timestampMs > FRESH_FIX_MS) this.stopAnchor = null;

    if (fix.accuracyMeters > MAX_ACCURACY_METERS || fix.speedMps === undefined) {
      this.stopAnchor = null;
      return (this.state = 'unknown');
    }
    const clearlyDisplaced = [previous, this.stopAnchor].some(reference =>
      reference && reference.accuracyMeters <= MAX_ACCURACY_METERS
      && haversineMeters(reference, fix) > reference.accuracyMeters + fix.accuracyMeters);
    if (fix.speedMps > MAX_REST_SPEED_MPS || clearlyDisplaced) {
      this.stopAnchor = null;
      return (this.state = 'moving');
    }
    this.stopAnchor ??= fix;
    return (this.state = fix.timestampMs - this.stopAnchor.timestampMs >= CONFIRM_STOP_MS ? 'stationary' : 'unknown');
  }

  stateAt(nowMs: number): MovementState {
    if (!this.lastFix || !Number.isFinite(nowMs) || nowMs < this.lastFix.timestampMs
      || nowMs - this.lastFix.timestampMs > FRESH_FIX_MS) {
      this.stopAnchor = null;
      this.state = 'unknown';
    }
    return this.state;
  }

  markUnavailable(): MovementState {
    this.lastFix = null;
    this.stopAnchor = null;
    return (this.state = 'unknown');
  }
}

function isValidFix(fix: LocationFix): boolean {
  return Number.isFinite(fix.lat)
    && fix.lat >= -90
    && fix.lat <= 90
    && Number.isFinite(fix.lon)
    && fix.lon >= -180
    && fix.lon <= 180
    && Number.isFinite(fix.timestampMs)
    && fix.timestampMs > 0
    && Number.isFinite(fix.accuracyMeters)
    && fix.accuracyMeters >= 0
    && (fix.speedMps === undefined || (Number.isFinite(fix.speedMps) && fix.speedMps >= 0));
}
