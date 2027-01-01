import { RIDE_CODE_IDLE_TTL_MS } from '@rider-comms/shared';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { MOVEMENT_ANCHOR_WINDOW_MS } from './presenceStore.ts';
import { CLIENT_ERROR_RETENTION_DAYS, epochDay } from './clientErrorStore.ts';
import { MEMBER_INBOX_RETENTION_MS } from './memberInbox.ts';

// Scheduled retention sweep for data that request paths only prune lazily.
// Presence, ride locations and expired hazard reports are otherwise removed
// only when some rider happens to query nearby data, so without this sweep a
// quiet deployment would keep stale coordinates indefinitely. Every window
// here is deliberately far longer than the product's own freshness window
// (30s for presence/ride locations), so the sweep only removes rows the API
// can no longer serve. RETENTION.md documents the full schedule.

/** Public nearby-presence rows older than this are deleted (zone pairs
 * cascade). Presence is ignored by the API after 30 seconds. */
export const PRESENCE_RETENTION_MS = 60 * 60 * 1000;
/** Private-ride coordinates older than this are deleted. The API only serves
 * ride locations updated in the last 30 seconds. */
export const RIDE_LOCATION_RETENTION_MS = 60 * 60 * 1000;
/** Rides (with their members, codes and locations, via cascade) are deleted
 * this long after creation. Rides are short-lived group sessions; a ride
 * still open after this long has been abandoned. */
export const RIDE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Last-fix anchors used by the presence speed gate are deleted once they
 * are older than the window the gate compares against (30 minutes). */
export const MOVEMENT_ANCHOR_RETENTION_MS = MOVEMENT_ANCHOR_WINDOW_MS;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Direct messages are deleted 12 months after they were sent. */
export const DIRECT_MESSAGE_RETENTION_MS = 365 * DAY_MS;
/** Sign-in and security events (the rider's device history) are kept 90 days. */
export const SECURITY_EVENT_RETENTION_MS = 90 * DAY_MS;
/** A push address the app hasn't re-registered for this long is dropped.
 * The apps re-register at every launch, so only abandoned devices go. */
export const PUSH_SUBSCRIPTION_IDLE_MS = 60 * DAY_MS;
/** Closed safety reports, and moderation decisions, are kept this long
 * after closure (or after the decision), even if the rider deletes their
 * account. Open reports stay until a moderator closes them. */
export const MODERATION_RECORD_RETENTION_MS = 2 * 365 * DAY_MS;

/** The job name the sweep records its last run under. */
export const RETENTION_SWEEP_JOB = 'retention_sweep';

export interface RetentionSweepCounts {
  presence: number;
  movementAnchors: number;
  rideLocations: number;
  rideCodes: number;
  rides: number;
  /** Rides ended because nobody used them for RIDE_CODE_IDLE_TTL_MS. */
  idleRides: number;
  hazardReports: number;
  /** App crash report groups not seen for CLIENT_ERROR_RETENTION_DAYS. */
  clientErrorGroups: number;
  directMessages: number;
  /** Read markers for conversations that no longer have any messages. */
  messageReadMarkers: number;
  securityEvents: number;
  privateDeviceChallenges: number;
  privateDeviceDirectoryChallenges: number;
  privateKeyPackageChallenges: number;
  privateKeyPackageReservations: number;
  privateKeyPackageDigests: number;
  privateMlsGroupChallenges: number;
  privateMlsEpochPlans: number;
  privateMlsClaimReceipts: number;
  privateMlsCandidates: number;
  privateMlsCandidateChallenges: number;
  privateMlsAcceptedTransitions: number;
  privateMlsPromotionChallenges: number;
  privateMlsReceiptChallenges: number;
  privateNativeOpenChallenges: number;
  privateCommittedScopeChallenges: number;
  pushSubscriptions: number;
  safetyReports: number;
  moderationActions: number;
  supportCases: number;
  memberInboxItems: number;
}

export interface RetentionSweepStatus {
  lastSuccessAt: number | null;
  lastCounts: Partial<RetentionSweepCounts> | null;
  lastFailureAt: number | null;
}

export class RetentionStore {
  async sweep(now = Date.now()): Promise<RetentionSweepCounts> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const presence = await client.query(
        'DELETE FROM rider_presence WHERE updated_at < $1',
        [now - PRESENCE_RETENTION_MS],
      );
      const movementAnchors = await client.query(
        'DELETE FROM presence_movement_anchors WHERE recorded_at < $1',
        [now - MOVEMENT_ANCHOR_RETENTION_MS],
      );
      const rideLocations = await client.query(
        'DELETE FROM ride_locations WHERE updated_at < $1',
        [now - RIDE_LOCATION_RETENTION_MS],
      );
      const rideCodes = await client.query('DELETE FROM ride_codes WHERE expires_at <= $1', [now]);
      const rides = await client.query('DELETE FROM rides WHERE created_at < $1', [now - RIDE_RETENTION_MS]);
      // A ride in use keeps its invite code sliding forward (rideStore), so
      // a ride with no live code left has been idle for 12 hours: end it,
      // rather than leaving it on members' screens until the 30-day sweep.
      const idleRides = await client.query(
        `DELETE FROM rides ride WHERE ride.created_at < $1
         AND NOT EXISTS (SELECT 1 FROM ride_codes code WHERE code.ride_id = ride.id AND code.expires_at > $2)`,
        [now - RIDE_CODE_IDLE_TTL_MS, now],
      );
      // Votes cascade with their report (hazard_report_votes_report_fk).
      const hazardReports = await client.query('DELETE FROM hazard_reports WHERE expires_at <= $1', [now]);
      // Daily counts older than the window go first; a group whose last
      // report is that old goes with whatever counts it had left.
      await client.query('DELETE FROM client_error_daily WHERE day < $1', [epochDay(now) - CLIENT_ERROR_RETENTION_DAYS]);
      const clientErrorGroups = await client.query(
        'DELETE FROM client_error_groups WHERE last_seen < $1',
        [now - CLIENT_ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000],
      );
      const directMessages = await client.query(
        'DELETE FROM direct_messages WHERE created_at < $1',
        [now - DIRECT_MESSAGE_RETENTION_MS],
      );
      // A read marker only matters while its conversation has messages.
      // Recently touched markers stay, so a marker written just before a
      // conversation's first message is never removed under it.
      const messageReadMarkers = await client.query(
        `DELETE FROM direct_message_reads marker WHERE marker.updated_at < $1
         AND NOT EXISTS (SELECT 1 FROM direct_messages message WHERE message.conversation_key = marker.conversation_key)`,
        [now - DIRECT_MESSAGE_RETENTION_MS],
      );
      const securityEvents = await client.query(
        'DELETE FROM security_events WHERE created_at < $1',
        [now - SECURITY_EVENT_RETENTION_MS],
      );
      // The two-minute challenge is already unusable after expiry. The
      // scheduled sweep removes its row; identity tombstones are not swept.
      const privateDeviceChallenges = await client.query(
        'DELETE FROM private_device_challenges WHERE expires_at <= $1',
        [new Date(now)],
      );
      const privateDeviceDirectoryChallenges = await client.query(
        'DELETE FROM private_device_directory_challenges WHERE expires_at <= $1',
        [new Date(now)],
      );
      const privateKeyPackageChallenges = await client.query(
        'DELETE FROM private_key_package_challenges WHERE expires_at <= $1',[new Date(now)]);
      const privateKeyPackageReservations = await client.query(
        'DELETE FROM private_key_package_reservations WHERE expires_at <= $1',[new Date(now)]);
      const privateMlsAcceptedTransitions=await client.query('DELETE FROM private_mls_accepted_transitions WHERE expires_at<=$1',[new Date(now)]);
      const privateMlsPromotionChallenges=await client.query('DELETE FROM private_mls_promotion_challenges WHERE expires_at<=$1',[new Date(now)]);
      const privateCommittedScopeChallenges=await client.query('DELETE FROM private_committed_scope_challenges WHERE expires_at<=$1',[new Date(now)]);
      const privateNativeOpenChallenges=await client.query('DELETE FROM private_native_open_challenges WHERE expires_at<=$1',[new Date(now)]);
      const privateMlsReceiptChallenges=await client.query('DELETE FROM private_mls_receipt_challenges WHERE expires_at<=$1',[new Date(now)]);
      const privateMlsCandidates=await client.query('DELETE FROM private_mls_candidates WHERE expires_at<=$1',[new Date(now)]);
      const privateMlsCandidateChallenges=await client.query('DELETE FROM private_mls_candidate_challenges WHERE expires_at<=$1',[new Date(now)]);
      const privateMlsClaimReceipts=await client.query('DELETE FROM private_mls_claim_receipts WHERE expires_at<=$1',[new Date(now)]);
      // Unlinked public-byte digest only, retained until its cryptographic
      // lifetime plus skew has expired, to reject replay after payload deletion.
      const privateKeyPackageDigests = await client.query(
        'DELETE FROM private_key_package_digests WHERE forget_at <= $1',[new Date(now)]);
      const privateMlsGroupChallenges=await client.query('DELETE FROM private_mls_group_challenges WHERE expires_at<=$1',[new Date(now)]);
      const privateMlsEpochPlans=await client.query(`DELETE FROM private_mls_epoch_plans p WHERE p.expires_at<=$1 OR NOT EXISTS
        (SELECT 1 FROM account_sessions s WHERE s.token_hash=p.sponsor_session_hash AND s.expires_at>$1)`,[new Date(now)]);
      const pushSubscriptions = await client.query(
        'DELETE FROM push_subscriptions WHERE updated_at < $1',
        [now - PUSH_SUBSCRIPTION_IDLE_MS],
      );
      // The credential is no longer accepted at its expiry even if the sweeper hasn't run yet.
      await client.query('DELETE FROM decision_appeal_tokens WHERE expires_at <= $1', [now]);
      // Assignment history cascades with its report.
      const safetyReports = await client.query(
        "DELETE FROM safety_reports WHERE status <> 'open' AND resolved_at < $1",
        [now - MODERATION_RECORD_RETENTION_MS],
      );
      const moderationActions = await client.query(
        'DELETE FROM moderation_actions WHERE created_at < $1',
        [now - MODERATION_RECORD_RETENTION_MS],
      );
      // Closed support cases (and their history, by foreign key) after 2 years.
      const supportCases = await client.query(
        "DELETE FROM company_cases WHERE status IN ('resolved', 'closed') AND updated_at < $1",
        [now - MODERATION_RECORD_RETENTION_MS],
      );
      const memberInboxItems = await client.query(
        'DELETE FROM member_inbox_items WHERE LEAST(ended_at, ends_at) < $1', [now - MEMBER_INBOX_RETENTION_MS],
      );
      const counts: RetentionSweepCounts = {
        presence: presence.rowCount ?? 0,
        movementAnchors: movementAnchors.rowCount ?? 0,
        rideLocations: rideLocations.rowCount ?? 0,
        rideCodes: rideCodes.rowCount ?? 0,
        rides: rides.rowCount ?? 0,
        idleRides: idleRides.rowCount ?? 0,
        hazardReports: hazardReports.rowCount ?? 0,
        clientErrorGroups: clientErrorGroups.rowCount ?? 0,
        directMessages: directMessages.rowCount ?? 0,
        messageReadMarkers: messageReadMarkers.rowCount ?? 0,
        securityEvents: securityEvents.rowCount ?? 0,
        privateDeviceChallenges: privateDeviceChallenges.rowCount ?? 0,
        privateDeviceDirectoryChallenges: privateDeviceDirectoryChallenges.rowCount ?? 0,
        privateKeyPackageChallenges: privateKeyPackageChallenges.rowCount ?? 0,
        privateKeyPackageReservations: privateKeyPackageReservations.rowCount ?? 0,
        privateKeyPackageDigests: privateKeyPackageDigests.rowCount ?? 0,
        privateMlsGroupChallenges: privateMlsGroupChallenges.rowCount ?? 0,
        privateMlsEpochPlans: privateMlsEpochPlans.rowCount ?? 0,
        privateMlsClaimReceipts: privateMlsClaimReceipts.rowCount ?? 0,
        privateMlsCandidates: privateMlsCandidates.rowCount ?? 0,
        privateMlsCandidateChallenges: privateMlsCandidateChallenges.rowCount ?? 0,
        privateMlsAcceptedTransitions: privateMlsAcceptedTransitions.rowCount ?? 0,
        privateMlsPromotionChallenges: privateMlsPromotionChallenges.rowCount ?? 0,
        privateMlsReceiptChallenges: privateMlsReceiptChallenges.rowCount ?? 0,
        privateNativeOpenChallenges: privateNativeOpenChallenges.rowCount ?? 0,
        privateCommittedScopeChallenges: privateCommittedScopeChallenges.rowCount ?? 0,
        pushSubscriptions: pushSubscriptions.rowCount ?? 0,
        safetyReports: safetyReports.rowCount ?? 0,
        moderationActions: moderationActions.rowCount ?? 0,
        supportCases: supportCases.rowCount ?? 0,
        memberInboxItems: memberInboxItems.rowCount ?? 0,
      };
      // Recorded in the same transaction, so a recorded success always
      // means these deletes committed.
      await client.query(
        `INSERT INTO retention_sweep_status (job, last_success_at, last_counts) VALUES ($1, $2, $3)
         ON CONFLICT (job) DO UPDATE SET last_success_at = EXCLUDED.last_success_at, last_counts = EXCLUDED.last_counts`,
        [RETENTION_SWEEP_JOB, now, JSON.stringify(counts)],
      );
      return counts;
    });
  }

  /** Notes a failed sweep for the Staff Hub; the sweep itself rolled back. */
  async recordFailure(now = Date.now()): Promise<void> {
    await ensureMigrated();
    await getPool().query(
      `INSERT INTO retention_sweep_status (job, last_failure_at) VALUES ($1, $2)
       ON CONFLICT (job) DO UPDATE SET last_failure_at = EXCLUDED.last_failure_at`,
      [RETENTION_SWEEP_JOB, now],
    );
  }

  async status(): Promise<RetentionSweepStatus> {
    await ensureMigrated();
    const { rows } = await getPool().query<{ last_success_at: string | null; last_counts: Partial<RetentionSweepCounts> | null; last_failure_at: string | null }>(
      'SELECT last_success_at, last_counts, last_failure_at FROM retention_sweep_status WHERE job = $1',
      [RETENTION_SWEEP_JOB],
    );
    const row = rows[0];
    return {
      lastSuccessAt: row?.last_success_at == null ? null : Number(row.last_success_at),
      lastCounts: row?.last_counts ?? null,
      lastFailureAt: row?.last_failure_at == null ? null : Number(row.last_failure_at),
    };
  }
}
