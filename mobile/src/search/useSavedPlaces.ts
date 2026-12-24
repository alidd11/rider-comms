import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlaceResult } from '../api/places';
import { encodeSavedPlaceRecords, readSavedPlaceRecords, savedPlacesStorageKey, updateSavedPlaceRecords } from './savedPlaces';
import type { SavedApplePlaces, SavedPlaces, SavedPlaceSlot, SavedPostcodeQueries } from './savedPlaces';

// Every screen using Home and Work (the map's drawer, Settings) hears about
// a change made on another, so they never disagree.
type Records = ReturnType<typeof readSavedPlaceRecords>;
const listeners = new Set<(riderId: string, saved: Records) => void>();
const EMPTY: Records = { apple: {}, legacy: {}, postcode: {} };

/** Home and Work for this rider, kept on the device (PWA: riderComms.savedPlaces). */
export function useSavedPlaces(riderId: string | null | undefined): {
  savedPlaces: SavedPlaces;
  savedApplePlaces: SavedApplePlaces;
  savedPostcodes: SavedPostcodeQueries;
  setSavedPlace: (slot: SavedPlaceSlot, place: PlaceResult | null, riderQuery?: string) => void;
} {
  const [records, setRecords] = React.useState<Records>(EMPTY);
  const current = React.useRef<Records>(EMPTY);

  React.useEffect(() => {
    current.current = EMPTY;
    setRecords(EMPTY);
    if (!riderId) return;
    let cancelled = false;
    AsyncStorage.getItem(savedPlacesStorageKey(riderId))
      .then((raw) => {
        if (cancelled) return;
        current.current = readSavedPlaceRecords(raw);
        setRecords(current.current);
      })
      .catch(() => {});
    const listener = (changedRiderId: string, saved: Records) => {
      if (changedRiderId !== riderId) return;
      current.current = saved;
      setRecords(saved);
    };
    listeners.add(listener);
    return () => {
      cancelled = true;
      listeners.delete(listener);
    };
  }, [riderId]);

  const setSavedPlace = React.useCallback((slot: SavedPlaceSlot, place: PlaceResult | null, riderQuery?: string) => {
    if (!riderId) return;
    const next = updateSavedPlaceRecords(current.current, slot, place, riderQuery);
    if (next === current.current) return;
    void AsyncStorage.setItem(savedPlacesStorageKey(riderId), encodeSavedPlaceRecords(next)).catch(() => {
      // Saved places are a convenience; the shortcut asks again next time.
    });
    for (const listener of listeners) listener(riderId, next);
  }, [riderId]);

  return { savedPlaces: records.legacy, savedApplePlaces: records.apple, savedPostcodes: records.postcode, setSavedPlace };
}
