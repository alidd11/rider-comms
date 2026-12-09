import * as React from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import type { BrowseMapFix } from './useBrowseMapLocation';

const QUICK_FIX_MS = 3_000;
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
) {
  const [pending, setPending] = React.useState(false);
  const generation = React.useRef(0);
  const inFlight = React.useRef(false);
  const wasBackgrounded = React.useRef(AppState.currentState === 'background');
  const foregroundSince = React.useRef(Date.now());
  const latest = React.useRef({ enabled, foregroundFix, onCentre, onFailure });
  latest.current = { enabled, foregroundFix, onCentre, onFailure };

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
        inFlight.current = false;
        setPending(false);
      } else if (state === 'active' && wasBackgrounded.current) {
        wasBackgrounded.current = false;
        foregroundSince.current = Date.now();
      }
    });
    return () => {
      generation.current += 1;
      inFlight.current = false;
      subscription.remove();
    };
  }, [enabled]);

  const recentre = React.useCallback(async () => {
    if (!latest.current.enabled || wasBackgrounded.current || inFlight.current) return;
    const now = Date.now();
    const cached = latest.current.foregroundFix;
    if (freshBrowseRecentreFix(cached, foregroundSince.current, now)) {
      latest.current.onCentre(cached);
      return;
    }

    const run = generation.current;
    const isCurrent = () => run === generation.current && latest.current.enabled;
    inFlight.current = true;
    setPending(true);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      // Prompt only for the user's explicit tap, never on foreground refresh.
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!isCurrent()) return;
      if (!permission.granted) {
        latest.current.onFailure('permission');
        return;
      }
      const requestedAt = Date.now();
      const sample = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), RECENTRE_TIMEOUT_MS); }),
      ]);
      if (!isCurrent()) return;
      const newlyWatched = latest.current.foregroundFix;
      const requestedFix = sample && {
        lat: sample.coords.latitude, lon: sample.coords.longitude,
        accuracy: sample.coords.accuracy ?? Number.NaN, timestamp: sample.timestamp,
      };
      const receivedAt = Date.now();
      const hasRequestedFix = freshBrowseRecentreFix(requestedFix, requestedAt, receivedAt);
      if (freshBrowseRecentreFix(newlyWatched, foregroundSince.current, receivedAt)
          && (!hasRequestedFix || newlyWatched.timestamp >= requestedFix.timestamp)) {
        latest.current.onCentre(newlyWatched);
      } else if (hasRequestedFix) {
        latest.current.onCentre(requestedFix);
      } else {
        latest.current.onFailure('location');
      }
    } catch {
      if (isCurrent()) latest.current.onFailure('location');
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      if (isCurrent()) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }, []);

  return { pending, recentre };
}
