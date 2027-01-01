import * as React from 'react';
import { riderPrivateCache } from '../security/privateCache';
import type { PlaceResult } from '../api/places';
import { encodeSavedPlaceRecords, readSavedPlaceRecords, savedPlacesStorageKey, updateSavedPlaceRecords } from './savedPlaces';
import type { SavedApplePlaces, SavedPlaces, SavedPlaceSlot, SavedPostcodeQueries } from './savedPlaces';

// Every screen using Home and Work (the map's drawer, Settings) hears about
// a change made on another, so they never disagree.
type Records = ReturnType<typeof readSavedPlaceRecords>;
const listeners = new Set<(riderId: string, saved: Records) => void>();
const EMPTY: Records = { apple: {}, legacy: {}, postcode: {} };

/** Home and Work for this rider, kept on the device. */
export function useSavedPlaces(riderId: string | null | undefined): {
  savedPlaces: SavedPlaces;
  savedApplePlaces: SavedApplePlaces;
  savedPostcodes: SavedPostcodeQueries;
  setSavedPlace: (slot: SavedPlaceSlot, place: PlaceResult | null, riderQuery?: string) => void;
} {
  const [records, setRecords] = React.useState<Records>(EMPTY);
  const current = React.useRef<Records>(EMPTY);
  const session = React.useRef<ReturnType<typeof riderPrivateCache.lease>>(null);

  React.useEffect(() => {
    current.current = EMPTY;
    setRecords(EMPTY);
    if (!riderId) return;
    let cancelled = false;
    let changed = false;
    const lease = riderPrivateCache.lease(riderId);
    session.current = lease;
    riderPrivateCache.read(lease, savedPlacesStorageKey(riderId))
      .then((raw) => {
        if (cancelled || changed) return;
        current.current = readSavedPlaceRecords(raw);
        setRecords(current.current);
      })
      .catch(() => {});
    const listener = (changedRiderId: string, saved: Records) => {
      if (changedRiderId !== riderId) return;
      changed = true;
      current.current = saved;
      setRecords(saved);
    };
    listeners.add(listener);
    return () => {
      cancelled = true;
      if (session.current === lease) session.current = null;
      listeners.delete(listener);
    };
  }, [riderId]);

  const setSavedPlace = React.useCallback((slot: SavedPlaceSlot, place: PlaceResult | null, riderQuery?: string) => {
    if (!riderId) return;
    const lease = session.current;
    if (!lease || lease.account !== riderId) return;
    void riderPrivateCache.update(lease, savedPlacesStorageKey(riderId), raw => {
      const existing = readSavedPlaceRecords(raw);
      return encodeSavedPlaceRecords(updateSavedPlaceRecords(existing, slot, place, riderQuery));
    }).then(raw => {
      if (riderPrivateCache.lease(riderId) !== lease) return;
      for (const listener of listeners) listener(riderId, readSavedPlaceRecords(raw));
    }).catch(() => {
      // Storage failure does not publish uncommitted saved-place data.
    });
  }, [riderId]);

  return { savedPlaces: records.legacy, savedApplePlaces: records.apple, savedPostcodes: records.postcode, setSavedPlace };
}
