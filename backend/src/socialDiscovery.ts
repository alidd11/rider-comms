import { ensureMigrated, getPool } from './db.ts';

/** Search only public identity fields. Blocks and suspensions also apply to discovery. */
export async function findSocialRiders(viewerId: string, query: string, after: string | null) {
  await ensureMigrated();
  const pattern = '%' + query.replace(/[\\%_]/g, character => '\\' + character) + '%';
  const { rows } = await getPool().query(
    `SELECT u.id, COALESCE(p.display_name, u.username) AS name,
       COALESCE(p.handle, '@' || u.username) AS handle, p.avatar_id
     FROM users u LEFT JOIN rider_profiles p ON p.rider_id = u.id
     WHERE u.suspended_at IS NULL AND ($3::text IS NULL OR u.id > $3)
       AND (u.username ILIKE $2 OR p.display_name ILIKE $2 OR p.handle ILIKE $2)
       AND NOT EXISTS (SELECT 1 FROM rider_blocks b
         WHERE (b.rider_id = $1 AND b.blocked_rider_id = u.id) OR
           (b.rider_id = u.id AND b.blocked_rider_id = $1))
     ORDER BY u.id LIMIT 21`, [viewerId, pattern, after],
  );
  const page = rows.slice(0, 20);
  return {
    riders: page.map(row => ({
      riderId: String(row.id), displayName: String(row.name), handle: String(row.handle),
      ...(row.avatar_id ? { avatarId: String(row.avatar_id) } : {}),
    })),
    nextCursor: rows.length > 20 ? String(page.at(-1)!.id) : null,
  };
}
