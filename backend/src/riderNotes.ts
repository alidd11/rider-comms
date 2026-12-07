import { randomUUID } from 'node:crypto';
import { getPool } from './db.ts';

export const MAX_RIDER_NOTE_LENGTH = 2000;

export type RiderNote = { id: string; riderId: string; authorId: string; body: string; createdAt: number };

/**
 * Internal staff notes about a rider: context for the next person who helps
 * them ("asked about a refund", "warned about speeding reports"). Notes are
 * append-only, staff-only in the app, included with their wording when staff
 * answer the rider's formal access request, and deleted with the account.
 */
export const riderNotes = {
  async list(riderId: string, limit = 100): Promise<RiderNote[]> {
    const { rows } = await getPool().query<{ id: string; rider_id: string; author_id: string; body: string; created_at: string }>(
      `SELECT id, rider_id, author_id, body, created_at FROM rider_staff_notes
        WHERE rider_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
      [riderId, limit],
    );
    return rows.map((row) => ({ id: row.id, riderId: row.rider_id, authorId: row.author_id, body: row.body, createdAt: Number(row.created_at) }));
  },

  async add(riderId: string, authorId: string, body: string, now = Date.now()): Promise<RiderNote> {
    const note = { id: `note_${randomUUID()}`, riderId, authorId, body, createdAt: now };
    await getPool().query(
      'INSERT INTO rider_staff_notes (id, rider_id, author_id, body, created_at) VALUES ($1, $2, $3, $4, $5)',
      [note.id, riderId, authorId, body, now],
    );
    return note;
  },
};
