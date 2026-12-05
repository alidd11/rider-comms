import { TIER_RADIUS_MILES, type ZoneTier } from '@rider-comms/shared';

/** Pure policy: the tier must come from the authenticated server account. */
function paidTier(tier: ZoneTier): boolean {
  if (tier === 'free') return false;
  if (tier === 'premium' || tier === 'premium_plus') return true;
  throw new RangeError('Invalid membership tier');
}

/** Validate a proposed preference before persisting it. Null resets to the plan maximum. */
export function validPublicChatRadius(tier: ZoneTier, requested: unknown): boolean {
  const paid = paidTier(tier);
  if (requested === null) return true;
  return paid && typeof requested === 'number' && Number.isSafeInteger(requested)
    && requested >= TIER_RADIUS_MILES.free && requested <= TIER_RADIUS_MILES[tier];
}

/** Resolve persisted preferences again on every entitlement change. Never trust a client radius. */
export function publicChatEntitlement(tier: ZoneTier, savedRadius: unknown, showBadge: unknown) {
  const adjustableRadius = paidTier(tier);
  const maxRadiusMiles = TIER_RADIUS_MILES[tier];
  const minimum = TIER_RADIUS_MILES.free;
  let radiusMiles = maxRadiusMiles;
  if (adjustableRadius && savedRadius !== null && savedRadius !== undefined) {
    // A corrupt preference must not silently widen a rider's visibility.
    radiusMiles = typeof savedRadius === 'number' && Number.isSafeInteger(savedRadius)
      ? Math.min(maxRadiusMiles, Math.max(minimum, savedRadius)) : minimum;
  }
  return {
    radiusMiles, maxRadiusMiles, adjustableRadius,
    membershipBadge: adjustableRadius && showBadge === true ? tier : null,
  };
}
