import type { VehicleCategory } from '@rider-comms/shared';

// Device preferences from Settings → Voice and sound and Vehicle details.
// The PWA keeps the same values in its local state (spokenDirections,
// vehicleCategory).

export const DEFAULT_SPOKEN_DIRECTIONS = true;
export function spokenDirectionsStorageKey(riderId: string): string {
  return `@rider-comms/settings/spoken-directions/${riderId}`;
}
export function parseSpokenDirections(value: string | null): boolean {
  return value === null ? DEFAULT_SPOKEN_DIRECTIONS : value !== 'false';
}

/** What the rider rides; curated routes are filtered to suit it. */
export type IosRiderVehicle = 'car' | 'van' | 'motorhome' | 'motorcycle' | 'scooter' | 'moped' | 'pedal_bike';
export type RiderVehicle = VehicleCategory | IosRiderVehicle;
export const DEFAULT_RIDER_VEHICLE: RiderVehicle = 'motorcycle_large';
export type RiderVehicleGroup = 'Motorcycles' | 'Cars and vans';
/** Every choice with its group, in Settings order (PWA: RIDER_VEHICLE_OPTIONS). */
export const RIDER_VEHICLE_OPTIONS: ReadonlyArray<readonly [VehicleCategory, string, RiderVehicleGroup]> = [
  ['motorcycle_large', 'Motorcycle', 'Motorcycles'],
  ['motorcycle_small', 'Small motorcycle (up to 125cc)', 'Motorcycles'],
  ['scooter', 'Scooter or moped', 'Motorcycles'],
  ['car', 'Car', 'Cars and vans'],
  ['van', 'Van or motorhome', 'Cars and vans'],
];
export const RIDER_VEHICLE_GROUPS: readonly RiderVehicleGroup[] = ['Motorcycles', 'Cars and vans'];
export const IOS_RIDER_VEHICLE_GROUPS = [
  { title: 'Cars, vans and motorhomes', options: [['car', 'Car'], ['van', 'Van'], ['motorhome', 'Motorhome']] },
  { title: 'Two wheels', options: [['motorcycle', 'Motorcycle'], ['scooter', 'Scooter'], ['moped', 'Moped'], ['pedal_bike', 'Pedal bike']] },
] as const satisfies ReadonlyArray<{ title: string; options: ReadonlyArray<readonly [IosRiderVehicle, string]> }>;

export function riderVehicleIdentity(vehicle: RiderVehicle, platform?: string): RiderVehicle {
  return platform === 'ios' && (vehicle === 'motorcycle_large' || vehicle === 'motorcycle_small') ? 'motorcycle' : vehicle;
}

/** Only routes reviewed for a legacy category; not a navigation mode. */
export function riderVehicleRouteEligibility(vehicle: RiderVehicle): VehicleCategory | null {
  switch (vehicle) {
    case 'motorcycle': return 'motorcycle_small';
    case 'motorhome': return 'van';
    // Scooter suitability does not establish legal access for a moped.
    case 'moped':
    case 'pedal_bike': return null;
    default: return vehicle;
  }
}

export function riderVehicleLabel(vehicle: RiderVehicle, platform?: string): string {
  if (platform === 'ios') {
    const identity = riderVehicleIdentity(vehicle, platform);
    for (const group of IOS_RIDER_VEHICLE_GROUPS) {
      const option = group.options.find(([id]) => id === identity);
      if (option) return option[1];
    }
    return '';
  }
  return RIDER_VEHICLE_OPTIONS.find(([option]) => option === vehicle)?.[1] ?? '';
}
export function riderVehicleSummary(vehicle: RiderVehicle, platform?: string): string {
  return riderVehicleLabel(vehicle, platform);
}
export function riderVehicleStorageKey(riderId: string): string {
  return `@rider-comms/settings/vehicle/${riderId}`;
}
export function parseRiderVehicle(value: string | null, platform?: string): RiderVehicle {
  if (platform === 'ios' && IOS_RIDER_VEHICLE_GROUPS.some(({ options }) => options.some(([option]) => option === value))) {
    return value as IosRiderVehicle;
  }
  return RIDER_VEHICLE_OPTIONS.find(([option]) => option === value)?.[0] ?? DEFAULT_RIDER_VEHICLE;
}
