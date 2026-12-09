import { recordReporterOutcomes, recordRestrictionNotice, type RiderDecisionDetails } from './decisionNoticeStore.ts';
import { REASON_CATEGORY } from './moderationCategories.ts';
import { randomUUID } from 'node:crypto';
import type { GrantableStaffRole, StaffRole } from './staffRoles.ts';
import type { PoolClient } from 'pg';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { appendSocialEventForRiders } from './socialEventStore.ts';

export const REPORT_REASONS = ['harassment', 'unsafe', 'spam', 'sexual', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface SafetyReport {
  id: string;
  reporterId: string;
  reportedRiderId: string;
  reason: ReportReason;
  details: string;
  createdAt: number;
}

export const REPORT_STATUSES = ['open', 'dismissed', 'actioned'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export const REPORT_RESOLUTIONS = ['dismiss', 'suspend'] as const;
export type ReportResolution = (typeof REPORT_RESOLUTIONS)[number];
export type ModerationActionType = ReportResolution | 'unsuspend' | 'verify_email' | 'social_post_restore' | 'social_post_remove' | 'staff_grant' | 'staff_revoke' | 'data_export' | 'sign_out_everywhere' | 'password_reset_sent' | 'staff_mfa_reset' | 'push_broadcast' | 'hazard_remove' | 'scenic_route_remove' | 'app_switch_on' | 'app_switch_off' | 'announcement_publish' | 'announcement_end' | 'scenic_route_edit' | 'hazard_expire' | 'app_setting_change' | 'social_brand_change' | 'account_delete' | 'appeal_decision';
export const MAX_MODERATION_NOTE_LENGTH = 1000;

export interface QueuedSafetyReport extends SafetyReport {
  status: ReportStatus;
  resolvedAt: number | null;
  resolvedBy: string | null;
  /** All reports ever filed against this rider, including this one. */
  reportsAgainstRider: number;
  reportedRiderSuspended: boolean;
  /** When the rider's suspension ends on its own; null if it doesn't. */
  reportedRiderSuspendedUntil: number | null;
  /** The moderator working this report, while their claim is fresh. */
  claimedBy: string | null;
  claimedAt: number | null;
  /** Persistent assigned case owner, unlike the 30-minute quick claim. */
  assignedTo: string | null;
  assignedAt: number | null;
  /** What a moderator needs without leaving the queue: who the reported
   *  rider is, their history, and how often this reporter's reports hold up. */
  context: {
    reportedRiderJoinedAt: number | null;
    reportedRiderVerified: boolean | null;
    priorSuspensions: number;
    staffNotes: number;
    reporterReports: number;
    reporterDismissed: number;
  };
}

/** A moderator's claim on a report lapses after this long. */
export const REPORT_CLAIM_TTL_MS = 30 * 60_000;
/** Longest timed suspension; anything longer is indefinite. */
export const MAX_SUSPENSION_DAYS = 365;
/** The audit log's author for automatic actions (a timed suspension ending). */
export const SYSTEM_ACTOR = 'system';

export type SuspendResult =
  | { ok: true; action: ModerationAction; resolvedReportIds: string[] }
  | { ok: false; error: 'not_found' | 'forbidden_target' | 'already_suspended' };

export type ClaimResult =
  | { ok: true; claimedBy: string | null; claimedAt: number | null }
  | { ok: false; error: 'not_found' | 'already_resolved' | 'claimed_by_other'; claimedBy?: string };

export interface ReportAssignmentEvent {
  id: string;
  reportId: string;
  actorId: string;
  previousAssignee: string | null;
  assigneeId: string | null;
  event: 'assigned' | 'transferred' | 'released';
  note: string;
  createdAt: number;
}

export type AssignmentResult =
  | { ok: true; assignedTo: string | null; assignedAt: number | null; event: ReportAssignmentEvent }
  | { ok: false; error: 'not_found' | 'already_resolved' | 'unchanged' | 'assigned_to_other' | 'permission_required' | 'invalid_assignee' };

export interface ModerationAction {
  id: string;
  moderatorId: string;
  targetRiderId: string;
  reportId: string | null;
  action: ModerationActionType;
  note: string;
  createdAt: number;
  /** What a non-rider action was about, e.g. the switch flipped or the item removed. */
  detail?: string | null;
}

export type ResolveReportResult =
  | { ok: true; action: ModerationAction; resolvedReportIds: string[] }
  | { ok: false; error: 'not_found' | 'already_resolved' | 'forbidden_target' };

export type UnsuspendResult =
  | { ok: true; action: ModerationAction }
  | { ok: false; error: 'not_found' | 'not_suspended' };

export interface StaffMember {
  riderId: string;
  role: StaffRole;
  displayName: string | null;
  handle: string | null;
  email: string | null;
  grantedBy: string | null;
  grantedAt: number | null;
  lastSeenAt: number | null;
}

export type StaffChangeResult =
  | { ok: true; action: ModerationAction }
  | { ok: false; error: 'not_found' | 'is_admin' | 'unchanged' | 'not_staff' | 'suspended' };

export type VerifyEmailResult =
  | { ok: true; action: ModerationAction }
  | { ok: false; error: 'not_found' | 'already_verified' };

interface QueuedReportRow {
  id: string;
  reporter_id: string;
  reported_rider_id: string;
  reason: ReportReason;
  details: string;
  created_at: string | number;
  status: ReportStatus;
  resolved_at: string | number | null;
  resolved_by: string | null;
  reports_against_rider: string | number;
  reported_rider_suspended: boolean;
  reported_rider_suspended_until: string | number | null;
  claimed_by: string | null;
  claimed_at: string | number | null;
  assigned_to: string | null;
  assigned_at: string | number | null;
  reported_rider_joined_at?: string | number | null;
  reported_rider_verified?: boolean | null;
  prior_suspensions?: string | number;
  staff_notes?: string | number;
  reporter_reports?: string | number;
  reporter_dismissed?: string | number;
}

function mapQueuedReport(row: QueuedReportRow): QueuedSafetyReport {
  return {
    id: row.id,
    reporterId: row.reporter_id,
    reportedRiderId: row.reported_rider_id,
    reason: row.reason,
    details: row.details,
    createdAt: Number(row.created_at),
    status: row.status,
    resolvedAt: row.resolved_at === null ? null : Number(row.resolved_at),
    resolvedBy: row.resolved_by,
    reportsAgainstRider: Number(row.reports_against_rider),
    reportedRiderSuspended: row.reported_rider_suspended,
    reportedRiderSuspendedUntil: row.reported_rider_suspended_until === null ? null : Number(row.reported_rider_suspended_until),
    claimedBy: row.claimed_by ?? null,
    claimedAt: row.claimed_at === null || row.claimed_at === undefined ? null : Number(row.claimed_at),
    assignedTo: row.assigned_to ?? null,
    assignedAt: row.assigned_at === null || row.assigned_at === undefined ? null : Number(row.assigned_at),
    context: {
      reportedRiderJoinedAt: row.reported_rider_joined_at === null || row.reported_rider_joined_at === undefined ? null : Number(row.reported_rider_joined_at),
      reportedRiderVerified: row.reported_rider_verified ?? null,
      priorSuspensions: Number(row.prior_suspensions ?? 0),
      staffNotes: Number(row.staff_notes ?? 0),
      reporterReports: Number(row.reporter_reports ?? 0),
      reporterDismissed: Number(row.reporter_dismissed ?? 0),
    },
  };
}

interface ModerationActionRow {
  id: string;
  moderator_id: string;
  target_rider_id: string;
  report_id: string | null;
  action: ModerationActionType;
  note: string;
  created_at: string | number;
  content_ref?: string | null;
}

function toModerationAction(row: ModerationActionRow): ModerationAction {
  return {
    id: row.id,
    moderatorId: row.moderator_id,
    targetRiderId: row.target_rider_id,
    reportId: row.report_id,
    action: row.action,
    note: row.note,
    createdAt: Number(row.created_at),
    ...(row.content_ref ? { detail: row.content_ref } : {}),
  };
}

/** Blocks and safety reports, persisted in Postgres (see db.ts) and routed
 * to a staffed moderation workflow before user content launches. */
export interface BlockedRiderSummary { riderId: string; displayName: string; handle: string; blockedAt: number }

export interface SafetyReportSummary extends SafetyReport {
  status: ReportStatus;
  resolvedAt: number | null;
  resolvedBy: string | null;
}

/** The audit note for a suspension says how long it lasts. */
export function suspensionNote(note: string, until: number | null): string {
  return until === null ? note : `Until ${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} UTC: ${note}`;
}

export async function lockRiderPair(client: PoolClient, a: string, b: string): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended(LEAST($1::text, $2::text) || ':' || GREATEST($1::text, $2::text), 0)
     )`,
    [a, b],
  );
}

export class ModerationStore {
  /**
   * Blocking is the authoritative relationship teardown for the pair. It
   * shares the same advisory pair lock as friendship creation/removal, so a
   * concurrent friend request or acceptance cannot commit "through" a block.
   */
  async block(riderId: string, blockedRiderId: string): Promise<void> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      await lockRiderPair(client, riderId, blockedRiderId);
      const blockInserted = await client.query(
        'INSERT INTO rider_blocks (rider_id, blocked_rider_id, created_at) VALUES ($1, $2, $3) ON CONFLICT (rider_id, blocked_rider_id) DO NOTHING',
        [riderId, blockedRiderId, Date.now()]
      );
      await client.query(
        `DELETE FROM social_follows
         WHERE (follower_id = $1 AND followed_id = $2)
            OR (follower_id = $2 AND followed_id = $1)`,
        [riderId, blockedRiderId],
      );
      const removedFriendships = await client.query(
        `DELETE FROM friendships
         WHERE (rider_id = $1 AND friend_id = $2)
            OR (rider_id = $2 AND friend_id = $1)
         RETURNING rider_id, friend_id`,
        [riderId, blockedRiderId],
      );
      // Neither rider keeps seeing the other's planned meeting places: each
      // leaves the Hideouts the other created.
      await client.query(
        `DELETE FROM hideout_participants participant
         USING hideouts hideout
         WHERE participant.hideout_id = hideout.id
           AND ((hideout.created_by = $1 AND participant.rider_id = $2)
             OR (hideout.created_by = $2 AND participant.rider_id = $1))`,
        [riderId, blockedRiderId],
      );
      const removedRequests = await client.query<{ id: string }>(
        `DELETE FROM friend_requests
         WHERE status = 'pending'
           AND ((from_rider_id = $1 AND to_rider_id = $2)
             OR (from_rider_id = $2 AND to_rider_id = $1))
         RETURNING id`,
        [riderId, blockedRiderId],
      );
      // Realtime invalidation deliberately stays generic: the affected peer
      // learns only that the relationship/request disappeared, never that a
      // block was the reason.
      if ((removedFriendships.rowCount ?? 0) > 0) {
        await appendSocialEventForRiders(client, [riderId, blockedRiderId], 'friend_removed', riderId, riderId);
      }
      for (const request of removedRequests.rows) {
        await appendSocialEventForRiders(client, [riderId, blockedRiderId], 'friend_request_resolved', riderId, request.id);
      }
      // A direct hideout share is effectively a location-sharing link
      // between its creator and participant. Remove that direct link when
      // either side blocks the other; third-party group hideouts remain
      // intact and are filtered per viewer by the API.
      await client.query(
        `DELETE FROM hideout_participants participant
         USING hideouts hideout
         WHERE participant.hideout_id = hideout.id
           AND ((hideout.created_by = $1 AND participant.rider_id = $2)
             OR (hideout.created_by = $2 AND participant.rider_id = $1))`,
        [riderId, blockedRiderId],
      );
      if ((blockInserted.rowCount ?? 0) > 0) {
        await appendSocialEventForRiders(client, [riderId], 'social_refresh', riderId, 'blocks');
      }
    });
  }

  async unblock(riderId: string, blockedRiderId: string): Promise<void> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const removed = await client.query(
        'DELETE FROM rider_blocks WHERE rider_id = $1 AND blocked_rider_id = $2',
        [riderId, blockedRiderId],
      );
      if ((removed.rowCount ?? 0) > 0) {
        await appendSocialEventForRiders(client, [riderId], 'social_refresh', riderId, 'blocks');
      }
    });
  }

  async getBlocked(riderId: string): Promise<string[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<{ blocked_rider_id: string }>(
      'SELECT blocked_rider_id FROM rider_blocks WHERE rider_id = $1',
      [riderId]
    );
    return rows.map((row) => row.blocked_rider_id);
  }

  /** The rider's own block list with names, for the "Blocked riders" screen. */
  async getBlockedSummaries(riderId: string): Promise<BlockedRiderSummary[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<{ rider_id: string; display_name: string | null; handle: string | null; blocked_at: string | number }>(
      `SELECT b.blocked_rider_id AS rider_id, p.display_name, p.handle, b.created_at AS blocked_at
       FROM rider_blocks b
       LEFT JOIN rider_profiles p ON p.rider_id = b.blocked_rider_id
       WHERE b.rider_id = $1
       ORDER BY b.created_at DESC`,
      [riderId]
    );
    return rows.map((row) => ({
      riderId: row.rider_id,
      displayName: row.display_name ?? 'Rider',
      handle: row.handle ?? '',
      blockedAt: Number(row.blocked_at),
    }));
  }

  async isBlockedBetween(a: string, b: string): Promise<boolean> {
    await ensureMigrated();
    const { rows } = await getPool().query(
      'SELECT 1 FROM rider_blocks WHERE (rider_id = $1 AND blocked_rider_id = $2) OR (rider_id = $2 AND blocked_rider_id = $1)',
      [a, b]
    );
    return rows.length > 0;
  }

  /** Whether any listed rider has explicitly blocked this rider. This is
   * directional on purpose: the blocker may stay in a private ride voice room
   * after the blocked participant is ejected, while the blocked participant
   * cannot obtain a fresh token back into that shared room. */
  async isBlockedByAny(riderId: string, possibleBlockerIds: string[]): Promise<boolean> {
    const blockerIds = [...new Set(possibleBlockerIds.filter((id) => id !== riderId))];
    if (blockerIds.length === 0) return false;
    await ensureMigrated();
    const { rows } = await getPool().query(
      `SELECT 1 FROM rider_blocks
       WHERE blocked_rider_id = $1 AND rider_id = ANY($2::text[])
       LIMIT 1`,
      [riderId, blockerIds],
    );
    return rows.length > 0;
  }

  /**
   * Bulk block filtering for presence/voice/group social responses. This
   * avoids an N+1 block lookup for every nearby peer while preserving the
   * caller's input order.
   */
  async filterAllowedPeerIds(riderId: string, peerIds: string[]): Promise<string[]> {
    const uniquePeerIds = [...new Set(peerIds.filter((peerId) => peerId !== riderId))];
    if (uniquePeerIds.length === 0) return [];
    await ensureMigrated();
    const { rows } = await getPool().query<{ peer_id: string }>(
      `SELECT CASE WHEN rider_id = $1 THEN blocked_rider_id ELSE rider_id END AS peer_id
       FROM rider_blocks
       WHERE (rider_id = $1 AND blocked_rider_id = ANY($2::text[]))
          OR (blocked_rider_id = $1 AND rider_id = ANY($2::text[]))`,
      [riderId, uniquePeerIds],
    );
    const blocked = new Set(rows.map((row) => row.peer_id));
    return uniquePeerIds.filter((peerId) => !blocked.has(peerId));
  }

  async report(reporterId: string, reportedRiderId: string, reason: ReportReason, details: string): Promise<SafetyReport> {
    await ensureMigrated();
    const report: SafetyReport = { id: randomUUID(), reporterId, reportedRiderId, reason, details, createdAt: Date.now() };
    await getPool().query(
      'INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [report.id, report.reporterId, report.reportedRiderId, report.reason, report.details, report.createdAt]
    );
    return report;
  }

  /** The moderation queue: oldest open reports first by default, so reports
   * are handled in the order they arrived. */
  async listReports(status: ReportStatus = 'open', limit = 50,
    { excludeHiddenSocial = false }: { excludeHiddenSocial?: boolean } = {},
  ): Promise<QueuedSafetyReport[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<QueuedReportRow>(
      `SELECT report.id, report.reporter_id, report.reported_rider_id, report.reason, report.details,
              report.created_at, report.status, report.resolved_at, report.resolved_by,
              (SELECT count(*) FROM safety_reports other WHERE other.reported_rider_id = report.reported_rider_id)
                AS reports_against_rider,
              COALESCE(u.suspended_at IS NOT NULL, FALSE) AS reported_rider_suspended,
              u.suspended_until AS reported_rider_suspended_until,
              (EXTRACT(EPOCH FROM u.created_at) * 1000)::bigint AS reported_rider_joined_at,
              (u.email_verified_at IS NOT NULL) AS reported_rider_verified,
              (SELECT count(*) FROM moderation_actions a
                WHERE a.target_rider_id = report.reported_rider_id AND a.action = 'suspend') AS prior_suspensions,
              (SELECT count(*) FROM rider_staff_notes n WHERE n.rider_id = report.reported_rider_id) AS staff_notes,
              (SELECT count(*) FROM safety_reports mine WHERE mine.reporter_id = report.reporter_id) AS reporter_reports,
              (SELECT count(*) FROM safety_reports mine
                WHERE mine.reporter_id = report.reporter_id AND mine.status = 'dismissed') AS reporter_dismissed,
              CASE WHEN report.claimed_at > $3 THEN report.claimed_by END AS claimed_by,
              CASE WHEN report.claimed_at > $3 THEN report.claimed_at END AS claimed_at,
              report.assigned_to, report.assigned_at
       FROM safety_reports report
       LEFT JOIN users u ON u.id = report.reported_rider_id
       WHERE report.status = $1
         AND (NOT $4::boolean OR NOT EXISTS (
           SELECT 1 FROM social_posts p
           WHERE p.id = report.source_post_id AND p.hidden_at IS NOT NULL
         ))
       ORDER BY report.created_at ${status === 'open' ? 'ASC' : 'DESC'}, report.id
       LIMIT $2`,
      [status, limit, Date.now() - REPORT_CLAIM_TTL_MS, excludeHiddenSocial],
    );
    return rows.map(mapQueuedReport);
  }


  /** Exact moderator-only record lookup, independent of bounded queue order.
   * Includes current status/claim so stale inbox entries are never guessed
   * to have been resolved or moved.
   */
  async reportById(reportId: string): Promise<QueuedSafetyReport | null> {
    await ensureMigrated();
    const { rows } = await getPool().query<QueuedReportRow>(
      `SELECT report.id, report.reporter_id, report.reported_rider_id, report.reason, report.details,
              report.created_at, report.status, report.resolved_at, report.resolved_by,
              (SELECT count(*) FROM safety_reports other WHERE other.reported_rider_id = report.reported_rider_id)
                AS reports_against_rider,
              COALESCE(u.suspended_at IS NOT NULL, FALSE) AS reported_rider_suspended,
              u.suspended_until AS reported_rider_suspended_until,
              (EXTRACT(EPOCH FROM u.created_at) * 1000)::bigint AS reported_rider_joined_at,
              (u.email_verified_at IS NOT NULL) AS reported_rider_verified,
              (SELECT count(*) FROM moderation_actions a
                WHERE a.target_rider_id = report.reported_rider_id AND a.action = 'suspend') AS prior_suspensions,
              (SELECT count(*) FROM rider_staff_notes n WHERE n.rider_id = report.reported_rider_id) AS staff_notes,
              (SELECT count(*) FROM safety_reports mine WHERE mine.reporter_id = report.reporter_id) AS reporter_reports,
              (SELECT count(*) FROM safety_reports mine
                WHERE mine.reporter_id = report.reporter_id AND mine.status = 'dismissed') AS reporter_dismissed,
              CASE WHEN report.claimed_at > $2 THEN report.claimed_by END AS claimed_by,
              CASE WHEN report.claimed_at > $2 THEN report.claimed_at END AS claimed_at,
              report.assigned_to, report.assigned_at
       FROM safety_reports report
       LEFT JOIN users u ON u.id = report.reported_rider_id
       WHERE report.id = $1 LIMIT 1`,
      [reportId, Date.now() - REPORT_CLAIM_TTL_MS],
    );
    return rows[0] ? mapQueuedReport(rows[0]) : null;
  }

  /**
   * A moderator takes a report so others see it's being handled, or lets it
   * go. A claim lapses after REPORT_CLAIM_TTL_MS; anyone may take a lapsed one.
   */
  async claimReport(reportId: string, staffId: string, release: boolean, now = Date.now()): Promise<ClaimResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ status: ReportStatus; claimed_by: string | null; claimed_at: string | null }>(
        'SELECT status, claimed_by, claimed_at FROM safety_reports WHERE id = $1 FOR UPDATE',
        [reportId],
      );
      const report = rows[0];
      if (!report) return { ok: false, error: 'not_found' };
      if (report.status !== 'open') return { ok: false, error: 'already_resolved' };
      const fresh = report.claimed_by !== null && Number(report.claimed_at) > now - REPORT_CLAIM_TTL_MS;
      if (fresh && report.claimed_by !== staffId) return { ok: false, error: 'claimed_by_other', claimedBy: report.claimed_by! };
      if (release) {
        await client.query('UPDATE safety_reports SET claimed_by = NULL, claimed_at = NULL WHERE id = $1', [reportId]);
        return { ok: true, claimedBy: null, claimedAt: null };
      }
      await client.query('UPDATE safety_reports SET claimed_by = $2, claimed_at = $3 WHERE id = $1', [reportId, staffId, now]);
      return { ok: true, claimedBy: staffId, claimedAt: now };
    });
  }


  /**
   * An explicit, durable owner for a rider safety report. Assignment is
   * coordination metadata, not an authorisation bypass or proof of guilt.
   * The report row lock serialises concurrent assignments and resolutions.
   */
  async assignReport(
    reportId: string, actorId: string, assigneeId: string | null,
    note: string, canOverride: boolean, now = Date.now(),
  ): Promise<AssignmentResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      // Lock the prospective owner before the case row. Staff-role changes
      // lock the user before releasing assigned cases, so the lock order
      // cannot deadlock with an administrator revoking that role.
      if (assigneeId !== null) {
        const { rows } = await client.query<{ eligible: boolean }>(
          `SELECT (u.is_admin OR s.role = 'moderator') AND u.suspended_at IS NULL AS eligible
           FROM users u LEFT JOIN staff_roles s ON s.rider_id = u.id
           WHERE u.id = $1 FOR UPDATE OF u`, [assigneeId],
        );
        if (!rows[0]?.eligible) return { ok: false, error: 'invalid_assignee' };
      }
      const found = await client.query<{ status: ReportStatus; assigned_to: string | null }>(
        'SELECT status, assigned_to FROM safety_reports WHERE id = $1 FOR UPDATE', [reportId],
      );
      const report = found.rows[0];
      if (!report) return { ok: false, error: 'not_found' };
      if (report.status !== 'open') return { ok: false, error: 'already_resolved' };
      const previous = report.assigned_to;
      if (!canOverride && (previous !== null && previous !== actorId ||
        assigneeId !== null && assigneeId !== actorId)) {
        return { ok: false, error: 'assigned_to_other' };
      }
      if (previous === assigneeId) return { ok: false, error: 'unchanged' };
      const at = assigneeId === null ? null : now;
      await client.query(
        'UPDATE safety_reports SET assigned_to = $2, assigned_at = $3 WHERE id = $1',
        [reportId, assigneeId, at],
      );
      const eventType = assigneeId === null ? 'released' : previous === null ? 'assigned' : 'transferred';
      const event: ReportAssignmentEvent = {
        id: randomUUID(), reportId, actorId, previousAssignee: previous,
        assigneeId, event: eventType, note, createdAt: now,
      };
      await client.query(
        `INSERT INTO safety_report_assignment_events
          (id, report_id, actor_id, previous_assignee, assignee_id, event, note, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [event.id, reportId, actorId, previous, assigneeId, event.event, note, now],
      );
      return { ok: true, assignedTo: assigneeId, assignedAt: at, event };
    });
  }

  /** Read the latest ownership changes for exactly one case, in audit order. */
  async assignmentHistory(reportId: string, limit = 50): Promise<ReportAssignmentEvent[] | null> {
    await ensureMigrated();
    const pool = getPool();
    const exists = await pool.query('SELECT 1 FROM safety_reports WHERE id = $1', [reportId]);
    if (!exists.rowCount) return null;
    const { rows } = await pool.query<{
      id: string; report_id: string; actor_id: string; previous_assignee: string | null;
      assignee_id: string | null; event: ReportAssignmentEvent['event']; note: string; created_at: number | string;
    }>(
      `SELECT id, report_id, actor_id, previous_assignee, assignee_id, event, note, created_at
       FROM safety_report_assignment_events
       WHERE report_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
      [reportId, Math.min(Math.max(limit, 1), 100)],
    );
    return rows.map((r) => ({
      id: r.id, reportId: r.report_id, actorId: r.actor_id,
      previousAssignee: r.previous_assignee, assigneeId: r.assignee_id,
      event: r.event, note: r.note, createdAt: Number(r.created_at),
    }));
  }

  /**
   * Suspends a rider in the same transaction as the caller's change: sign-in
   * refused, every session and notification device removed. `until` makes it
   * end on its own (liftExpiredSuspensions). Null when allowed.
   */
  private async applySuspension(client: PoolClient, riderId: string, moderatorId: string, now: number, until: number | null): Promise<'not_found' | 'forbidden_target' | null> {
    const target = await client.query<{ is_admin: boolean }>('SELECT is_admin FROM users WHERE id = $1 FOR UPDATE', [riderId]);
    if (!target.rows[0]) return 'not_found';
    if (riderId === moderatorId || target.rows[0].is_admin === true) return 'forbidden_target';
    await client.query(
      'UPDATE users SET suspended_at = COALESCE(suspended_at, $2), suspended_until = $3 WHERE id = $1',
      [riderId, now, until],
    );
    await client.query('DELETE FROM account_sessions WHERE user_id = $1', [riderId]);
    await client.query('DELETE FROM push_subscriptions WHERE rider_id = $1', [riderId]);
    return null;
  }

  /** Suspends a rider without a report (what staff saw elsewhere), closing open reports against them. */
  async suspendRider(riderId: string, moderatorId: string, note: string, until: number | null, now = Date.now(), details?: RiderDecisionDetails): Promise<SuspendResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const current = await client.query<{ suspended_at: string | null }>('SELECT suspended_at FROM users WHERE id = $1 FOR UPDATE', [riderId]);
      if (current.rows[0] && current.rows[0].suspended_at !== null) return { ok: false, error: 'already_suspended' };
      const refused = await this.applySuspension(client, riderId, moderatorId, now, until);
      if (refused) return { ok: false, error: refused };
      const resolved = await client.query<{ id: string }>(
        `UPDATE safety_reports SET status = 'actioned', resolved_at = $2, resolved_by = $3
         WHERE status = 'open' AND reported_rider_id = $1 RETURNING id`,
        [riderId, now, moderatorId],
      );
      const action = await this.recordAction(client, moderatorId, riderId, null, 'suspend', suspensionNote(note, until), now);
      await recordRestrictionNotice(client, { riderId, actionId: action.id, kind: 'account_suspended',
        scope: 'account', source: 'staff', until, now, details, category: 'OTHER_VIOLATION_TC' });
      await recordReporterOutcomes(client, resolved.rows.map((row) => row.id), action.id, 'action_taken', now);
      return { ok: true, action, resolvedReportIds: resolved.rows.map((row) => row.id).sort() };
    });
  }

  /** Ends timed suspensions that have run out; each is recorded as an unsuspension by the system. */
  async liftExpiredSuspensions(now = Date.now()): Promise<string[]> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `UPDATE users SET suspended_at = NULL, suspended_until = NULL, active_suspension_notice_id = NULL
         WHERE suspended_until IS NOT NULL AND suspended_until <= $1 RETURNING id`,
        [now],
      );
      for (const row of rows) await this.recordAction(client, SYSTEM_ACTOR, row.id, null, 'unsuspend', 'Timed suspension ended', now);
      return rows.map((row) => row.id).sort();
    });
  }

  /** Signs a rider out on every device (a lost phone, a shared account), with the reason. */
  async signOutEverywhere(riderId: string, staffId: string, note: string, now = Date.now()): Promise<{ ok: true; action: ModerationAction; sessions: number } | { ok: false; error: 'not_found' }> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const exists = await client.query('SELECT 1 FROM users WHERE id = $1', [riderId]);
      if (!exists.rowCount) return { ok: false, error: 'not_found' };
      const removed = await client.query('DELETE FROM account_sessions WHERE user_id = $1', [riderId]);
      await client.query('DELETE FROM push_subscriptions WHERE rider_id = $1', [riderId]);
      const action = await this.recordAction(client, staffId, riderId, null, 'sign_out_everywhere', note, now);
      return { ok: true, action, sessions: removed.rowCount ?? 0 };
    });
  }

  /** Records that staff sent a rider a password reset email. */
  /** An admin switches off a colleague's two-step sign-in. Removing it, the
   * security event and the audit entry commit together, so a reset is never
   * left unrecorded. Null when the colleague had no two-step sign-in. */
  async resetStaffMfa(riderId: string, adminId: string, note: string, now = Date.now()): Promise<ModerationAction | null> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rowCount } = await client.query('DELETE FROM staff_mfa WHERE rider_id = $1', [riderId]);
      if (!rowCount) return null;
      await client.query(
        "INSERT INTO security_events (rider_id, event, session_id, device, created_at) VALUES ($1, 'mfa_reset', NULL, NULL, $2)",
        [riderId, now],
      );
      return this.recordAction(client, adminId, riderId, null, 'staff_mfa_reset', note, now);
    });
  }

  /** A staff push to riders; the sender is the target, the note says why. */
  async recordPushBroadcast(staffId: string, note: string, now = Date.now()): Promise<ModerationAction> {
    await ensureMigrated();
    return withTransaction((client) => this.recordAction(client, staffId, staffId, null, 'push_broadcast', note, now));
  }

  async recordPasswordResetSent(riderId: string, staffId: string, note: string, now = Date.now()): Promise<ModerationAction> {
    await ensureMigrated();
    return withTransaction((client) => this.recordAction(client, staffId, riderId, null, 'password_reset_sent', note, now));
  }

  /** Reports about a rider, and by them, newest first. */
  async reportsForRider(riderId: string, limit = 50): Promise<{ against: SafetyReportSummary[]; filed: SafetyReportSummary[] }> {
    await ensureMigrated();
    const query = (column: 'reported_rider_id' | 'reporter_id') => getPool().query<{ id: string; reporter_id: string; reported_rider_id: string; reason: ReportReason; details: string; created_at: string; status: ReportStatus; resolved_at: string | null; resolved_by: string | null }>(
      `SELECT id, reporter_id, reported_rider_id, reason, details, created_at, status, resolved_at, resolved_by
       FROM safety_reports WHERE ${column} = $1 ORDER BY created_at DESC, id LIMIT $2`,
      [riderId, limit],
    );
    const shape = (row: { id: string; reporter_id: string; reported_rider_id: string; reason: ReportReason; details: string; created_at: string; status: ReportStatus; resolved_at: string | null; resolved_by: string | null }): SafetyReportSummary => ({
      id: row.id, reporterId: row.reporter_id, reportedRiderId: row.reported_rider_id, reason: row.reason, details: row.details,
      createdAt: Number(row.created_at), status: row.status, resolvedAt: row.resolved_at === null ? null : Number(row.resolved_at), resolvedBy: row.resolved_by,
    });
    const [against, filed] = await Promise.all([query('reported_rider_id'), query('reporter_id')]);
    return { against: against.rows.map(shape), filed: filed.rows.map(shape) };
  }

  /**
   * Resolves an open report. `suspend` also suspends the reported rider
   * (sign-in refused, every session revoked) and closes every other open
   * report against them as actioned. Moderators cannot act on themselves or
   * on another admin. The decision is recorded in the audit log in the same
   * transaction.
   */
  async resolveReport(
    reportId: string,
    moderatorId: string,
    resolution: ReportResolution,
    note: string,
    now = Date.now(),
    suspendUntil: number | null = null,
    details?: RiderDecisionDetails,
  ): Promise<ResolveReportResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ reported_rider_id: string; status: ReportStatus; reason: ReportReason }>(
        'SELECT reported_rider_id, status, reason FROM safety_reports WHERE id = $1 FOR UPDATE',
        [reportId],
      );
      const report = rows[0];
      if (!report) {
        return { ok: false, error: 'not_found' };
      }
      if (report.status !== 'open') {
        return { ok: false, error: 'already_resolved' };
      }
      const targetRiderId = report.reported_rider_id;
      if (resolution === 'suspend') {
        const refused = await this.applySuspension(client, targetRiderId, moderatorId, now, suspendUntil);
        // A guest rider with no account row can still be reported; there is nothing to sign out.
        if (refused === 'forbidden_target') return { ok: false, error: 'forbidden_target' };
      }
      const resolved = await client.query<{ id: string }>(
        resolution === 'suspend'
          ? `UPDATE safety_reports SET status = 'actioned', resolved_at = $2, resolved_by = $3
             WHERE status = 'open' AND (id = $1 OR reported_rider_id = $4) RETURNING id`
          : `UPDATE safety_reports SET status = 'dismissed', resolved_at = $2, resolved_by = $3
             WHERE id = $1 RETURNING id`,
        resolution === 'suspend' ? [reportId, now, moderatorId, targetRiderId] : [reportId, now, moderatorId],
      );
      const action = await this.recordAction(client, moderatorId, targetRiderId, reportId, resolution, resolution === 'suspend' ? suspensionNote(note, suspendUntil) : note, now);
      if (resolution === 'suspend') {
        await recordRestrictionNotice(client, { riderId: targetRiderId, actionId: action.id,
          kind: 'account_suspended', scope: 'account', source: 'report', until: suspendUntil,
          now, details, category: REASON_CATEGORY[report.reason] });
      }
      await recordReporterOutcomes(client, resolved.rows.map((row) => row.id), action.id,
        resolution === 'suspend' ? 'action_taken' : 'no_action', now);
      return { ok: true, action, resolvedReportIds: resolved.rows.map((row) => row.id).sort() };
    });
  }

  async unsuspend(riderId: string, moderatorId: string, note: string, now = Date.now()): Promise<UnsuspendResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ suspended_at: string | number | null }>(
        'SELECT suspended_at FROM users WHERE id = $1 FOR UPDATE',
        [riderId],
      );
      if (!rows[0]) {
        return { ok: false, error: 'not_found' };
      }
      if (rows[0].suspended_at === null) {
        return { ok: false, error: 'not_suspended' };
      }
      await client.query('UPDATE users SET suspended_at = NULL, suspended_until = NULL, active_suspension_notice_id = NULL WHERE id = $1', [riderId]);
      const action = await this.recordAction(client, moderatorId, riderId, null, 'unsuspend', note, now);
      await recordRestrictionNotice(client, { riderId, actionId: action.id,
        kind: 'account_reinstated', scope: 'account', source: 'staff', now });
      return { ok: true, action };
    });
  }

  /**
   * Staff mark a rider's email verified, with the reason in the audit log.
   * For riders staff know personally, while verification emails can't be
   * delivered (see LAUNCH_CHECKLIST.md, Resend domain).
   */
  async verifyEmail(riderId: string, moderatorId: string, note: string, now = Date.now()): Promise<VerifyEmailResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ email_verified_at: Date | null }>(
        'SELECT email_verified_at FROM users WHERE id = $1 FOR UPDATE',
        [riderId],
      );
      if (!rows[0]) {
        return { ok: false, error: 'not_found' };
      }
      if (rows[0].email_verified_at !== null) {
        return { ok: false, error: 'already_verified' };
      }
      await client.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [riderId]);
      const action = await this.recordAction(client, moderatorId, riderId, null, 'verify_email', note, now);
      return { ok: true, action };
    });
  }

  /** Everyone with dashboard access: admins first, then by role and name. */
  async listStaff(): Promise<StaffMember[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<{
      id: string; is_admin: boolean; role: GrantableStaffRole | null; display_name: string | null; handle: string | null;
      email: string | null; granted_by: string | null; granted_at: string | null; last_seen_at: string | null;
    }>(
      `SELECT u.id, u.is_admin, s.role, p.display_name, p.handle, u.email, s.granted_by, s.granted_at, act.last_seen_at
       FROM users u
       LEFT JOIN staff_roles s ON s.rider_id = u.id
       LEFT JOIN rider_profiles p ON p.rider_id = u.id
       LEFT JOIN rider_activity act ON act.rider_id = u.id
       WHERE u.is_admin OR s.role IS NOT NULL
       ORDER BY u.is_admin DESC, s.role, lower(coalesce(p.display_name, u.id))`,
    );
    return rows.map((row) => ({
      riderId: row.id,
      role: row.is_admin ? 'admin' : row.role!,
      displayName: row.display_name ?? null,
      handle: row.handle ?? null,
      email: row.email ?? null,
      grantedBy: row.is_admin ? null : row.granted_by,
      grantedAt: row.is_admin || row.granted_at === null ? null : Number(row.granted_at),
      lastSeenAt: row.last_seen_at === null ? null : Number(row.last_seen_at),
    }));
  }


  /** Revoking or downgrading staff access cannot leave open cases owned by
   * an ineligible rider. The caller has locked the affected users row first.
   */
  private async releaseOpenAssignmentsForStaff(
    client: PoolClient, riderId: string, actorId: string, note: string, now: number,
  ): Promise<void> {
    await client.query(
      `WITH released AS (
         UPDATE safety_reports SET assigned_to = NULL, assigned_at = NULL
          WHERE assigned_to = $1 AND status = 'open'
          RETURNING id
       )
       INSERT INTO safety_report_assignment_events
         (id, report_id, actor_id, previous_assignee, assignee_id, event, note, created_at)
       SELECT gen_random_uuid(), id, $2, $1, NULL, 'released', $3, $4 FROM released`,
      [riderId, actorId, `Staff access changed: ${note}`.slice(0, MAX_MODERATION_NOTE_LENGTH), now],
    );
  }

  /** Gives a rider a staff role, or changes it, and records why. */
  async setStaffRole(riderId: string, role: GrantableStaffRole, adminId: string, note: string, now = Date.now()): Promise<StaffChangeResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ is_admin: boolean; suspended: boolean; role: string | null }>(
        `SELECT u.is_admin, u.suspended_at IS NOT NULL AS suspended, s.role
         FROM users u LEFT JOIN staff_roles s ON s.rider_id = u.id WHERE u.id = $1 FOR UPDATE OF u`,
        [riderId],
      );
      const row = rows[0];
      if (!row) return { ok: false, error: 'not_found' };
      if (row.is_admin) return { ok: false, error: 'is_admin' };
      if (row.suspended) return { ok: false, error: 'suspended' };
      if (row.role === role) return { ok: false, error: 'unchanged' };
      await client.query(
        `INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (rider_id) DO UPDATE SET role = EXCLUDED.role, granted_by = EXCLUDED.granted_by, granted_at = EXCLUDED.granted_at`,
        [riderId, role, adminId, now],
      );
      if (row.role === 'moderator' && role !== 'moderator') {
        await this.releaseOpenAssignmentsForStaff(client, riderId, adminId, note, now);
      }
      const change = row.role ? `${row.role} → ${role}` : role;
      const action = await this.recordAction(client, adminId, riderId, null, 'staff_grant', `${change}: ${note}`, now);
      return { ok: true, action };
    });
  }

  /** Takes a rider's staff role away, and records why. Admins are removed in ADMIN_RIDER_IDS and the database, not here. */
  async removeStaffRole(riderId: string, adminId: string, note: string, now = Date.now()): Promise<StaffChangeResult> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ is_admin: boolean }>('SELECT is_admin FROM users WHERE id = $1 FOR UPDATE', [riderId]);
      if (!rows[0]) return { ok: false, error: 'not_found' };
      if (rows[0].is_admin) return { ok: false, error: 'is_admin' };
      const removed = await client.query<{ role: string }>('DELETE FROM staff_roles WHERE rider_id = $1 RETURNING role', [riderId]);
      if (!removed.rows[0]) return { ok: false, error: 'not_staff' };
      await this.releaseOpenAssignmentsForStaff(client, riderId, adminId, note, now);
      const action = await this.recordAction(client, adminId, riderId, null, 'staff_revoke', `${removed.rows[0].role}: ${note}`, now);
      return { ok: true, action };
    });
  }

  /** Records that staff exported a rider's data, and why. */
  /** Logs an admin deleting a rider's account, on the deletion's own transaction. */
  async recordAccountDeletion(client: PoolClient, staffId: string, riderId: string, note: string, now = Date.now()): Promise<ModerationAction> {
    return this.recordAction(client, staffId, riderId, null, 'account_delete', note, now);
  }

  /** Logs a staff data export; `alongside` writes related rows in the same transaction. */
  async recordDataExport(riderId: string, staffId: string, note: string, now = Date.now(),
    alongside?: (client: PoolClient, actionId: string) => Promise<void>): Promise<ModerationAction> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const action = await this.recordAction(client, staffId, riderId, null, 'data_export', note, now);
      await alongside?.(client, action.id);
      return action;
    });
  }

  /** The moderation audit log, newest first, optionally for one rider. */
  async listActions(targetRiderId?: string, limit = 100): Promise<ModerationAction[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<ModerationActionRow>(
      `SELECT id, moderator_id, target_rider_id, report_id, action, note, created_at, content_ref
       FROM moderation_actions
       WHERE $1::text IS NULL OR target_rider_id = $1
       ORDER BY created_at DESC, id
       LIMIT $2`,
      [targetRiderId ?? null, limit],
    );
    return rows.map(toModerationAction);
  }

  private async recordAction(
    client: PoolClient,
    moderatorId: string,
    targetRiderId: string,
    reportId: string | null,
    action: ModerationActionType,
    note: string,
    now: number,
  ): Promise<ModerationAction> {
    const { rows } = await client.query<ModerationActionRow>(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, moderator_id, target_rider_id, report_id, action, note, created_at`,
      [randomUUID(), moderatorId, targetRiderId, reportId, action, note, now],
    );
    return toModerationAction(rows[0]!);
  }

}
