import * as React from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import type { BrowseMapFix } from './useBrowseMapLocation';

const QUICK_FIX_MS = 5_000;
const RECENTRE_RETRY_MS = 1_000;
const RECENTRE_TIMEOUT_MS = 10_000;

export function freshBrowseRecentreFix(fix: BrowseMapFix | null, since: number, now: number): fix is BrowseMapFix {
  return fix !== null && Number.isFinite(fix.timestamp) && fix.timestamp >= Math.max(since, now - QUICK_FIX_MS)
    && fix.timestamp <= now && Number.isFinite(fix.lat) && Math.abs(fix.lat) <= 90
    && Number.isFinite(fix.lon) && Math.abs(fix.lon) <= 180 && Number.isFinite(fix.accuracy) && fix.accuracy >= 0;
}

type Failure = 'permission' | 'location';

/** An explicit iPhone browse-map camera action, independent of guidance and sharing. */
export function useBrowseMapRecentre(
  enabled: boolean, foregroundFix: BrowseMapFix | null, onCentre: (fix: BrowseMapFix) => void, onFailure: (reason: Failure) => void,
  maxAccuracy = Number.POSITIVE_INFINITY,
) {
  const [pending, setPending] = React.useState(false);
  const generation = React.useRef(0);
  const inFlight = React.useRef(false);
  const wasBackgrounded = React.useRef(AppState.currentState === 'background');
  const foregroundSince = React.useRef(Date.now());
  const deliverWatched = React.useRef<((fix: BrowseMapFix | null) => void) | null>(null);
  const latest = React.useRef({ enabled, foregroundFix, onCentre, onFailure });
  latest.current = { enabled, foregroundFix, onCentre, onFailure };

  React.useEffect(() => {
    deliverWatched.current?.(foregroundFix);
  }, [foregroundFix]);

  React.useEffect(() => {
    if (!enabled) {
      setPending(false);
      return;
    }
    wasBackgrounded.current = AppState.currentState === 'background';
    foregroundSince.current = Date.now();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        wasBackgrounded.current = true;
        generation.current += 1;
        deliverWatched.current?.(null);
        deliverWatched.current = null;
        inFlight.current = false;
        setPending(false);
      } else if (state === 'active' && wasBackgrounded.current) {
        wasBackgrounded.current = false;
        foregroundSince.current = Date.now();
      }
    });
    return () => {
      generation.current += 1;
      deliverWatched.current?.(null);
      deliverWatched.current = null;
      inFlight.current = false;
      subscription.remove();
    };
  }, [enabled]);

  const recentre = React.useCallback(async () => {
    if (!latest.current.enabled || wasBackgrounded.current || inFlight.current) return;
    const usable = (fix: BrowseMapFix | null): fix is BrowseMapFix =>
      freshBrowseRecentreFix(fix, foregroundSince.current, Date.now()) && fix.accuracy <= maxAccuracy;
    const cached = latest.current.foregroundFix;
    if (maxAccuracy === Number.POSITIVE_INFINITY && usable(cached)) {
      latest.current.onCentre(cached);
      return;
    }

    const run = generation.current;
    const isCurrent = () => run === generation.current && latest.current.enabled;
    inFlight.current = true;
    setPending(true);
    let retryTimeout: ReturnType<typeof setTimeout> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      // Prompt only for the user's explicit tap, never on foreground refresh.
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!isCurrent()) return;
      if (!permission.granted) {
        latest.current.onFailure('permission');
        return;
      }
      const watchedAfterPermission = latest.current.foregroundFix;
      if (usable(watchedAfterPermission)) {
        latest.current.onCentre(watchedAfterPermission);
        return;
      }
      // A native one-shot can return a recent cached reading or report location
      // unknown while the foreground watch is still acquiring a fix. Only a
      // usable fix wins; neither a stale reading nor a rejection ends the wait.
      const fix = await new Promise<BrowseMapFix | null>(resolve => {
        let settled = false;
        const finish = (candidate: BrowseMapFix | null) => {
          settled = true;
          resolve(candidate);
        };
        const accept = (candidate: BrowseMapFix | null) => {
          if (!isCurrent() || !usable(candidate)) return false;
          finish(candidate);
          return true;
        };
        deliverWatched.current = candidate => {
          if (candidate === null && !isCurrent()) finish(null);
          else accept(candidate);
        };
        timeout = setTimeout(() => finish(null), RECENTRE_TIMEOUT_MS);
        const lookup = async (mayRetry: boolean) => {
          if (!isCurrent() || settled) return;
          try {
            const sample = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
            if (settled || accept({ lat: sample.coords.latitude, lon: sample.coords.longitude,
              accuracy: sample.coords.accuracy ?? Number.NaN, timestamp: sample.timestamp })) return;
          } catch { /* The native provider can temporarily report an unknown location. */ }
          // Retry only after an unusable completed lookup; never overlap one-shots
          // or keep retrying after a fresh watch fix, timeout, or backgrounding.
          if (mayRetry && !settled && isCurrent()) retryTimeout = setTimeout(() => { void lookup(false); }, RECENTRE_RETRY_MS);
        };
        void lookup(true);
      });
      if (!isCurrent()) return;
      if (fix) latest.current.onCentre(fix);
      else latest.current.onFailure('location');
    } catch {
      if (isCurrent()) latest.current.onFailure('location');
    } finally {
      if (retryTimeout !== undefined) clearTimeout(retryTimeout);
      if (timeout !== undefined) clearTimeout(timeout);
      if (isCurrent()) {
        deliverWatched.current = null;
        inFlight.current = false;
        setPending(false);
      }
    }
  }, [maxAccuracy]);

  return { pending, recentre };
}
