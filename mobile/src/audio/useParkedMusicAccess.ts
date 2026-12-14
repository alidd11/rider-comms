import * as React from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';

type Access = 'checking' | 'permission' | 'unknown' | 'moving' | 'parked';
const FRESH_MS = 5_000;
const CONFIRM_MS = 6_000;

/** An on-demand, foreground-only safety check for advanced music actions. It never
 * requests permission, persists a position or relies on the Ride Safe setting. */
export function useParkedMusicAccess(close: () => void, enabled = true): Access {
  const [access, setAccess] = React.useState<Access>('checking');
  React.useEffect(() => {
    if (!enabled) { setAccess('checking'); return; }
    let running = true;
    let watch: Location.LocationSubscription | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let first = 0;
    let latest = 0;
    const start = Date.now();
    const stop = () => {
      running = false;
      watch?.remove();
      watch = undefined;
      clearTimeout(expiry);
      clearTimeout(sessionTimeout);
    };
    const finish = (result: Access) => { stop(); setAccess(result); };
    // Only the open panel can use this watcher, with a firm session bound.
    const sessionTimeout = setTimeout(() => finish('unknown'), 120_000);
    const armExpiry = (delay: number) => {
      clearTimeout(expiry);
      expiry = setTimeout(() => finish('unknown'), delay);
    };
    setAccess('checking');
    armExpiry(20_000);
    const lifecycle = AppState.addEventListener('change', state => {
      if (state !== 'active') { stop(); setAccess('checking'); close(); }
    });
    void (async () => {
      if (AppState.currentState !== 'active') { finish('unknown'); return; }
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!running) return;
        if (!permission.granted) { finish('permission'); return; }
        const next = await Location.watchPositionAsync({
          accuracy: Location.Accuracy.High, distanceInterval: 0, timeInterval: 1_000,
        }, ({ coords, timestamp }) => {
          const now = Date.now();
          if (!running || timestamp <= latest || !Number.isFinite(timestamp) || timestamp < start || timestamp > now || now - timestamp >= FRESH_MS) return;
          const { accuracy, speed } = coords;
          if (accuracy === null || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 50
            || speed === null || !Number.isFinite(speed) || speed < 0) {
            first = 0;
            latest = timestamp;
            setAccess('checking');
            return;
          }
          if (speed > 0.5) { finish('moving'); return; }
          if (!first || timestamp - latest >= FRESH_MS) first = timestamp;
          latest = timestamp;
          armExpiry(FRESH_MS - (now - timestamp));
          setAccess(timestamp - first >= CONFIRM_MS ? 'parked' : 'checking');
        });
        if (running) watch = next;
        else next.remove();
      } catch {
        if (running) finish('unknown');
      }
    })();
    return () => { stop(); lifecycle.remove(); };
  }, [close, enabled]);
  return enabled ? access : 'checking';
}
