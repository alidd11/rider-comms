import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';

export type BrowseMapFix = { lat: number; lon: number; accuracy: number; timestamp: number };

/** A local-only fix for the foreground map. Never asks for permission or shares a position. */
export function useBrowseMapLocation(enabled: boolean): BrowseMapFix | null {
  const [fix, setFix] = useState<BrowseMapFix | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let generation = 0;
    let watch: Location.LocationSubscription | undefined;
    const stop = () => {
      generation += 1;
      watch?.remove();
      watch = undefined;
    };
    const start = async (notBefore = 0) => {
      stop();
      const run = generation;
      setFix(null);
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (run !== generation) return;
        if (!permission.granted) { setFix(null); return; }
        const next = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 4 }, (sample) => {
          if (run !== generation) return;
          const { latitude: lat, longitude: lon, accuracy } = sample.coords;
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180
            || accuracy === null || !Number.isFinite(accuracy) || accuracy < 0 || !Number.isFinite(sample.timestamp)
            || sample.timestamp < notBefore || Date.now() - sample.timestamp > 15_000) return;
          setFix((previous) => previous && previous.timestamp >= sample.timestamp
            ? previous
            : { lat, lon, accuracy, timestamp: sample.timestamp });
        });
        if (run !== generation) next.remove();
        else watch = next;
      } catch { /* Location can disappear while foreground permissions are changing. */ }
    };
    if (AppState.currentState === 'active') void start();
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'active') void start(Date.now());
      else { stop(); setFix(null); }
    });
    return () => { stop(); state.remove(); };
  }, [enabled]);
  return enabled ? fix : null;
}
