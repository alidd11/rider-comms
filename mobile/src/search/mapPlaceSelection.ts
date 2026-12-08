import type { PlaceResult } from '../api/places';

export function mapFeaturePlace(event: unknown): PlaceResult | null {
  if (!event || typeof event !== 'object') return null;
  const { name, address, phone, coordinate } = event as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || !coordinate || typeof coordinate !== 'object') return null;
  const { latitude: lat, longitude: lon } = coordinate as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)
    || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    id: `map-feature:${lat},${lon}`,
    name: name.trim(),
    address: typeof address === 'string' && address.trim() ? address.trim() : 'Address unavailable',
    ...(typeof phone === 'string' && phone.trim() ? { phone: phone.trim() } : {}),
    lat,
    lon,
    distanceMeters: 0,
  };
}
