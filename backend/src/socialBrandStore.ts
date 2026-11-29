import { randomUUID } from 'node:crypto';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { containsObjectionableText } from './contentFilter.ts';

export const BRAND_ASSETS = ['brand-coast', 'brand-cars', 'brand-cycle', 'brand-gear'] as const;
const DEFAULT_BIO = 'For the ride. Cars, motorcycles and cycling in one place.';
type PostInput = { caption: string; asset: string | null; published: boolean };
type Row = { id: string; caption: string; asset: string | null; published_at: string | null; revision: number };
const post = (row: Row) => ({ id: row.id, caption: row.caption, asset: row.asset, publishedAt: row.published_at === null ? null : Number(row.published_at), revision: row.revision });

export function validBrandText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max && !containsObjectionableText(value);
}
export function parseBrandPost(body: Record<string, unknown>): PostInput | null {
  if (!validBrandText(body.caption, 1000) || typeof body.published !== 'boolean') return null;
  if (body.asset !== null && (typeof body.asset !== 'string' || !(BRAND_ASSETS as readonly string[]).includes(body.asset))) return null;
  return { caption: body.caption.trim(), asset: body.asset as string | null, published: body.published };
}

export async function brandPage(staff: boolean) {
  await ensureMigrated();
  const [profile, posts] = await Promise.all([
    getPool().query<{ bio: string; revision: number }>('SELECT bio, revision FROM social_brand_profile WHERE singleton = TRUE'),
    getPool().query<Row>(staff
      ? 'SELECT id, caption, asset, published_at, revision FROM social_brand_posts ORDER BY updated_at DESC, id DESC LIMIT 100'
      : 'SELECT id, caption, asset, published_at, revision FROM social_brand_posts WHERE published_at IS NOT NULL ORDER BY published_at DESC, id DESC LIMIT 100'),
  ]);
  const identity = profile.rows[0] ?? { bio: DEFAULT_BIO, revision: 0 };
  return staff ? { ...identity, posts: posts.rows.map(post) } : {
    bio: identity.bio, posts: posts.rows.map(row => ({ id: row.id, caption: row.caption, asset: row.asset, publishedAt: Number(row.published_at) })),
  };
}

async function audit(client: Parameters<Parameters<typeof withTransaction>[0]>[0], actor: string, note: string, ref: string, now: number) {
  await client.query(`INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at, content_ref)
    VALUES ($1, $2, $2, NULL, 'social_brand_change', $3, $4, $5)`, [randomUUID(), actor, note, now, ref]);
}

export async function updateBrandProfile(bio: string, revision: number, actor: string, note: string) {
  await ensureMigrated();
  return withTransaction(async client => {
    const result = revision === 0
      ? await client.query('INSERT INTO social_brand_profile (singleton, bio) VALUES (TRUE, $1) ON CONFLICT DO NOTHING RETURNING revision', [bio])
      : await client.query('UPDATE social_brand_profile SET bio = $1, revision = revision + 1 WHERE singleton = TRUE AND revision = $2 RETURNING revision', [bio, revision]);
    if (!result.rows.length) return false;
    await audit(client, actor, note, 'official_social:profile', Date.now());
    return true;
  });
}

export async function writeBrandPost(input: PostInput, id: string | null, revision: number, actor: string, note: string) {
  await ensureMigrated();
  return withTransaction(async client => {
    const now = Date.now();
    const postId = id ?? randomUUID();
    if (!id) {
      // Keep the initial editor bounded; archive/pagination can be added before this limit is reached.
      await client.query('LOCK TABLE social_brand_posts IN SHARE ROW EXCLUSIVE MODE');
      const count = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM social_brand_posts');
      if (count.rows[0].n >= 100) return null;
    }
    const result = id
      ? await client.query<Row>(`UPDATE social_brand_posts SET caption = $2, asset = $3,
          published_at = CASE WHEN $4::boolean THEN COALESCE(published_at, $5::bigint) ELSE NULL END,
          updated_at = $5, revision = revision + 1 WHERE id = $1 AND revision = $6
          RETURNING id, caption, asset, published_at, revision`, [postId, input.caption, input.asset, input.published, now, revision])
      : await client.query<Row>(`INSERT INTO social_brand_posts (id, caption, asset, published_at, updated_at)
          VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN $5::bigint ELSE NULL END, $5::bigint)
          RETURNING id, caption, asset, published_at, revision`, [postId, input.caption, input.asset, input.published, now]);
    if (!result.rows[0]) return null;
    await audit(client, actor, note, 'official_social:' + postId, now);
    return post(result.rows[0]);
  });
}
