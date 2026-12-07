import { requireOptionalNativeModule } from 'expo';
import { createMapKitPlaces } from './mapkitPlaces';
import type { MapKitPlaceBridge } from './mapkitPlaces';

export function getNativeMapKitPlaces() {
  return createMapKitPlaces(requireOptionalNativeModule<MapKitPlaceBridge>('RiderMapKit'));
}


export async function resolveSavedApplePlace(identifier: string) {
  const bridge = requireOptionalNativeModule<MapKitPlaceBridge>('RiderMapKit');
  if (!bridge) throw new Error('Apple Maps is unavailable');
  const place = await bridge.savedPlace(identifier);
  if (!Number.isFinite(place.lat) || Math.abs(place.lat) > 90 || !Number.isFinite(place.lon) || Math.abs(place.lon) > 180
    || typeof place.name !== 'string' || !place.name.trim()) throw new Error('Apple Maps place unavailable');
  return { ...place, id: `apple:${identifier}`, distanceMeters: 0 };
}
