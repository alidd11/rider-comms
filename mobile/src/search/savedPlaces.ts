import type { PlaceResult } from '../api/places.ts';
import { toPlaceResult } from './recentPlaces.ts';

/** The places a rider keeps one tap away in the Where to drawer. */
export type SavedPlaceSlot = 'home' | 'work';
export type SavedPlaces = Partial<Record<SavedPlaceSlot, PlaceResult>>;

export const SAVED_PLACE_SLOTS: readonly SavedPlaceSlot[] = ['home', 'work'];
export const SAVED_PLACE_LABELS: Record<SavedPlaceSlot, string> = { home: 'Home', work: 'Work' };

/** Kept on this device for this rider, like recent places (PWA: riderComms.savedPlaces). */
export function savedPlacesStorageKey(riderId: string): string {
  return `@rider-comms/saved-places/${riderId}`;
}

export function parseSavedPlaces(raw: string | null): SavedPlaces {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const saved: SavedPlaces = {};
    for (const slot of SAVED_PLACE_SLOTS) {
      const place = toPlaceResult(value[slot]);
      if (place) saved[slot] = { ...place, distanceMeters: 0 };
    }
    return saved;
  } catch {
    return {};
  }
}

/** Sets a slot, or clears it when place is null. */
export function withSavedPlace(current: SavedPlaces, slot: SavedPlaceSlot, place: PlaceResult | null): SavedPlaces {
  const next = { ...current };
  if (place) next[slot] = { ...place, distanceMeters: 0 };
  else delete next[slot];
  return next;
}


export type SavedApplePlaces = Partial<Record<SavedPlaceSlot, string>>;
export type SavedPostcodeQueries = Partial<Record<SavedPlaceSlot, string>>;

/** Store only a rider's complete, explicitly selected UK postcode query. */
export function normalizeSavedPostcode(input: string): string | null {
  const compact = input.trim().toUpperCase().replace(/\s+/g, '');
  if (!/^(?:GIR0AA|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/.test(compact)) return null;
  return `${compact.slice(0, -3)} ${compact.slice(-3)}`;
}

export function readSavedPlaceRecords(raw: string | null): { legacy: SavedPlaces; apple: SavedApplePlaces; postcode: SavedPostcodeQueries } {
  const legacy = parseSavedPlaces(raw);
  const apple: SavedApplePlaces = {};
  const postcode: SavedPostcodeQueries = {};
  try {
    const source = JSON.parse(raw ?? '{}');
    for (const slot of SAVED_PLACE_SLOTS) {
      const value = source?.[slot]?.applePlaceId;
      if (typeof value === 'string' && value.length > 0 && value.length <= 512) apple[slot] = value;
      const query = source?.[slot]?.postcodeQuery;
      const normalized = typeof query === 'string' && query.length <= 9 && normalizeSavedPostcode(query);
      if (!apple[slot] && normalized) postcode[slot] = normalized;
      if (apple[slot] || postcode[slot] || legacy[slot]?.id.startsWith('apple:')) delete legacy[slot];
    }
  } catch { /* Ignore malformed on-device records. */ }
  return { legacy, apple, postcode };
}

export function updateSavedPlaceRecords(
  current: ReturnType<typeof readSavedPlaceRecords>, slot: SavedPlaceSlot, place: PlaceResult | null, riderQuery?: string,
) {
  const { legacy, apple, postcode } = { legacy: { ...current.legacy }, apple: { ...current.apple }, postcode: { ...current.postcode } };
  if (place?.id.startsWith('apple:')) {
    const id = place.appleIdentifier;
    if (!id || id.length > 512) {
      const query = riderQuery && normalizeSavedPostcode(riderQuery);
      if (!query || normalizeSavedPostcode(place.name) !== query) return current;
      delete legacy[slot];
      delete apple[slot];
      postcode[slot] = query;
      return { legacy, apple, postcode };
    }
    delete legacy[slot];
    delete postcode[slot];
    apple[slot] = id;
  } else {
    delete apple[slot];
    delete postcode[slot];
    return { legacy: withSavedPlace(legacy, slot, place), apple, postcode };
  }
  return { legacy, apple, postcode };
}

export function encodeSavedPlaceRecords(current: ReturnType<typeof readSavedPlaceRecords>): string {
  const result: Partial<Record<SavedPlaceSlot, PlaceResult | { applePlaceId: string } | { postcodeQuery: string }>> = { ...current.legacy };
  for (const slot of SAVED_PLACE_SLOTS) {
    const id = current.apple[slot];
    if (id) result[slot] = { applePlaceId: id };
    else if (current.postcode[slot]) result[slot] = { postcodeQuery: current.postcode[slot] };
  }
  return JSON.stringify(result);
}
