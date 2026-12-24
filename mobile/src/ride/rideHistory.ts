import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseRideHistory, rideHistoryStorageKey, withRideHistoryEntry, RIDE_HISTORY_MIN_MS, type RideHistoryEntry } from '@rider-comms/shared';

// Every screen showing recent rides hears about a ride that just ended.
const listeners = new Set<(riderId: string, history: RideHistoryEntry[]) => void>();
// Saves run one after another, so two rides ending close together both land.
let saving: Promise<void> = Promise.resolve();

/** Keeps a finished ride on this device for the rider (PWA: the same key in
 * localStorage). Rides under a minute are left out (shared withRideHistoryEntry). */
export function recordRideHistory(riderId: string, entry: RideHistoryEntry): Promise<boolean> {
  const operation = saving.then(async () => {
    const key = rideHistoryStorageKey(riderId);
    const history = withRideHistoryEntry(parseRideHistory(await AsyncStorage.getItem(key)), entry);
    await AsyncStorage.setItem(key, JSON.stringify(history));
    for (const listener of listeners) listener(riderId, history);
    return true;
  }).catch(() => false);
  saving = operation.then(() => {});
  return operation;
}

export function saveGuidedRideHistory(riderId: string, arrival: {
  endedAt: number; seconds: number; recordedDistance: number | null;
}, usedNearby: boolean): Promise<boolean> {
  const durationMs = arrival.seconds * 1000;
  if (!Number.isFinite(arrival.endedAt) || !Number.isFinite(durationMs) || durationMs < RIDE_HISTORY_MIN_MS) {
    return Promise.resolve(false);
  }
  const distanceMeters = arrival.recordedDistance;
  return recordRideHistory(riderId, {
    endedAt: arrival.endedAt, durationMs, riders: 1,
    distanceMeters: distanceMeters !== null && Number.isFinite(distanceMeters) && distanceMeters >= 0 ? distanceMeters : null,
    kind: usedNearby ? 'guided_nearby' : 'guided',
  });
}

/** This rider's recent rides, newest first. */
export function useRideHistory(riderId: string | null | undefined): RideHistoryEntry[] {
  const [snapshot, setSnapshot] = React.useState<{ riderId: string; history: RideHistoryEntry[] } | null>(null);
  React.useEffect(() => {
    if (!riderId) return;
    let cancelled = false;
    let receivedSave = false;
    const listener = (changedRiderId: string, history: RideHistoryEntry[]) => {
      if (changedRiderId !== riderId) return;
      receivedSave = true;
      setSnapshot({ riderId, history });
    };
    listeners.add(listener);
    AsyncStorage.getItem(rideHistoryStorageKey(riderId))
      .then(raw => {
        if (!cancelled && !receivedSave) setSnapshot({ riderId, history: parseRideHistory(raw) });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      listeners.delete(listener);
    };
  }, [riderId]);
  // The render before effects run must not show a different rider's history.
  return snapshot && snapshot.riderId === riderId ? snapshot.history : [];
}
