import { ensureMigrated, getPool } from './db.ts';
import { TERMS_VERSION } from './authStore.ts';

export const DISCOVERY_NOTICE_VERSION = 1;

/** No shared account is enrolled simply by creating an account or using Rider Comms. */
export async function discoveryPrivacy(actorId: string) {
  await ensureMigrated();
  const { rows } = await getPool().query<{ discoverable: boolean }>(
    'SELECT discoverable FROM social_discovery_members WHERE rider_id = $1', [actorId]);
  return { joined: Boolean(rows[0]), discoverable: rows[0]?.discoverable ?? false };
}

/** Called from eligible Social entry, after the age self-declaration and notice.
 * A repeated join never resets a previously hidden profile.
 */
export async function joinDiscovery(actorId: string, now = Date.now()) {
  await ensureMigrated();
  await getPool().query(
    `INSERT INTO social_discovery_members (rider_id, joined_at, updated_at, notice_version)
     SELECT id, $2, $2, $3 FROM users WHERE id = $1 AND email_verified_at IS NOT NULL
       AND terms_version = $4 AND suspended_at IS NULL
     ON CONFLICT (rider_id) DO NOTHING`, [actorId, now, DISCOVERY_NOTICE_VERSION, TERMS_VERSION]);
  return discoveryPrivacy(actorId);
}

export async function changeDiscoveryPrivacy(actorId: string, discoverable: boolean, now = Date.now()) {
  await ensureMigrated();
  const { rows } = await getPool().query<{ discoverable: boolean }>(
    `UPDATE social_discovery_members AS m SET discoverable = $2, updated_at = $3
     WHERE m.rider_id = $1 AND (NOT $2::boolean OR EXISTS (
       SELECT 1 FROM users u WHERE u.id = m.rider_id AND u.email_verified_at IS NOT NULL
         AND u.terms_version = $4 AND u.suspended_at IS NULL))
     RETURNING discoverable`, [actorId, discoverable, now, TERMS_VERSION]);
  return rows[0] ? { joined: true, discoverable: rows[0].discoverable } : null;
}

/** Limited search of opted-in-by-default Social members only. No directory pagination. */
export async function findSocialRiders(viewerId: string, query: string) {
  await ensureMigrated();
  const pattern = '%' + query.replace(/[\\%_]/g, character => '\\' + character) + '%';
  const { rows } = await getPool().query(
    `SELECT u.id, COALESCE(p.display_name, u.username) AS name,
       COALESCE(p.handle, '@' || u.username) AS handle, p.avatar_id
     FROM social_discovery_members m JOIN users u ON u.id = m.rider_id
     LEFT JOIN rider_profiles p ON p.rider_id = u.id
     WHERE m.discoverable AND u.suspended_at IS NULL AND u.email_verified_at IS NOT NULL
       AND u.terms_version = $3
       AND (u.username ILIKE $2 OR p.display_name ILIKE $2 OR COALESCE(p.handle, '@' || u.username) ILIKE $2)
       AND NOT EXISTS (SELECT 1 FROM rider_blocks b
         WHERE (b.rider_id = $1 AND b.blocked_rider_id = u.id) OR
           (b.rider_id = u.id AND b.blocked_rider_id = $1))
     ORDER BY CASE
       WHEN lower(COALESCE(p.handle, '@' || u.username)) = lower($4) THEN 0
       WHEN lower(u.username) = lower($5) THEN 1 ELSE 2 END, u.id LIMIT 20`,
    [viewerId, pattern, TERMS_VERSION, '@' + query.replace(/^@/, ''), query.replace(/^@/, '')],
  );
  return {
    riders: rows.map(row => ({
      riderId: String(row.id), displayName: String(row.name), handle: String(row.handle),
      ...(row.avatar_id ? { avatarId: String(row.avatar_id) } : {}),
    })),
    nextCursor: null,
  };
}
