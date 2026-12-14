import * as React from 'react';
import { AppState } from 'react-native';
import type { BrowseMapFix } from './useBrowseMapLocation';

const FRESH_MS = 5_000;
const STOP_DURATION_MS = 3_000;
const ACCURACY_METRES = 25;
const STOP_SPEED_MPS = 0.5;

type StopProof = { arrival: number; firstAt: number; lastAt: number };

function usableFix(fix: BrowseMapFix | null, arrival: number, now: number): fix is BrowseMapFix {
  return fix !== null && Number.isFinite(arrival) && Number.isFinite(fix.timestamp)
    && fix.timestamp >= arrival && fix.timestamp <= now && now - fix.timestamp < FRESH_MS
    && Number.isFinite(fix.accuracy) && fix.accuracy >= 0 && fix.accuracy <= ACCURACY_METRES
    && typeof fix.speedMps === 'number' && Number.isFinite(fix.speedMps)
    && fix.speedMps >= 0 && fix.speedMps <= STOP_SPEED_MPS;
}

export function nextGuidedRideStop(
  proof: StopProof | null, arrival: number | null, fix: BrowseMapFix | null, now: number,
): StopProof | null {
  if (arrival === null || !usableFix(fix, arrival, now)) return null;
  if (!proof || proof.arrival !== arrival || fix.timestamp - proof.lastAt >= FRESH_MS) {
    return { arrival, firstAt: fix.timestamp, lastAt: fix.timestamp };
  }
  if (fix.timestamp <= proof.lastAt) return proof;
  return { ...proof, lastAt: fix.timestamp };
}

/** Derive parked evidence from the existing foreground browse watch. No
 * permission prompt, independent GPS subscription, persistence or sharing. */
export function useGuidedRideStop(arrival: number | null, fix: BrowseMapFix | null): () => boolean {
  const [proof, setProof] = React.useState<StopProof | null>(null);

  React.useEffect(() => {
    setProof(previous => nextGuidedRideStop(previous, arrival, fix, Date.now()));
  }, [arrival, fix]);

  React.useEffect(() => {
    if (!proof) return;
    const expire = setTimeout(() => setProof(current => current === proof ? null : current),
      Math.max(0, proof.lastAt + FRESH_MS - Date.now()));
    return () => clearTimeout(expire);
  }, [proof]);

  return () => Boolean(arrival !== null && proof && proof.arrival === arrival
    && AppState.currentState === 'active' && usableFix(fix, arrival, Date.now())
    && proof.lastAt === fix.timestamp && proof.lastAt - proof.firstAt >= STOP_DURATION_MS);
}
