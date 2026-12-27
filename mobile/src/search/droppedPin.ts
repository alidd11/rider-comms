import type { PlaceResult } from '../api/places';

/**
 * The place a press and hold on the map picks: a pin with its coordinates
 * as the address, so the destination card, route preview and Start route
 * all work without place search.
 */
export function droppedPinPlace(lat: number, lon: number): PlaceResult {
  const coordinates = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  return { id: `pin:${coordinates}`, name: 'Dropped pin', address: coordinates, lat, lon, distanceMeters: 0 };
}

/** A pin can be dropped on the map only when navigation is inactive. */
export function canDropPin(navigating: boolean): boolean {
  return !navigating;
}
