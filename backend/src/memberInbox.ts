import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ensureMigrated, getPool, withTransaction } from './db.ts';

export const MEMBER_INBOX_LIMIT = 20;
export const MEMBER_INBOX_RETENTION_MS = 30 * 86400_000;
type Kind = 'update' | 'offer';
type Input = { title: string; body: string; kind: Kind; startsAt: number; endsAt: number };
type Row = { id: string; title: string; body: string; kind: Kind; starts_at: string; ends_at: string; created_at: string; ended_at: string | null; read_at: string | null };
const publication = (row: Row) => ({ id: row.id, title: row.title, body: row.body, kind: row.kind, startsAt: Number(row.starts_at), endsAt: Number(row.ends_at) });
const staffItem = (row: Row) => ({ ...publication(row), createdAt: Number(row.created_at), endedAt: row.ended_at === null ? null : Number(row.ended_at) });

export function parseMemberInboxItem(data: Record<string, unknown>, now = Date.now()): Input | { error: string } {
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const body = typeof data.body === 'string' ? data.body.trim() : '';
  if (!title || title.length > 60) return { error: 'title must contain 1–60 characters' };
  if (!body || body.length > 240) return { error: 'body must contain 1–240 characters' };
  if (data.kind !== 'update' && data.kind !== 'offer') return { error: 'kind must be update or offer' };
  const startsAt = data.startsAt ?? now;
  const endsAt = data.endsAt;
  if (typeof startsAt !== 'number' || !Number.isSafeInteger(startsAt) || startsAt < 0 ||
      typeof endsAt !== 'number' || !Number.isSafeInteger(endsAt) || endsAt <= Math.max(now, startsAt)) return { error: 'invalid publication dates' };
  if (endsAt - startsAt > MEMBER_INBOX_RETENTION_MS) return { error: 'an inbox item can run for at most 30 days' };
  return { title, body, kind: data.kind, startsAt, endsAt };
}

const eligibility = `SELECT i.* FROM member_inbox_items i
  WHERE i.ended_at IS NULL AND i.starts_at <= $2 AND i.ends_at > $2
  AND (i.kind = 'update' OR EXISTS (
    SELECT 1 FROM member_inbox_preferences p WHERE p.rider_id = $1 AND p.offers_enabled
  ))
  ORDER BY i.starts_at DESC, i.created_at DESC, i.id DESC LIMIT ${MEMBER_INBOX_LIMIT}`;

export class MemberInboxStore {
  async list(riderId: string, now = Date.now()) {
    await ensureMigrated();
    const { rows: [result] } = await getPool().query<{ items: Row[]; offers_enabled: boolean }>(
      `SELECT COALESCE((
         SELECT jsonb_agg(to_jsonb(i) || jsonb_build_object('read_at', r.read_at::text)
           ORDER BY i.starts_at DESC, i.created_at DESC, i.id DESC)
         FROM (${eligibility}) i
         LEFT JOIN member_inbox_reads r ON r.item_id = i.id AND r.rider_id = $1
       ), '[]'::jsonb) AS items,
       COALESCE((SELECT offers_enabled FROM member_inbox_preferences WHERE rider_id = $1), false) AS offers_enabled`,
      [riderId, now],
    );
    return { items: result.items.map(row => ({ ...publication(row), readAt: row.read_at === null ? null : Number(row.read_at) })), offersEnabled: result.offers_enabled };
  }

  async preferences(riderId: string, offersEnabled: boolean) {
    await ensureMigrated();
    await getPool().query(`INSERT INTO member_inbox_preferences (rider_id, offers_enabled) VALUES ($1, $2)
      ON CONFLICT (rider_id) DO UPDATE SET offers_enabled = EXCLUDED.offers_enabled`, [riderId, offersEnabled]);
    return { offersEnabled };
  }

  async read(riderId: string, id: string, now = Date.now()) {
    await ensureMigrated();
    const { rows } = await getPool().query<{ read_at: string }>(
      `INSERT INTO member_inbox_reads (rider_id, item_id, read_at)
        SELECT $1, i.id, $2 FROM (${eligibility}) i WHERE i.id = $3
        ON CONFLICT (rider_id, item_id) DO UPDATE SET read_at = member_inbox_reads.read_at RETURNING read_at`,
      [riderId, now, id],
    );
    return rows[0] ? { readAt: Number(rows[0].read_at) } : null;
  }

  async staffList() {
    await ensureMigrated();
    const { rows } = await getPool().query<Row>('SELECT * FROM member_inbox_items ORDER BY created_at DESC, id DESC LIMIT 50');
    return rows.map(staffItem);
  }

  async publish(input: Input, actor: string, note: string, now = Date.now()) {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const id = randomUUID();
      const { rows } = await client.query<Row>(`INSERT INTO member_inbox_items (id, title, body, kind, starts_at, ends_at, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [id, input.title, input.body, input.kind, input.startsAt, input.endsAt, now]);
      await audit(client, 'member_inbox_publish', actor, note, id, now);
      return staffItem(rows[0]);
    });
  }

  async end(id: string, actor: string, note: string, now = Date.now()) {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<Row>('UPDATE member_inbox_items SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL AND ends_at > $2 RETURNING *', [id, now]);
      if (!rows[0]) return null;
      await audit(client, 'member_inbox_end', actor, note, id, now);
      return staffItem(rows[0]);
    });
  }
}

async function audit(client: PoolClient, action: 'member_inbox_publish' | 'member_inbox_end', actor: string, note: string, id: string, now: number) {
  await client.query(`INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at, content_ref)
    VALUES ($1, $2, $2, NULL, $3, $4, $5, $6)`, [randomUUID(), actor, action, note, now, id]);
}

export const memberInboxStore = new MemberInboxStore();
