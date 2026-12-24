import { randomUUID } from 'node:crypto';
import { ensureMigrated, getPool } from './db.ts';

/**
 * Four-eyes approval for the two staff actions that can't be undone or reach
 * everyone: deleting a rider's account and pushing a notification to every
 * rider. One admin asks, a different admin approves (which runs the action)
 * or rejects it. With no other admin to ask, the action runs straight away
 * and its audit-log note says so (see SOLO_ADMIN_FLAG).
 */
export const APPROVAL_KINDS = ['account_delete', 'push_broadcast'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'failed' | 'expired';

/** A request waits this long for a second admin, then lapses. */
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
/** Prefixed to the audit-log note when an action ran without a second admin. */
export const SOLO_ADMIN_FLAG = '[No second admin available]';

export type Approval = {
  id: string;
  kind: ApprovalKind;
  payload: Record<string, unknown>;
  summary: string;
  targetRiderId: string | null;
  requestedBy: string;
  requestNote: string;
  createdAt: number;
  expiresAt: number;
  status: ApprovalStatus;
  decidedBy: string | null;
  decisionNote: string | null;
  decidedAt: number | null;
};

type Row = {
  id: string; kind: ApprovalKind; payload: Record<string, unknown>; summary: string; target_rider_id: string | null;
  requested_by: string; request_note: string; created_at: string; expires_at: string; status: Exclude<ApprovalStatus, 'expired'>;
  decided_by: string | null; decision_note: string | null; decided_at: string | null;
};

function shape(row: Row, now: number): Approval {
  const expiresAt = Number(row.expires_at);
  return {
    id: row.id,
    kind: row.kind,
    payload: row.payload,
    summary: row.summary,
    targetRiderId: row.target_rider_id,
    requestedBy: row.requested_by,
    requestNote: row.request_note,
    createdAt: Number(row.created_at),
    expiresAt,
    // A lapsed request is simply one nobody decided in time.
    status: row.status === 'pending' && expiresAt <= now ? 'expired' : row.status,
    decidedBy: row.decided_by,
    decisionNote: row.decision_note,
    decidedAt: row.decided_at === null ? null : Number(row.decided_at),
  };
}

export type ClaimResult =
  | { ok: true; approval: Approval }
  | { ok: false; error: 'not_found' | 'not_pending' | 'expired' | 'own_request' };

export class ApprovalsStore {
  /** Whether any admin other than this one could approve a request. */
  async otherAdminExists(actorId: string): Promise<boolean> {
    await ensureMigrated();
    const { rows } = await getPool().query<{ n: number }>('SELECT count(*)::int AS n FROM users WHERE is_admin AND id <> $1', [actorId]);
    return rows[0].n > 0;
  }

  async request(input: { kind: ApprovalKind; payload: Record<string, unknown>; summary: string; targetRiderId?: string | null;
    requestedBy: string; note: string }, now = Date.now()): Promise<{ ok: true; approval: Approval } | { ok: false; error: 'already_pending' }> {
    await ensureMigrated();
    // A lapsed deletion request mustn't block a fresh one for the same rider.
    if (input.kind === 'account_delete' && input.targetRiderId) {
      await getPool().query(
        `UPDATE staff_approvals SET status = 'cancelled', decided_at = $2, decision_note = 'Expired without a decision'
          WHERE kind = 'account_delete' AND target_rider_id = $1 AND status = 'pending' AND expires_at <= $2`,
        [input.targetRiderId, now]);
    }
    try {
      const { rows } = await getPool().query<Row>(
        `INSERT INTO staff_approvals (id, kind, payload, summary, target_rider_id, requested_by, request_note, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [randomUUID(), input.kind, JSON.stringify(input.payload), input.summary.slice(0, 300), input.targetRiderId ?? null,
          input.requestedBy, input.note, now, now + APPROVAL_TTL_MS]);
      return { ok: true, approval: shape(rows[0], now) };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return { ok: false, error: 'already_pending' };
      throw error;
    }
  }

  /** Waiting requests first, then the last 30 days of decided ones. */
  async list(now = Date.now()): Promise<Approval[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<Row>(
      `SELECT * FROM staff_approvals
        WHERE status = 'pending' OR created_at >= $1
        ORDER BY (status = 'pending' AND expires_at > $2) DESC, created_at DESC LIMIT 100`,
      [now - 30 * 24 * 60 * 60 * 1000, now]);
    return rows.map((row) => shape(row, now));
  }

  /**
   * Atomically takes a waiting request for a decision. Approving claims it
   * before the action runs, so two admins can't both run it.
   */
  async decide(id: string, deciderId: string, decision: 'approved' | 'rejected', note: string, now = Date.now()): Promise<ClaimResult> {
    await ensureMigrated();
    const { rows } = await getPool().query<Row>(
      `UPDATE staff_approvals SET status = $3, decided_by = $2, decision_note = $4, decided_at = $5
        WHERE id = $1 AND status = 'pending' AND expires_at > $5 AND requested_by <> $2
        RETURNING *`,
      [id, deciderId, decision, note, now]);
    if (rows[0]) return { ok: true, approval: shape(rows[0], now) };
    return this.whyNot(id, deciderId, now);
  }

  /** The requester withdraws their own waiting request. */
  async cancel(id: string, requesterId: string, now = Date.now()): Promise<ClaimResult> {
    await ensureMigrated();
    const { rows } = await getPool().query<Row>(
      `UPDATE staff_approvals SET status = 'cancelled', decided_by = $2, decided_at = $3, decision_note = 'Withdrawn by the requester'
        WHERE id = $1 AND status = 'pending' AND requested_by = $2 RETURNING *`,
      [id, requesterId, now]);
    if (rows[0]) return { ok: true, approval: shape(rows[0], now) };
    // Someone else's request is none of this admin's to withdraw.
    const existing = await getPool().query<Row>('SELECT * FROM staff_approvals WHERE id = $1', [id]);
    if (!existing.rows[0] || existing.rows[0].requested_by !== requesterId) return { ok: false, error: 'not_found' };
    return { ok: false, error: shape(existing.rows[0], now).status === 'expired' ? 'expired' : 'not_pending' };
  }

  /** An approved request whose action then failed: record that it didn't happen. */
  async markFailed(id: string, reason: string): Promise<void> {
    await getPool().query(
      `UPDATE staff_approvals SET status = 'failed', decision_note = left(coalesce(decision_note, '') || ' · Not carried out: ' || $2, 2000)
        WHERE id = $1 AND status = 'approved'`, [id, reason]);
  }

  private async whyNot(id: string, actorId: string, now: number): Promise<ClaimResult> {
    const { rows } = await getPool().query<Row>('SELECT * FROM staff_approvals WHERE id = $1', [id]);
    if (!rows[0]) return { ok: false, error: 'not_found' };
    const approval = shape(rows[0], now);
    if (approval.status === 'expired') return { ok: false, error: 'expired' };
    if (approval.status !== 'pending') return { ok: false, error: 'not_pending' };
    if (approval.requestedBy === actorId) return { ok: false, error: 'own_request' };
    return { ok: false, error: 'not_pending' };
  }
}

export const approvalsStore = new ApprovalsStore();
