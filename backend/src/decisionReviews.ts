import { randomUUID } from 'node:crypto';
import { getPool } from './db.ts';

/** Decisions that are a judgement call about a rider or their post. */
export const REVIEWABLE_ACTIONS = ['dismiss', 'suspend', 'social_post_remove', 'social_post_restore'] as const;
export const DECISION_REVIEW_WINDOW_MS = 30 * 86_400_000;
export const MAX_REVIEW_NOTE_LENGTH = 1000;

export type ReviewVerdict = 'agree' | 'disagree';
export type ReviewableDecision = {
  actionId: string; moderatorId: string; targetRiderId: string; reportId: string | null;
  action: string; note: string; createdAt: number; reason: string | null; details: string | null;
};
export type DecisionReview = ReviewableDecision & { reviewerId: string; verdict: ReviewVerdict; reviewNote: string; reviewedAt: number };

type DecisionRow = {
  id: string; moderator_id: string; target_rider_id: string; report_id: string | null; action: string;
  note: string; created_at: string; reason: string | null; details: string | null;
};
const decision = (row: DecisionRow): ReviewableDecision => ({
  actionId: row.id, moderatorId: row.moderator_id, targetRiderId: row.target_rider_id, reportId: row.report_id,
  action: row.action, note: row.note, createdAt: Number(row.created_at), reason: row.reason, details: row.details,
});

/**
 * Second review of moderation decisions: an admin checks a random sample of
 * recent decisions made by other staff and agrees or disagrees, so the team
 * can see how consistently the rules are applied. Reviews are kept as long as
 * the decision they review (they go with it).
 */
export const decisionReviews = {
  async sample(reviewerId: string, now = Date.now(), limit = 5): Promise<ReviewableDecision[]> {
    const { rows } = await getPool().query<DecisionRow>(
      `SELECT a.id, a.moderator_id, a.target_rider_id, a.report_id, a.action, a.note, a.created_at, r.reason, r.details
         FROM moderation_actions a LEFT JOIN safety_reports r ON r.id = a.report_id
        WHERE a.action = ANY($1) AND a.created_at >= $2 AND a.moderator_id <> $3
          AND NOT EXISTS (SELECT 1 FROM decision_reviews d WHERE d.action_id = a.id)
        ORDER BY random() LIMIT $4`,
      [REVIEWABLE_ACTIONS, now - DECISION_REVIEW_WINDOW_MS, reviewerId, limit],
    );
    return rows.map(decision);
  },

  async record(actionId: string, reviewerId: string, verdict: ReviewVerdict, note: string, now = Date.now()):
  Promise<{ ok: true } | { ok: false; error: 'not_found' | 'own_decision' | 'already_reviewed' }> {
    const { rows } = await getPool().query<{ moderator_id: string }>(
      'SELECT moderator_id FROM moderation_actions WHERE id = $1 AND action = ANY($2)', [actionId, REVIEWABLE_ACTIONS],
    );
    if (!rows[0]) return { ok: false, error: 'not_found' };
    if (rows[0].moderator_id === reviewerId) return { ok: false, error: 'own_decision' };
    const inserted = await getPool().query(
      `INSERT INTO decision_reviews (id, action_id, reviewer_id, verdict, note, created_at)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (action_id) DO NOTHING`,
      [`review_${randomUUID()}`, actionId, reviewerId, verdict, note, now],
    );
    return inserted.rowCount ? { ok: true } : { ok: false, error: 'already_reviewed' };
  },

  async summary(now = Date.now()): Promise<{ reviewed: number; agreed: number; disagreed: number; recent: DecisionReview[] }> {
    const since = now - DECISION_REVIEW_WINDOW_MS;
    const [counts, recent] = await Promise.all([
      getPool().query<{ reviewed: string; agreed: string }>(
        `SELECT count(*) AS reviewed, count(*) FILTER (WHERE verdict = 'agree') AS agreed FROM decision_reviews WHERE created_at >= $1`,
        [since],
      ),
      getPool().query<DecisionRow & { reviewer_id: string; verdict: ReviewVerdict; review_note: string; reviewed_at: string }>(
        `SELECT a.id, a.moderator_id, a.target_rider_id, a.report_id, a.action, a.note, a.created_at, r.reason, r.details,
                d.reviewer_id, d.verdict, d.note AS review_note, d.created_at AS reviewed_at
           FROM decision_reviews d JOIN moderation_actions a ON a.id = d.action_id
           LEFT JOIN safety_reports r ON r.id = a.report_id
          WHERE d.created_at >= $1 ORDER BY d.created_at DESC LIMIT 20`,
        [since],
      ),
    ]);
    const reviewed = Number(counts.rows[0]?.reviewed ?? 0);
    const agreed = Number(counts.rows[0]?.agreed ?? 0);
    return {
      reviewed, agreed, disagreed: reviewed - agreed,
      recent: recent.rows.map((row) => ({ ...decision(row), reviewerId: row.reviewer_id, verdict: row.verdict, reviewNote: row.review_note, reviewedAt: Number(row.reviewed_at) })),
    };
  },
};
