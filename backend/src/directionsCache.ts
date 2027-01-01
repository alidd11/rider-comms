import type { DrivingRoute, RouteAvoidance, RouteCoordinate } from './directionsProvider.ts';

// Routes may carry live traffic, so successful responses have a short
// bounded lifetime. Rounding endpoints to 4 decimal places (~11m) preserves
// the existing preview/start deduplication; explicitly selected stops remain
// exact and ordered so distinct itineraries never share a response.
const DEFAULT_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_ENTRIES = 500;
const COORDINATE_PRECISION = 4;

function roundCoordinate(value: number): number {
  const factor = 10 ** COORDINATE_PRECISION;
  return Math.round(value * factor) / factor;
}

function cacheKey(origin: RouteCoordinate, destination: RouteCoordinate, avoid: RouteAvoidance = {}): string {
  // Both provider adapters normalize the legacy single stop and ordered
  // waypoints to the same ordered sequence. Encode the whole request as
  // a tuple to prevent delimiter/sequence collisions and keep safety options
  // in the key. Stops use exact coordinates, not proximity rounding.
  const stops = avoid.waypoints ?? (avoid.via ? [avoid.via] : []);
  return JSON.stringify([
    [roundCoordinate(origin.lat), roundCoordinate(origin.lon)],
    [roundCoordinate(destination.lat), roundCoordinate(destination.lon)],
    avoid.highways === true, avoid.tolls === true, avoid.ferries === true,
    stops.map(point => [point.lat, point.lon]),
  ]);
}

interface CacheEntry {
  route: DrivingRoute;
  expiresAt: number;
}

/**
 * In-memory, per-instance cache in front of the Directions provider. This
 * exists purely to deduplicate near-identical requests within a short
 * window and reduce billed upstream calls -- not to serve stale data
 * indefinitely, so the TTL remains bounded.
 */
export class DirectionsCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;

  private sweep(now: number): void {
    for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(key);
  }

  private scheduleExpiry(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = undefined;
    if (!this.entries.size) return;
    const next = Math.min(...Array.from(this.entries.values(), (entry) => entry.expiresAt));
    this.expiryTimer = setTimeout(() => {
      this.sweep(Date.now());
      this.scheduleExpiry();
    }, Math.max(1, next - Date.now()));
    this.expiryTimer.unref();
  }

  constructor(ttlMs = DEFAULT_TTL_MS, maxEntries = DEFAULT_MAX_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(origin: RouteCoordinate, destination: RouteCoordinate, now = Date.now(), avoid: RouteAvoidance = {}): DrivingRoute | null {
    this.sweep(now);
    const key = cacheKey(origin, destination, avoid);
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      return null;
    }
    // Re-insert so this key counts as most-recently-used for eviction below.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.route;
  }

  set(origin: RouteCoordinate, destination: RouteCoordinate, route: DrivingRoute, now = Date.now(), avoid: RouteAvoidance = {}): void {
    this.sweep(now);
    const key = cacheKey(origin, destination, avoid);
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) this.entries.delete(oldestKey);
    }
    this.entries.set(key, { route, expiresAt: now + this.ttlMs });
    this.scheduleExpiry();
  }
}

export type DirectionsProvider = (
  origin: RouteCoordinate,
  destination: RouteCoordinate,
  avoid?: RouteAvoidance,
) => Promise<DrivingRoute>;

export function wrapDirectionsProviderWithCache(
  provider: DirectionsProvider,
  cache: Pick<DirectionsCache, 'get' | 'set'>,
): DirectionsProvider {
  // Identical requests that arrive while one is still in flight (the ETA
  // preview immediately followed by "Start route") share that one billed
  // upstream call instead of each missing the cache.
  const inFlight = new Map<string, Promise<DrivingRoute>>();
  return async (origin, destination, avoid = {}) => {
    const cached = cache.get(origin, destination, Date.now(), avoid);
    if (cached) return cached;
    const key = cacheKey(origin, destination, avoid);
    const pending = inFlight.get(key);
    if (pending) return pending;
    const request = provider(origin, destination, avoid)
      .then((route) => {
        cache.set(origin, destination, route, Date.now(), avoid);
        return route;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, request);
    return request;
  };
}
