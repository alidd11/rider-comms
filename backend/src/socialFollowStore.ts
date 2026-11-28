import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { lockRiderPair } from './moderationStore.ts';

export const SOCIAL_FOLLOW_ID = /^rider_[A-Za-z0-9_-]{4,100}$/;
const PAGE_SIZE = 100;

export async function listFollows(riderId: string, direction: 'following' | 'followers', after: string | null) {
  await ensureMigrated();
  const owner = direction === 'following' ? 'follower_id' : 'followed_id';
  const peer = direction === 'following' ? 'followed_id' : 'follower_id';
  const { rows } = await getPool().query<{ id: string; display_name: string; handle: string }>(
    `SELECT u.id, COALESCE(profile.display_name, u.username) AS display_name,
            COALESCE(profile.handle, u.username) AS handle
     FROM social_follows f JOIN users u ON u.id = f.${peer}
     LEFT JOIN rider_profiles profile ON profile.rider_id = u.id
     WHERE f.${owner} = $1 AND ($2::text IS NULL OR f.${peer} > $2)
       AND u.suspended_at IS NULL
     ORDER BY f.${peer} LIMIT $3`,
    [riderId, after, PAGE_SIZE + 1],
  );
  const page = rows.slice(0, PAGE_SIZE);
  return {
    riders: page.map(row => ({ riderId: row.id, displayName: row.display_name, handle: row.handle })),
    nextCursor: rows.length > PAGE_SIZE ? page.at(-1)!.id : null,
  };
}

export async function changeFollow(riderId: string, target: string, following: boolean): Promise<boolean> {
  await ensureMigrated();
  return withTransaction(async client => {
    await lockRiderPair(client, riderId, target);
    if (!following) {
      await client.query('DELETE FROM social_follows WHERE follower_id = $1 AND followed_id = $2', [riderId, target]);
      return true;
    }

    // Serialise against blocks, and lock both account rows against deletion.
    const accounts = await client.query(
      `SELECT id FROM users WHERE id IN ($1, $2) AND suspended_at IS NULL ORDER BY id FOR KEY SHARE`,
      [riderId, target],
    );
    if (accounts.rows.length !== 2) return false;
    const pair = await client.query(
      `SELECT 1 FROM rider_blocks
       WHERE (rider_id = $1 AND blocked_rider_id = $2) OR (rider_id = $2 AND blocked_rider_id = $1)`,
      [riderId, target],
    );
    if (pair.rows.length) return false;
    await client.query(
      'INSERT INTO social_follows (follower_id, followed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [riderId, target],
    );
    return true;
  });
}
