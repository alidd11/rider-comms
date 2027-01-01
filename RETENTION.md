# Data retention schedule

This is the retention schedule the backend enforces today. Every window below
comes from the code named in the last column; if the two disagree, the code is
authoritative and this file must be corrected.

The Staff Hub shows the same schedule on **System → Data & retention**, read
from `backend/src/retentionPolicy.ts`. For each data type it shows how many
records exist, the oldest one, and whether anything is held past its limit
(allowing 2 hours for a late clean-up). It also shows when the 15-minute
sweep last finished, how many records it removed, and whether its last run
failed. Add new data types to `retentionPolicy.ts` as well as here.

Deletion happens in three ways:

- **Scheduled sweeps**: `backend/src/server.ts` runs each cleanup once at
  startup and then on a timer (auth records hourly; rate-limit events every
  15 minutes; social activity/events hourly; the retention sweep in
  `backend/src/retentionStore.ts` every 15 minutes). Each run logs a structured
  `*_cleaned` / `retention_sweep_completed` line with row counts, or a
  `*_failed` line on error.
- **Request-path pruning**: some reads also delete stale rows they touch. The
  sweeps above make sure this also happens when nobody is making requests.
- **Account deletion**: `DELETE /auth/me` removes everything tied to the rider
  in one transaction (`backend/src/accountDeletionStore.ts`), whatever the
  schedule below says. The exception is moderation evidence: safety reports
  and moderation decisions about or by the rider stay for their own 2-year
  limit.

## Schedule

| Data | Kept for | Deleted by | Source |
| --- | --- | --- | --- |
| Account (username, email, password hash) | Until the rider deletes their account | Account deletion | `accountDeletionStore.ts` |
| Native CI test accounts (`ci<run><attempt>i`/`a` with the same name `@example.com`) | 3 hours after sign-up, if the CI job's own clean-up step didn't run | CI test-account sweep, every 15 minutes, through account deletion | `CI_TEST_ACCOUNT_MAX_AGE_MS`, `ciTestAccountSweep.ts` |
| Rider profile, avatar, social handles and visibility | Until account deletion | Account deletion | `accountDeletionStore.ts` |
| First group ride / first Nearby session times (dashboard funnel) | Until account deletion | Account deletion (columns on `users`) | `adminStatsStore.ts` |
| Login sessions | 30 days from sign-in, or until logout/revocation | Hourly auth sweep | `ACCOUNT_SESSION_TTL_MS`, `authStore.ts` |
| Email-verification tokens | 24 hours | Hourly auth sweep | `VERIFICATION_TOKEN_TTL_MS`, `authStore.ts` |
| Password-reset tokens | 1 hour | Hourly auth sweep | `PASSWORD_RESET_TOKEN_TTL_MS`, `authStore.ts` |
| Public nearby presence (live coordinates) | Served for 30 s; stored at most 1 hour | 15-minute retention sweep (and on presence updates) | `PresenceStore` 30 s window; `PRESENCE_RETENTION_MS` |
| Last accepted nearby-presence fix (for the 250 mph movement check) | 30 minutes; never served by any endpoint | 15-minute retention sweep; account deletion | `presence_movement_anchors`; `MOVEMENT_ANCHOR_RETENTION_MS` |
| Private-ride coordinates | Served for 30 s; stored at most 1 hour | 15-minute retention sweep (and on ride-location reads), or account deletion | `RIDE_LOCATION_MAX_AGE_MS`; `RIDE_LOCATION_RETENTION_MS` |
| Private-ride join codes | 12 hours | 15-minute retention sweep | `shared/src/rideCode.ts`; `retentionStore.ts` |
| Private rides and membership | Until the host ends the ride, or 30 days after creation | Ride end / 15-minute retention sweep | `RIDE_RETENTION_MS` |
| Recent ride summaries (date, duration, distance, rider count and ride type; no GPS trail or peer IDs) | Latest 10 per account, until replaced or account deletion | Bounded merge; account deletion cascade | `rider_recent_rides`, `recentRideStore.ts` |
| Hazard reports and their votes | 1 hour (police, camera, hidden police, checkpoint), 2 hours (accident), 8 hours (road closure) | 15-minute retention sweep (votes cascade) | `ttlMsForType`, `shared/src/hazards.ts` |
| Friendships and friend requests | Until removed/cancelled or account deletion | User action / account deletion | `friendStore.ts` |
| Direct messages | 12 months after sending, or account deletion of either participant | 15-minute retention sweep; account deletion | `DIRECT_MESSAGE_RETENTION_MS`, `retentionStore.ts` |
| Message read markers | While their conversation has messages; markers for emptied conversations go after 12 months | 15-minute retention sweep; account deletion | `retentionStore.ts` |
| Sign-in and security history (device name, sign-in times, events) | 90 days | 15-minute retention sweep; account deletion | `SECURITY_EVENT_RETENTION_MS`, `retentionStore.ts` |
| Push notification addresses | Until the rider turns notifications off or signs out on that device, or 60 days without the app re-registering it (the apps do at every launch) | User action; sign-in clean-up; 15-minute retention sweep; account deletion | `PUSH_SUBSCRIPTION_IDLE_MS`, `retentionStore.ts` |
| Rider decision notices and appeal linkage | At most as long as their underlying moderation decision; rider inbox copies are deleted when the rider account is deleted | Foreign-key cascade | `decisionNoticeStore.ts`, `retentionStore.ts` |
| Suspended rider appeal credential (hash only) | Valid for 15 minutes; removed at the next retention sweep or when its notice is removed | 15-minute retention sweep / foreign-key cascade | `decisionNoticeStore.ts`, `retentionStore.ts` |
| Second reviews of moderation decisions (agree or disagree, with a note) | As long as the decision they review: 2 years | Deleted with the decision (foreign key), by the 15-minute retention sweep | `decisionReviews.ts`, `retentionStore.ts` |
| Support, appeal, privacy and incident cases, with their notes | While open, then 2 years after closing (last update); kept after account deletion, with the rider link removed | 15-minute retention sweep (history by foreign key) | `retentionStore.ts` |
| Internal staff notes about a rider (in a formal access-request copy) | Until account deletion | Account deletion | `accountDeletionStore.ts` |
| What was removed from a data access request copy, and the exemption used | As long as the export's audit-log entry: 2 years | Deleted with the audit-log entry (foreign key), by the 15-minute retention sweep | `accessRequest.ts`, `retentionStore.ts` |
| Subscription records (plan, store purchase reference, renewal date) | Until account deletion | Account deletion | `accountDeletionStore.ts` |
| Capped group-ride hosting allowance (month and count only) | The latest recorded hosting month and count remain on the profile until replaced by the next successful host on a capped plan in a later month, or account deletion. An older month is not counted toward the current allowance. | Replaced on first successful host on a capped plan in a new month; removed with the profile on account deletion | `free_ride_host_month`, `free_ride_hosts_used`, `rideStore.ts`, `accountDeletionStore.ts` |
| Apple sign-in link (Apple user ID, refresh token) | Until account deletion; the token is then revoked with Apple | Account deletion; Apple revocation worker | `apple*` stores |
| Hideouts | Until deleted by their creator or account deletion | User action / account deletion | `hideoutStore.ts` |
| Social realtime events | 7 days | Hourly social sweep | `SOCIAL_EVENT_RETENTION_MS` |
| Social "last seen" activity | 30 days | Hourly social sweep | `SOCIAL_ACTIVITY_RETENTION_MS` |
| Blocks | Until unblocked or account deletion | User action / account deletion | `moderationStore.ts` |
| Safety reports (moderation evidence, with review status and assignment history) | While open; then 2 years after closure. Kept after either rider deletes their account | 15-minute retention sweep | `MODERATION_RECORD_RETENTION_MS`, `retentionStore.ts` |
| Moderation audit log (decisions, notes, moderator ID) | 2 years after the decision. Kept after the rider deletes their account | 15-minute retention sweep | `MODERATION_RECORD_RETENTION_MS`, `retentionStore.ts`, `MODERATION.md` |
| Scenic routes submitted by a rider | Until deleted or account deletion | Account deletion | `scenicRouteStore.ts` |
| Rate-limit counters | The longest policy window (10 minutes) | 15-minute rate-limit sweeps | `rateLimitStore.ts`, `socialRateLimitStore.ts` |
| Directions route cache | 5 minutes, in process memory only | Cache TTL / process restart | `directionsCache.ts` |
| Place search results | Not stored server-side (Google Places terms) | n/a | `placesProvider.ts` |
| HTTP request logs | Per the hosting provider's log retention | Hosting provider | Structured logs from `server.ts` |
| Crash reports from the apps (error message, stack trace, platform, app version, where it happened) | Per the hosting provider's log retention | Hosting provider | `backend/src/clientErrors.ts` |
| Crash report counts for the Staff Hub (the same fields, grouped by kind, with daily counts and the latest stack trace; no rider id or IP address) | 30 days after a kind was last reported; at most 2,000 kinds | 15-minute retention sweep | `CLIENT_ERROR_RETENTION_DAYS`, `clientErrorStore.ts` |
| Daily dashboard metrics (date, metric name, count; no rider identifiers) | Kept indefinitely | n/a | `daily_metrics`, `adminStatsStore.ts` |
| Error alert emails to staff (error type, short message, time; no stack traces or IP addresses) | In the recipients' mailboxes; batched in server memory for at most 15 minutes first | Recipients | `backend/src/errorAlerts.ts` |

## Staged private-device security retention (not a live feature)

The local coordinated release candidate includes the private-device and MLS
security tables described by `backend/src/retentionPolicy.ts`. These are
preparatory server-side protections, not evidence that private messages or
voice are end-to-end encrypted in the released app. Do not activate the pilot
or publish a revised customer notice until the release and data-owner gates
are complete.

| Data | Validity / retention | Removal |
| --- | --- | --- |
| Private device public identity and revocation records | Until account deletion | Account deletion; revoked identities cannot be re-enrolled |
| Device enrolment/directory, KeyPackage, group, candidate, promotion and recipient-receipt challenges | Up to 2 minutes | Use, replacement, relevant invalidation/sign-out/account deletion, or 15-minute sweep |
| Native core-open and committed-scope challenges | Up to 60 seconds | Use, replacement, relevant invalidation/sign-out/account deletion, or 15-minute sweep |
| Public KeyPackage reservations | Until claim or signed expiry, up to 10 minutes plus 60 seconds skew | Claim, revocation, sign-out, deletion or 15-minute sweep |
| Unlinked public KeyPackage digest | Signed expiry plus 60 seconds | 15-minute sweep |
| Private account access generation; group descriptor and pinned public keys | Until account/scope deletion; friendship invalidation destroys the friend group | Account/scope deletion and friendship invalidation as applicable |
| Staged epoch membership plans | Up to 10 minutes, bounded by active sponsor session | Expiry, revocation, sign-out, scope/account deletion or 15-minute sweep |
| Candidate, claimed public KeyPackage and device proof metadata | Earliest applicable plan, claim, package or sponsor-session expiry | Scope/plan/account/device invalidation, sign-out or 15-minute sweep |
| Accepted ordering metadata and historical public roster | 15-minute receipt-recovery window | Group/account/device deletion or 15-minute sweep |
| Issued random v2 rider ID and destroyed opaque MLS group ID digests | Indefinite non-reuse safeguard | No automatic expiry; retained without an account FK, raw ID, email, profile, timestamp or activity |

The last row is a narrowly scoped security-retention exception, not an anonymous
record or a replacement for account deletion. See
`backend/PRIVATE_ACCOUNT_ID_NONREUSE.md`, `backend/PRIVATE_MLS_GROUP_LEDGER.md`
and `BACKUP_RESTORE.md`. New logical backups explicitly exclude all nine
one-use challenge tables' rows; verification refuses a legacy restore that
contains such rows. Durable digests and accepted metadata are preserved, and
production restore additionally needs freshness reconciliation. No challenge
expiry depends on the sweep for validity: the sweep removes already-expired
rows. See the draft disclosure review in
`legal/PRIVATE_SECURITY_RETENTION_REVIEW.md` before release.

## Decisions

Decided by the owner (December 2026) and enforced by the sweep:

- **Direct messages:** 12 months.
- **Safety reports and moderation decisions:** 2 years after closure, kept
  through account deletion. The records keep the deleted rider's old ID, so
  they show what happened to that account; they can't by themselves link a
  new account to it.
- **Sign-in and security history:** 90 days. **Push addresses:** 60 days
  unused.

Still open:

- **Rider Social** posts, media, follows and their reports are kept until the
  post or account is deleted (`backend/SOCIAL_PILOT.md`); they aren't on the
  Data & retention page yet.
- **Backups** contain retained data (except the staged one-use challenges
  excluded above), including other data later deleted from the live database. The backup retention period (see `BACKUP_RESTORE.md`) must be
  stated in the privacy policy, because deleted accounts persist in backups
  until those backups expire.
- **Hosting logs** include request paths and client addresses. Confirm the
  provider's log retention and state it in the privacy policy.

### BTS Labs website contact form

When enabled, the form creates an unassigned support case with the visitor's
message and **unverified** reply address. It does not link to a Rider Comms
account, send email, or accept attachments. Only support staff and admins can
access the case. The support queue owner must review and close completed/spam
cases promptly; the existing closed support-case retention then applies. Review
the existing retention policy and website privacy notice with the data owner
before enabling public intake.
