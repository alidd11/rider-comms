import { TIER_RADIUS_MILES, type ZoneTier } from './types.ts';

const NEARBY_RANGE_PRESETS = [0.5, 1, 3, 6, 10, 20] as const;

export function isNearbyRangePreset(miles: unknown): miles is number {
  return typeof miles === 'number' && NEARBY_RANGE_PRESETS.some((preset) => preset === miles);
}

export function nearbyRangeOptions(tier: ZoneTier): number[] {
  const limit = TIER_RADIUS_MILES[tier];
  return [...new Set([...NEARBY_RANGE_PRESETS.filter((miles) => miles < limit), limit])];
}

/** No saved choice preserves existing behaviour. The verified plan always caps the range. */
export function effectiveNearbyRange(tier: ZoneTier, savedChoice: unknown): number {
  const limit = TIER_RADIUS_MILES[tier];
  return isNearbyRangePreset(savedChoice) ? Math.min(savedChoice, limit) : limit;
}
