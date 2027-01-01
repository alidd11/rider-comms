import { defaultRiderHandle } from './riderId.ts';
import type { Pool } from 'pg';
import { containsObjectionableText } from './contentFilter.ts';
import { effectiveNearbyRange, isNearbyRangePreset, MAX_PROFILE_BIO_LENGTH, TIER_RADIUS_MILES } from '@rider-comms/shared';
import type { ProfileUpdate, RiderProfile, UnitSystem, ZoneTier } from '@rider-comms/shared';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { appendSocialEventForRiders } from './socialEventStore.ts';

export const HANDLE_CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

const UNIT_SYSTEMS: UnitSystem[] = ['mi', 'km'];
const SOCIAL_VISIBILITIES = ['public', 'friends', 'private'];
const AVATAR_IDS = [
  'ember', 'ridge', 'moss', 'dusk', 'blaze', 'gold', 'slate', 'rose',
  'bike_sport', 'bike_naked', 'bike_tourer', 'bike_scooter', 'bike_adventure', 'bike_cruiser',
  'bike_retro', 'bike_electric', 'bike_custom', 'bike_trail', 'bike_sport_touring', 'bike_cafe_racer',
  'car_hatchback', 'car_saloon', 'car_suv', 'car_4x4', 'car_coupe', 'car_convertible',
  'car_estate', 'car_van', 'car_pickup', 'car_supercar', 'car_classic', 'car_electric',
] as const;
const AVATAR_ID_SET = new Set<string>(AVATAR_IDS);

export type ProfileUpdateResult =
  | { ok: true; profile: RiderProfile }
  | { ok: false; error: string; handleChangeAvailableAt?: number };

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

const ALLOWED_UPDATE_FIELDS = new Set([
  'displayName', 'handle', 'avatarId', 'unitSystem',
  'notifyNearby', 'notifyInvites', 'notifyChat', 'notifyUpdates', 'shareLocation',
  'instagramUsername', 'instagramVisibility', 'tiktokUsername', 'tiktokVisibility', 'bio', 'nearbyRangeMiles',
]);

const FRIEND_VISIBLE_PROFILE_FIELDS = new Set<keyof ProfileUpdate>([
  'displayName', 'handle', 'avatarId',
  'instagramUsername', 'instagramVisibility', 'tiktokUsername', 'tiktokVisibility', 'bio',
]);

type ProfileQueryClient = Pick<Pool, 'query'>;

/** Validates a subset of ProfileUpdate fields present on `body`. Returns an
 * error message for the first invalid field found, or null if everything
 * present is valid. Fields not present are not checked (PUT is a partial
 * merge, not a full replace). */
/** Error code clients map to "choose something else" copy. */
export const OBJECTIONABLE_CONTENT = 'objectionable_content';

export function validateProfileUpdate(body: Record<string, unknown>): string | null {
  const unknownField = Object.keys(body).find((key) => !ALLOWED_UPDATE_FIELDS.has(key));
  if (unknownField) return `unknown profile field: ${unknownField}`;
  if ('displayName' in body && !isNonEmptyString(body.displayName)) {
    return 'displayName must be a non-empty string';
  }
  if ('handle' in body && !isNonEmptyString(body.handle)) {
    return 'handle must be a non-empty string';
  }
  if ('avatarId' in body && !isNonEmptyString(body.avatarId)) {
    return 'avatarId must be a non-empty string';
  }
  if (typeof body.displayName === 'string' && body.displayName.trim().length > 50) {
    return 'displayName must be at most 50 characters';
  }
  if (typeof body.handle === 'string' && !/^@[a-z0-9_]{3,24}$/i.test(body.handle)) {
    return 'handle must start with @ and contain 3-24 letters, numbers, or underscores';
  }
  if (typeof body.avatarId === 'string' && !AVATAR_ID_SET.has(body.avatarId)) {
    return `avatarId must be one of: ${AVATAR_IDS.join(', ')}`;
  }
  for (const key of ['instagramUsername', 'tiktokUsername'] as const) {
    if (key in body && (typeof body[key] !== 'string' || !/^[a-z0-9._]{0,30}$/i.test(body[key] as string))) return `${key} must contain at most 30 letters, numbers, dots, or underscores`;
  }
  if ('bio' in body && (typeof body.bio !== 'string' || body.bio.trim().length > MAX_PROFILE_BIO_LENGTH)) {
    return `bio must be at most ${MAX_PROFILE_BIO_LENGTH} characters`;
  }
  for (const key of ['instagramVisibility', 'tiktokVisibility'] as const) {
    if (key in body && !SOCIAL_VISIBILITIES.includes(body[key] as string)) return `${key} must be public, friends, or private`;
  }
  // Names, handles and social usernames are shown to riders who aren't
  // friends (Nearby, ride rosters, requests), so profanity is filtered too.
  for (const key of ['displayName', 'handle', 'instagramUsername', 'tiktokUsername', 'bio'] as const) {
    if (containsObjectionableText(body[key])) return OBJECTIONABLE_CONTENT;
  }
  if ('nearbyRangeMiles' in body && !isNearbyRangePreset(body.nearbyRangeMiles)) return 'nearby_range_invalid';
  if ('unitSystem' in body && !UNIT_SYSTEMS.includes(body.unitSystem as UnitSystem)) {
    return `unitSystem must be one of: ${UNIT_SYSTEMS.join(', ')}`;
  }
  for (const key of ['notifyNearby', 'notifyInvites', 'notifyChat', 'notifyUpdates', 'shareLocation'] as const) {
    if (key in body && typeof body[key] !== 'boolean') {
      return `${key} must be a boolean`;
    }
  }
  return null;
}

interface RiderProfileRow {
  rider_id: string;
  display_name: string;
  handle: string;
  handle_changed_at?: string | number | null;
  avatar_id: string;
  zone_tier: string;
  zone_tier_expires_at?: string | number | null;
  unit_system: string;
  notify_nearby: boolean;
  notify_invites: boolean;
  notify_chat: boolean;
  notify_updates?: boolean | null;
  share_location: boolean;
  nearby_range_miles: number | null;
  instagram_username: string;
  instagram_visibility: string;
  tiktok_username: string;
  tiktok_visibility: string;
  bio?: string | null;
  updated_at: string | number;
}

/** The paid tier holds until its period ends; after that the rider is on
 * Free even if the renewal sweep hasn't caught up yet. */
export function effectiveZoneTier(tier: string, expiresAt: string | number | null | undefined, now = Date.now()): ZoneTier {
  if (tier !== 'premium' && tier !== 'premium_plus') return 'free';
  if (expiresAt === null || expiresAt === undefined || Number(expiresAt) <= now) return 'free';
  return tier;
}

function rowToProfile(row: RiderProfileRow): RiderProfile {
  const zoneTier = effectiveZoneTier(row.zone_tier, row.zone_tier_expires_at);
  return {
    riderId: row.rider_id,
    displayName: row.display_name,
    handle: row.handle,
    avatarId: row.avatar_id,
    zoneTier,
    unitSystem: row.unit_system as UnitSystem,
    notifyNearby: row.notify_nearby,
    notifyInvites: row.notify_invites,
    notifyChat: row.notify_chat,
    notifyUpdates: row.notify_updates !== false,
    shareLocation: row.share_location,
    nearbyRangeMiles: row.nearby_range_miles === null ? null : effectiveNearbyRange(zoneTier, row.nearby_range_miles),
    instagramUsername: row.instagram_username,
    instagramVisibility: row.instagram_visibility as RiderProfile['instagramVisibility'],
    tiktokUsername: row.tiktok_username,
    tiktokVisibility: row.tiktok_visibility as RiderProfile['tiktokVisibility'],
    bio: row.bio ?? '',
    ...(row.handle_changed_at == null ? {} : { handleChangeAvailableAt: Number(row.handle_changed_at) + HANDLE_CHANGE_COOLDOWN_MS }),
    updatedAt: Number(row.updated_at),
  };
}

/**
 * Rider-level account settings (there's no separate signup flow in this
 * prototype, so the first read of any riderId lazily creates a default
 * profile — that's effectively account creation), persisted in Postgres
 * (see db.ts).
 */
export class ProfileStore {
  private makeDefault(riderId: string): RiderProfile {
    return {
      riderId,
      displayName: 'Rider',
      handle: defaultRiderHandle(riderId),
      avatarId: 'ember',
      zoneTier: 'free',
      unitSystem: 'mi',
      notifyNearby: false,
      notifyInvites: true,
      notifyChat: true,
      notifyUpdates: true,
      shareLocation: false,
      nearbyRangeMiles: null,
      instagramUsername: '',
      instagramVisibility: 'friends',
      tiktokUsername: '',
      tiktokVisibility: 'friends',
      bio: '',
      updatedAt: Date.now(),
    };
  }

  private async upsert(profile: RiderProfile, database: ProfileQueryClient = getPool(), insertOnly = false): Promise<void> {
    await database.query(
      `INSERT INTO rider_profiles (
         rider_id, display_name, handle, avatar_id, zone_tier, unit_system,
         notify_nearby, notify_invites, notify_chat, share_location,
         instagram_username, instagram_visibility, tiktok_username, tiktok_visibility, updated_at, bio, notify_updates, handle_changed_at, nearby_range_miles
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       -- zone_tier is written only by BillingStore, from verified purchases.
       ON CONFLICT (rider_id) ${insertOnly ? 'DO NOTHING' : `DO UPDATE SET
         display_name = EXCLUDED.display_name,
         handle = EXCLUDED.handle,
         handle_changed_at = EXCLUDED.handle_changed_at,
         avatar_id = EXCLUDED.avatar_id,
         unit_system = EXCLUDED.unit_system,
         notify_nearby = EXCLUDED.notify_nearby,
         notify_invites = EXCLUDED.notify_invites,
         notify_chat = EXCLUDED.notify_chat,
         notify_updates = EXCLUDED.notify_updates,
         share_location = EXCLUDED.share_location,
         nearby_range_miles = EXCLUDED.nearby_range_miles,
         instagram_username = EXCLUDED.instagram_username,
         instagram_visibility = EXCLUDED.instagram_visibility,
         tiktok_username = EXCLUDED.tiktok_username,
         tiktok_visibility = EXCLUDED.tiktok_visibility,
         bio = EXCLUDED.bio,
         updated_at = EXCLUDED.updated_at`}`,
      [
        profile.riderId,
        profile.displayName,
        profile.handle,
        profile.avatarId,
        profile.zoneTier,
        profile.unitSystem,
        profile.notifyNearby,
        profile.notifyInvites,
        profile.notifyChat,
        profile.shareLocation,
        profile.instagramUsername,
        profile.instagramVisibility,
        profile.tiktokUsername,
        profile.tiktokVisibility,
        profile.updatedAt,
        profile.bio,
        profile.notifyUpdates,
        profile.handleChangeAvailableAt === undefined ? null : profile.handleChangeAvailableAt - HANDLE_CHANGE_COOLDOWN_MS,
        profile.nearbyRangeMiles ?? null,
      ]
    );
  }

  private async getOrCreateWithDatabase(riderId: string, database: ProfileQueryClient): Promise<RiderProfile> {
    const { rows } = await database.query<RiderProfileRow>('SELECT * FROM rider_profiles WHERE rider_id = $1', [riderId]);
    if (rows[0]) return rowToProfile(rows[0]);
    const profile = this.makeDefault(riderId);
    await this.upsert(profile, database, true);
    const stored = await database.query<RiderProfileRow>('SELECT * FROM rider_profiles WHERE rider_id = $1', [riderId]);
    return rowToProfile(stored.rows[0]!);
  }

  async getOrCreate(riderId: string): Promise<RiderProfile> {
    await ensureMigrated();
    return this.getOrCreateWithDatabase(riderId, getPool());
  }

  async update(riderId: string, update: ProfileUpdate & Record<string, unknown>): Promise<ProfileUpdateResult> {
    const error = validateProfileUpdate(update);
    if (error) {
      return { ok: false, error };
    }

    await ensureMigrated();
    return withTransaction(async (client) => {
      // Partial profile writes from two devices must not both read the same
      // old row and then overwrite each other's unrelated fields. A
      // transaction-scoped rider lock also covers the first-write/no-row case.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [riderId]);
      const current = await this.getOrCreateWithDatabase(riderId, client);
      if (typeof update.nearbyRangeMiles === 'number' && update.nearbyRangeMiles > TIER_RADIUS_MILES[current.zoneTier]) {
        return { ok: false, error: 'nearby_range_exceeds_plan' };
      }
      const now = Date.now();
      const handleChanged = typeof update.handle === 'string' && update.handle !== current.handle;
      const availableAt = current.handleChangeAvailableAt;
      if (handleChanged && availableAt !== undefined && availableAt > now) {
        return { ok: false, error: 'handle_change_cooldown', handleChangeAvailableAt: availableAt };
      }
      const next: RiderProfile = {
        ...current,
        ...(update as ProfileUpdate),
        riderId,
        updatedAt: now,
        ...(handleChanged ? { handleChangeAvailableAt: now + HANDLE_CHANGE_COOLDOWN_MS } : {}),
      };
      const changedFields = Object.keys(update).filter((key) => {
        const field = key as keyof ProfileUpdate;
        return current[field] !== next[field];
      });

      try {
        await this.upsert(next, client);
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          // The failed insert aborted the transaction, so the COMMIT that
          // follows is a rollback: nothing from this update is kept.
          return { ok: false, error: 'handle_taken' };
        }
        throw err;
      }

      if (changedFields.length > 0) {
        const recipients = [riderId];
        if (changedFields.some((field) => FRIEND_VISIBLE_PROFILE_FIELDS.has(field as keyof ProfileUpdate))) {
          const { rows } = await client.query<{ friend_id: string }>(
            `SELECT friendship.friend_id
             FROM friendships friendship
             WHERE friendship.rider_id = $1
               AND NOT EXISTS (
                 SELECT 1
                 FROM rider_blocks block
                 WHERE (block.rider_id = $1 AND block.blocked_rider_id = friendship.friend_id)
                    OR (block.rider_id = friendship.friend_id AND block.blocked_rider_id = $1)
               )`,
            [riderId],
          );
          recipients.push(...rows.map(({ friend_id }) => friend_id));
        }
        await appendSocialEventForRiders(client, recipients, 'social_refresh', riderId, 'profile', next.updatedAt);
      }

      return { ok: true, profile: next };
    });
  }

  async findRiderIdByHandle(handle: string): Promise<string | undefined> {
    await ensureMigrated();
    const { rows } = await getPool().query<{ rider_id: string }>(
      'SELECT rider_id FROM rider_profiles WHERE lower(handle) = lower($1) LIMIT 1',
      [handle]
    );
    return rows[0]?.rider_id;
  }

}
