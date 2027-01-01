import * as React from 'react';
import { riderPrivateCache } from '../security/privateCache';
import { AppState } from 'react-native';
import type { RiderCommsClient } from '../api/client';
import { accountRideSummary, mergeAccountRideHistory, parseRideHistory, rideHistoryStorageKey, RIDE_HISTORY_MIN_MS, RIDE_HISTORY_MAX, type RideHistoryEntry } from '@rider-comms/shared';

// Every screen showing recent rides hears about a completed or synced ride.
const listeners = new Set<(riderId: string, history: RideHistoryEntry[]) => void>();
const localChanges = new Set<(riderId: string) => void>();
const deletedRiders = new Set<string>();
let saving: Promise<void> = Promise.resolve();

function publish(riderId: string, history: RideHistoryEntry[]): void {
  for (const listener of listeners) listener(riderId, history);
}

/** Serialize durable local changes and remote merges. The cache is per rider;
 * remote requests are always made with that rider's current session client. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const operation = saving.then(job);
  saving = operation.then(() => {}, () => {});
  return operation;
}

export function recordRideHistory(riderId: string, entry: RideHistoryEntry): Promise<boolean> {
  const summary = accountRideSummary(entry);
  if (!summary || summary.endedAt > Date.now() + 300_000 || deletedRiders.has(riderId)) return Promise.resolve(false);
  const lease = riderPrivateCache.lease(riderId);
  return enqueue(async () => {
    if (deletedRiders.has(riderId)) return false;
    const key = rideHistoryStorageKey(riderId);
    const history = parseRideHistory(await riderPrivateCache.update(lease, key, raw => JSON.stringify(mergeAccountRideHistory(parseRideHistory(raw), [summary]))));
    if (deletedRiders.has(riderId)) return false;
    publish(riderId, history);
    for (const listener of localChanges) listener(riderId);
    return true;
  }).catch(() => false);
}

/** Deletion must win over a response or queued write that started earlier. */
export async function forgetRideHistory(riderId: string): Promise<void> {
  deletedRiders.add(riderId);
  await enqueue(async () => {
    try { await riderPrivateCache.remove(riderPrivateCache.lease(riderId), rideHistoryStorageKey(riderId)); } finally { publish(riderId, []); }
  });
}

function batchFromResponse(value: unknown): RideHistoryEntry[] | null {
  if (!value || typeof value !== 'object' || !('entries' in value) || !Array.isArray(value.entries) || value.entries.length > RIDE_HISTORY_MAX) return null;
  const entries = value.entries.map(accountRideSummary);
  return entries.some(entry => !entry) ? null : entries as RideHistoryEntry[];
}

/** One authenticated synchronizer per mounted rider. Offline saves remain in
 * the existing local cache. Reconcile at sign-in, foreground, after new rides
 * and periodically while active; stale session results cannot mutate cache. */
export function useRideHistorySync(riderId: string | null | undefined, client: Pick<RiderCommsClient, 'syncRecentRides'>): void {
  React.useEffect(() => {
    if (!riderId || typeof client.syncRecentRides !== 'function' || deletedRiders.has(riderId)) return;
    const lease = riderPrivateCache.lease(riderId);
    let disposed = false;
    let foreground = AppState.currentState == null || AppState.currentState === 'active';
    let inFlight: AbortController | null = null;
    let queued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const active = () => !disposed && foreground && !deletedRiders.has(riderId);
    const schedule = (delay: number) => {
      if (timer) clearTimeout(timer);
      if (active()) timer = setTimeout(() => { timer = undefined; void sync(); }, delay);
    };
    async function sync() {
      if (!active()) return;
      if (inFlight) { queued = true; return; }
      if (timer) { clearTimeout(timer); timer = undefined; }
      const controller = new AbortController();
      inFlight = controller;
      const current = () => active() && !controller.signal.aborted;
      try {
        const local = await enqueue(async () => mergeAccountRideHistory(parseRideHistory(await riderPrivateCache.read(lease, rideHistoryStorageKey(riderId!))))
          .filter(entry => entry.endedAt <= Date.now() + 300_000));
        if (!current()) return;
        const remote = batchFromResponse(await client.syncRecentRides(local, controller.signal));
        if (!remote || !current()) return;
        await enqueue(async () => {
          if (!current()) return;
          const key = rideHistoryStorageKey(riderId!);
          const cached = parseRideHistory(await riderPrivateCache.read(lease, key));
          if (!current()) return;
          const merged = mergeAccountRideHistory(cached.filter(entry => entry.endedAt <= Date.now() + 300_000), remote);
          if (JSON.stringify(cached) !== JSON.stringify(merged)) {
            await riderPrivateCache.write(lease, key, JSON.stringify(merged));
            if (current()) publish(riderId!, merged);
          }
        });
      } catch {
        // A failed transport must never clear an offline ride or invent history.
      } finally {
        inFlight = null;
        const immediately = queued;
        queued = false;
        schedule(immediately ? 0 : 60_000);
      }
    }
    const changed = (id: string) => { if (id === riderId) void sync(); };
    localChanges.add(changed);
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      if (foreground) void sync();
      else { if (timer) clearTimeout(timer); timer = undefined; inFlight?.abort(); }
    });
    void sync();
    return () => {
      disposed = true;
      localChanges.delete(changed);
      subscription.remove();
      if (timer) clearTimeout(timer);
      inFlight?.abort();
    };
  }, [riderId, client]);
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
    riderPrivateCache.read(riderPrivateCache.lease(riderId), rideHistoryStorageKey(riderId))
      .then(raw => {
        if (!cancelled && !receivedSave) setSnapshot({ riderId, history: mergeAccountRideHistory(parseRideHistory(raw)) });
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
