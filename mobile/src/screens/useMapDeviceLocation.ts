import * as React from 'react';
import { AppState, Platform } from 'react-native';

type Coordinates = { lat: number; lon: number };
export type MapDeviceFix = Coordinates & { accuracyMeters: number; recordedAt: number };

/** Route planning must not reuse an old map dot as the trip's start. */
export async function resolveFreshRouteOrigin(
  current: MapDeviceFix | null,
  refresh: () => Promise<MapDeviceFix | null>,
): Promise<MapDeviceFix | null> {
  const isFresh = (fix: MapDeviceFix | null): fix is MapDeviceFix => {
    if (!fix) return false;
    const age = Date.now() - fix.recordedAt;
    return age >= 0 && age <= 15_000;
  };
  if (isFresh(current)) return current;
  const next = await refresh();
  return isFresh(next) ? next : null;
}


export function useMapDeviceLocation() {
  const [location, setLocation] = React.useState<{ coordinates: Coordinates; accuracy: number } | null>(null);
  const currentLocation = location?.coordinates ?? null;
  // Keep the search provider bias stable during passive puck updates.
  const [searchLocation, setSearchLocation] = React.useState<Coordinates | null>(null);
  const currentLocationRef = React.useRef<Coordinates | null>(null);
  const currentLocationAccuracyRef = React.useRef<number | null>(null);
  const latest = React.useRef<MapDeviceFix | null>(null);
  const requestGeneration = React.useRef(0);
  const active = React.useRef(true);
  const backgrounded = React.useRef(AppState.currentState === 'background');
  const resumedAt = React.useRef(0);

  React.useEffect(() => {
    if (Platform.OS !== 'ios') return;
    active.current = true;
    backgrounded.current = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (state) => {
      // The system permission dialog can make the app inactive without
      // backgrounding. It must not cancel the request that opened it.
      if (state === 'background') {
        backgrounded.current = true;
        requestGeneration.current += 1;
      } else if (state === 'active' && backgrounded.current) {
        resumedAt.current = Date.now();
        backgrounded.current = false;
      }
    });
    return () => {
      active.current = false;
      requestGeneration.current += 1;
      subscription.remove();
    };
  }, []);

  const beginRequest = React.useCallback(() => requestGeneration.current, []);
  const isRequestCurrent = React.useCallback((generation: number) => Platform.OS !== 'ios'
    || (active.current && !backgrounded.current && generation === requestGeneration.current), []);

  const latestFix = React.useCallback(() => latest.current, []);

  const updateSearchLocation = React.useCallback((fix: Coordinates) => {
    setSearchLocation(previous => previous?.lat === fix.lat && previous.lon === fix.lon
      ? previous
      : { lat: fix.lat, lon: fix.lon });
  }, []);

  const publishFix = React.useCallback((fix: MapDeviceFix, passiveBrowse = false): MapDeviceFix | null => {
    if (Platform.OS === 'ios') {
      if (!active.current || !Number.isFinite(fix.recordedAt) || !Number.isFinite(fix.lat)
        || !Number.isFinite(fix.lon) || Math.abs(fix.lat) > 90 || Math.abs(fix.lon) > 180) return null;
      // Cap a future native clock reading so it cannot pin this session's
      // order indefinitely. Keep the better reading at an equal timestamp.
      const recordedAt = Math.min(Date.now(), fix.recordedAt);
      const accuracyMeters = Number.isFinite(fix.accuracyMeters) && fix.accuracyMeters >= 0
        ? fix.accuracyMeters
        : Number.POSITIVE_INFINITY;
      if (latest.current && (recordedAt < latest.current.recordedAt
        || (recordedAt === latest.current.recordedAt && accuracyMeters >= latest.current.accuracyMeters))) {
        if (!passiveBrowse) updateSearchLocation(latest.current);
        return latest.current;
      }
      fix = { ...fix, recordedAt, accuracyMeters };
      latest.current = fix;
    }
    currentLocationAccuracyRef.current = fix.accuracyMeters;
    const coordinates = { lat: fix.lat, lon: fix.lon };
    if (Platform.OS === 'ios') currentLocationRef.current = coordinates;
    setLocation({ coordinates, accuracy: fix.accuracyMeters });
    if (passiveBrowse) setSearchLocation(previous => previous ?? coordinates);
    else updateSearchLocation(fix);
    return fix;
  }, [updateSearchLocation]);
  React.useEffect(() => {
    if (Platform.OS !== 'ios') currentLocationRef.current = currentLocation;
  }, [currentLocation]);

  const publishRequestedFix = React.useCallback((fix: MapDeviceFix, generation: number) => {
    if (!isRequestCurrent(generation)) return null;
    if (Platform.OS === 'ios' && fix.recordedAt < resumedAt.current) {
      const current = latest.current;
      if (!current || current.recordedAt < resumedAt.current) return null;
      updateSearchLocation(current);
      return current;
    }
    return publishFix(fix);
  }, [isRequestCurrent, publishFix, updateSearchLocation]);

  const currentLocationAccuracy = Platform.OS === 'ios' ? location?.accuracy ?? null : currentLocationAccuracyRef.current;
  return { currentLocation, currentLocationRef, currentLocationAccuracy, currentLocationAccuracyRef, beginRequest, isRequestCurrent,
    publishFix, publishRequestedFix, latestFix, searchLocation };
}
