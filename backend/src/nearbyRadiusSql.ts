import { TIER_RADIUS_MILES } from '@rider-comms/shared';

type Alias = 'profile' | 'peer_profile' | 'origin_profile';
type PresenceAlias = 'candidate' | 'peer' | 'origin';

/** Fixed SQL identifiers only. The same expiry rule as ProfileStore applies
 * in the database snapshot that authorises a pair. */
export function planRadiusSql(profile: Alias, at: '$5' | '$4' | '$3'): string {
  const { free, premium, premium_plus } = TIER_RADIUS_MILES;
  return `CASE WHEN ${profile}.zone_tier_expires_at > ${at} THEN
    CASE ${profile}.zone_tier WHEN 'premium_plus' THEN ${premium_plus}
      WHEN 'premium' THEN ${premium} ELSE ${free} END
    ELSE ${free} END`;
}

export function activeRadiusSql(row: PresenceAlias, profile: Alias, at: '$5' | '$4' | '$3'): string {
  // All authenticated presence routes create a profile. Keeping the radius
  // for legacy rows without a profile preserves internal store fixtures.
  return `CASE WHEN ${profile}.rider_id IS NULL THEN ${row}.radius_miles
    ELSE LEAST(${row}.radius_miles, ${profile}.nearby_range_miles, ${planRadiusSql(profile, at)}) END`;
}

/** Existing legacy pairs retain the GPS exit margin unless the billed cap
 * has changed. An explicitly chosen limit is always a hard cap. */
export function voiceRadiusGuardSql(at: '$3' | '$4'): string {
  const origin = activeRadiusSql('origin', 'origin_profile', at);
  const peer = activeRadiusSql('peer', 'peer_profile', at);
  return `(
    (origin_profile.nearby_range_miles IS NULL AND peer_profile.nearby_range_miles IS NULL
      AND (${origin}) = origin.radius_miles AND (${peer}) = peer.radius_miles)
    OR 2 * 3958.7613 * asin(sqrt(LEAST(1.0,
      power(sin(radians(peer.lat - origin.lat) / 2), 2)
      + cos(radians(origin.lat)) * cos(radians(peer.lat))
        * power(sin(radians(peer.lon - origin.lon) / 2), 2)
    ))) <= LEAST((${origin}), (${peer}))
  )`;
}
