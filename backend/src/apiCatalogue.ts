import type { StaffPermission } from './staffRoles.ts';

/**
 * Every HTTP endpoint the backend serves, in one place. It is the source of
 * GET /openapi.json, and tests/apiCatalogue.test.ts fails when a route in
 * src/routes is missing here, so the published contract can't drift from
 * the code. Paths are relative to the API root; each also answers under /v1.
 */
export type Access = 'public' | 'rider' | 'staff' | 'appeal';

export interface Endpoint {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  path: string;
  summary: string;
  tag: string;
  access: Access;
  /** For staff endpoints: the permission it needs (staffRoles.ts). */
  permission?: StaffPermission;
  /** Staff changes also need a recent password re-check. */
  reauth?: boolean;
}

const e = (method: Endpoint['method'], path: string, tag: string, access: Access, summary: string, extra: Partial<Endpoint> = {}): Endpoint =>
  ({ method, path, tag, access, summary, ...extra });

export const API_ENDPOINTS: readonly Endpoint[] = [
  e('GET', '/health', 'Service', 'public', 'The process is running'),
  e('GET', '/ready', 'Service', 'public', 'The database is reachable and migrated'),
  e('GET', '/config', 'Service', 'public', 'Public client configuration, including the oldest phone-app version allowed'),
  e('GET', '/openapi.json', 'Service', 'public', 'This API description'),
  e('POST', '/client-errors', 'Service', 'public', 'Report an app crash or error'),

  e('POST', '/auth/signup', 'Account', 'public', 'Create an account'),
  e('POST', '/support/contact', 'Support', 'public', 'Send a support request from the BTS Labs site; versioned consent and idempotency enable staged public mailbox verification when configured'),
  e('POST', '/support/contact/verify', 'Support', 'public', 'Verify the opaque case-bound public mailbox proof when the feature is enabled'),
  e('POST', '/partners/apply', 'Partners', 'public', 'Apply to sell or advertise on Rider Comms; no account needed, rate-limited per address, reviewed by staff'),
  e('POST', '/auth/login', 'Account', 'public', 'Sign in'),
  e('GET', '/auth/passkeys/availability', 'Account', 'public', 'Whether native rider passkey sign-in is configured'),
  e('POST', '/auth/passkeys/sign-in/challenge', 'Account', 'public', 'Issue an account-agnostic passkey challenge when enabled'),
  e('POST', '/auth/passkeys/sign-in/complete', 'Account', 'public', 'Verify discoverable passkey proof and sign in an eligible rider when enabled'),
  e('GET', '/auth/passkeys', 'Account', 'rider', 'List the signed-in rider’s passkey metadata when enabled'),
  e('POST', '/auth/passkeys/enrol/challenge', 'Account', 'rider', 'Issue a passkey enrollment challenge after recent password confirmation on this session'),
  e('POST', '/auth/passkeys/enrol/complete', 'Account', 'rider', 'Verify and save a passkey after recent password confirmation on this session'),
  e('POST', '/auth/passkeys/remove', 'Account', 'rider', 'Remove a passkey after recent password confirmation on this session'),
  e('GET', '/auth/apple/availability', 'Account', 'public', 'Whether native Sign in with Apple is available'),
  e('POST', '/auth/apple/challenge', 'Account', 'public', 'Issue a short-lived Apple sign-in or signup challenge'),
  e('POST', '/auth/apple/complete', 'Account', 'public', 'Verify Apple authorization and create the Rider Comms session'),
  e('POST', '/auth/apple/step-up/challenge', 'Account', 'rider', 'Issue an Apple identity confirmation challenge bound to the signed-in session'),
  e('POST', '/auth/apple/step-up/complete', 'Account', 'rider', 'Confirm the Apple identity for sensitive account actions on this session'),
  e('GET', '/auth/apple/link/status', 'Account', 'rider', 'Read Apple account linking availability for the signed-in rider and session when enabled'),
  e('POST', '/auth/apple/link/challenge', 'Account', 'rider', 'Issue a short-lived Apple account linking challenge for the recently password-confirmed rider session when enabled'),
  e('POST', '/auth/apple/link/complete', 'Account', 'rider', 'Verify Apple authorization and link it to the existing rider after recent password confirmation when enabled'),
  e('POST', '/auth/apple/notifications', 'Account', 'public', 'Receive a cryptographically verified Sign in with Apple account notification'),
  e('POST', '/auth/staff-login', 'Account', 'public', 'Sign in to the Operations Hub using existing rider credentials; non-staff accounts are refused and any issued token is revoked'),
  e('POST', '/auth/verify-email', 'Account', 'public', 'Verify an email address with its link token'),
  e('POST', '/auth/password-reset/request', 'Account', 'public', 'Email a password reset link'),
  e('POST', '/auth/password-reset/confirm', 'Account', 'public', 'Set a new password with a reset token'),
  e('GET', '/auth/appeals/{noticeId}', 'Account', 'appeal', 'Read this suspension notice with its scoped appeal credential'),
  e('POST', '/auth/appeals/{noticeId}/submit', 'Account', 'appeal', 'Submit an appeal on this suspension with its scoped credential'),
  e('GET', '/account/support/cases', 'Support', 'rider', 'List private support cases explicitly shared with this verified account when enabled'),
  e('GET', '/account/support/cases/{reference}', 'Support', 'rider', 'Read the private case thread explicitly shared with this verified account when enabled'),
  e('POST', '/account/support/cases/{reference}/follow-up', 'Support', 'rider', 'Submit bounded plain text to an open case explicitly shared with this verified account when enabled'),
  e('GET', '/account/decisions', 'Account', 'rider', 'Read your account notices and report outcomes'),
  e('POST', '/account/decisions/{noticeId}/read', 'Account', 'rider', 'Mark your decision notice as read'),
  e('POST', '/account/decisions/{noticeId}/appeal', 'Account', 'rider', 'Submit an appeal for one of your eligible decisions'),
  e('GET', '/auth/me', 'Account', 'rider', 'The signed-in account'),
  e('DELETE', '/auth/me', 'Account', 'rider', 'Delete the account and its data'),
  e('POST', '/auth/accept-terms', 'Account', 'rider', 'Accept the current Terms'),
  e('GET', '/announcements/current', 'Account', 'rider', 'The announcement staff scheduled for riders now, if any'),
  e('GET', '/inbox', 'Account', 'rider', 'Active updates and opted-in offers in your member inbox'),
  e('PATCH', '/inbox/preferences', 'Account', 'rider', 'Change whether offers appear in your inbox'),
  e('POST', '/inbox/{id}/read', 'Account', 'rider', 'Record the first time you read an eligible inbox item'),
  e('GET', '/auth/sessions', 'Account', 'rider', 'Signed-in devices'),
  e('DELETE', '/auth/sessions/{sessionId}', 'Account', 'rider', 'Sign out one device'),
  e('POST', '/auth/logout', 'Account', 'rider', 'Sign out this device'),
  e('POST', '/auth/reauthenticate', 'Account', 'rider', 'Re-enter the password before staff changes'),
  e('GET', '/auth/export', 'Account', 'rider', 'Download all data held about the rider'),
  e('POST', '/auth/recent-rides/sync', 'Account', 'rider', 'Merge and retrieve the latest ten private ride summaries'),
  e('GET', '/auth/security-events', 'Account', 'rider', 'Sign-ins and other account security history'),
  e('POST', '/auth/resend-verification', 'Account', 'rider', 'Send the verification email again'),

  e('GET', '/push/web-key', 'Notifications', 'rider', 'Public key for web push'),
  e('PUT', '/push/subscriptions', 'Notifications', 'rider', 'Register this device for notifications'),
  e('DELETE', '/push/subscriptions', 'Notifications', 'rider', 'Stop notifications on this device'),

  e('GET', '/billing', 'Billing', 'rider', 'The rider\'s plan'),
  e('POST', '/billing/verify', 'Billing', 'rider', 'Record an App Store or Google Play purchase'),
  e('POST', '/billing/apple/notifications', 'Billing', 'public', 'App Store server notifications'),
  e('POST', '/billing/google/notifications', 'Billing', 'public', 'Google Play developer notifications'),

  e('POST', '/rides', 'Rides', 'rider', 'Start a group ride'),
  e('POST', '/rides/join', 'Rides', 'rider', 'Join a ride by code'),
  e('GET', '/rides/current', 'Rides', 'rider', 'The ride the rider is in'),
  e('GET', '/rides/hosting-allowance', 'Rides', 'rider', 'Your current group ride hosting allowance'),
  e('GET', '/rides/{rideId}', 'Rides', 'rider', 'A ride and its members'),
  e('DELETE', '/rides/{rideId}', 'Rides', 'rider', 'End a ride (leader)'),
  e('POST', '/rides/{rideId}/leave', 'Rides', 'rider', 'Leave a ride'),
  e('DELETE', '/rides/{rideId}/members/{riderId}', 'Rides', 'rider', 'Remove a member (leader)'),
  e('PUT', '/rides/{rideId}/regroup', 'Rides', 'rider', 'Set the regroup point'),
  e('DELETE', '/rides/{rideId}/regroup', 'Rides', 'rider', 'Clear the regroup point'),
  e('PUT', '/rides/{rideId}/location-sharing', 'Rides', 'rider', 'Share or stop sharing location in the ride'),
  e('POST', '/rides/{rideId}/location', 'Rides', 'rider', 'Send a position'),
  e('GET', '/rides/{rideId}/locations', 'Rides', 'rider', 'Members\' latest positions'),
  e('POST', '/presence', 'Nearby', 'rider', 'Share position for Nearby'),
  e('DELETE', '/presence', 'Nearby', 'rider', 'Stop appearing on Nearby'),
  e('POST', '/voice/token', 'Voice', 'rider', 'A voice token for a ride or Nearby pair'),

  e('POST', '/directions', 'Navigation', 'rider', 'Route between places'),
  e('POST', '/places/autocomplete', 'Navigation', 'rider', 'Place suggestions'),
  e('POST', '/places/details', 'Navigation', 'rider', 'One place'),
  e('POST', '/places/along-route', 'Navigation', 'rider', 'Places along a route'),
  e('POST', '/places/search', 'Navigation', 'rider', 'Search places'),
  e('POST', '/places/nearby', 'Navigation', 'rider', 'Places nearby'),
  e('POST', '/hazards', 'Hazards', 'rider', 'Report a road hazard'),
  e('GET', '/hazards/nearby', 'Hazards', 'rider', 'Hazards nearby'),
  e('POST', '/hazards/along-route', 'Hazards', 'rider', 'Hazards along a route'),
  e('POST', '/hazards/{hazardId}/confirm', 'Hazards', 'rider', 'Confirm a hazard is still there'),
  e('POST', '/hazards/{hazardId}/deny', 'Hazards', 'rider', 'Say a hazard has gone'),
  e('DELETE', '/hazards/{hazardId}', 'Hazards', 'rider', 'Delete your hazard report'),
  e('GET', '/scenic-routes', 'Scenic routes', 'rider', 'Scenic routes'),
  e('POST', '/scenic-routes', 'Scenic routes', 'staff', 'Publish a scenic route'),
  e('GET', '/scenic-routes/{routeId}', 'Scenic routes', 'rider', 'One scenic route'),
  e('DELETE', '/scenic-routes/{routeId}', 'Scenic routes', 'staff', 'Remove a scenic route'),

  e('GET', '/profiles/{riderId}', 'Profiles', 'rider', 'A rider\'s public profile'),
  e('POST', '/profiles/batch', 'Profiles', 'rider', 'Several public profiles'),
  e('GET', '/riders/{riderId}/profile', 'Profiles', 'rider', 'Your own profile'),
  e('PUT', '/riders/{riderId}/profile', 'Profiles', 'rider', 'Edit your profile'),
  e('GET', '/riders/{riderId}/friends', 'Friends', 'rider', 'Your friends'),
  e('DELETE', '/riders/{riderId}/friends/{friendId}', 'Friends', 'rider', 'Remove a friend'),
  e('GET', '/riders/{riderId}/friend-requests', 'Friends', 'rider', 'Your friend requests'),
  e('GET', '/riders/{riderId}/hideouts', 'Friends', 'rider', 'Your hideouts'),
  e('POST', '/friends/requests', 'Friends', 'rider', 'Send a friend request'),
  e('DELETE', '/friends/requests/{requestId}', 'Friends', 'rider', 'Cancel a friend request'),
  e('POST', '/friends/requests/{requestId}/accept', 'Friends', 'rider', 'Accept a friend request'),
  e('POST', '/friends/requests/{requestId}/decline', 'Friends', 'rider', 'Decline a friend request'),
  e('GET', '/friends/activity', 'Friends', 'rider', 'Friends\' recent activity'),
  e('GET', '/social/events', 'Friends', 'rider', 'Live updates (server-sent events)'),
  e('GET', '/conversations', 'Messages', 'rider', 'Conversations'),
  e('GET', '/messages', 'Messages', 'rider', 'Messages with a friend'),
  e('POST', '/messages', 'Messages', 'rider', 'Send a message'),
  e('POST', '/messages/read', 'Messages', 'rider', 'Mark messages read'),
  e('GET', '/messages/unread-count', 'Messages', 'rider', 'Unread message count'),
  e('POST', '/messages/typing', 'Messages', 'rider', 'Tell a friend you are typing'),
  e('DELETE', '/messages/{messageId}', 'Messages', 'rider', 'Delete a message you sent'),
  e('POST', '/hideouts', 'Friends', 'rider', 'Create a hideout'),
  e('DELETE', '/hideouts/{hideoutId}', 'Friends', 'rider', 'Delete a hideout'),
  e('GET', '/blocks', 'Safety', 'rider', 'Blocked riders'),
  e('POST', '/blocks', 'Safety', 'rider', 'Block a rider'),
  e('DELETE', '/blocks/{riderId}', 'Safety', 'rider', 'Unblock a rider'),
  e('POST', '/reports', 'Safety', 'rider', 'Report a rider'),

  e('GET', '/social/bootstrap', 'Rider Social', 'rider', 'What Rider Social can do for this rider'),
  e('POST', '/social/discovery/join', 'Rider Social', 'rider', 'Join the Social discovery directory after the age and visibility notice'),
  e('GET', '/social/discovery/privacy', 'Rider Social', 'rider', 'Read your Social search visibility'),
  e('PUT', '/social/discovery/privacy', 'Rider Social', 'rider', 'Change your Social search visibility'),
  e('GET', '/social/search', 'Rider Social', 'rider', 'Search discoverable Social members (bounded results)'),
  e('GET', '/social/brand', 'Rider Social', 'rider', 'Official Rider Comms page and published editorial posts'),
  e('POST', '/social/media', 'Rider Social', 'rider', 'Upload a photo or video'),
  e('POST', '/social/upload-sessions', 'Rider Social', 'rider', 'Start resumable upload (isolated testing only)'),
  e('GET', '/social/upload-sessions/{uploadId}', 'Rider Social', 'rider', 'Read confirmed upload offset (isolated testing only)'),
  e('PUT', '/social/upload-sessions/{uploadId}/chunk', 'Rider Social', 'rider', 'Send one bounded chunk at query offset (isolated testing only)'),
  e('POST', '/social/upload-sessions/{uploadId}/complete', 'Rider Social', 'rider', 'Queue sanitized media processing (isolated testing only)'),
  e('GET', '/social/upload-sessions/{uploadId}/complete', 'Rider Social', 'rider', 'Read durable media processing status (isolated testing only)'),
  e('DELETE', '/social/upload-sessions/{uploadId}', 'Rider Social', 'rider', 'Cancel resumable upload (isolated testing only)'),
  e('POST', '/social/posts', 'Rider Social', 'rider', 'Publish a post'),
  e('GET', '/social/feed', 'Rider Social', 'rider', 'Social posts and Reel feeds'),
  e('GET', '/social/follows', 'Rider Social', 'rider', 'List your Social follows or followers'),
  e('POST', '/social/follows/{riderId}', 'Rider Social', 'rider', 'Follow a rider on Social'),
  e('DELETE', '/social/follows/{riderId}', 'Rider Social', 'rider', 'Unfollow a rider on Social'),
  e('GET', '/social/riders/{riderId}/posts', 'Rider Social', 'rider', 'A rider\'s posts'),
  e('GET', '/social/posts/{postId}', 'Rider Social', 'rider', 'One post'),
  e('DELETE', '/social/posts/{postId}', 'Rider Social', 'rider', 'Delete your post'),
  e('POST', '/social/posts/{postId}/report', 'Rider Social', 'rider', 'Report a post'),
  e('GET', '/social/media/{mediaId}/file', 'Rider Social', 'public', 'A photo or video, by signed link'),
  e('GET', '/social/media/{mediaId}/poster', 'Rider Social', 'public', 'A video poster, by signed link'),

  e('GET', '/moderation/reports', 'Moderation', 'staff', 'The report queue', { permission: 'moderate' }),
  e('GET', '/moderation/reports/{reportId}', 'Moderation', 'staff', 'Look up an exact report and its current state', { permission: 'moderate' }),
  e('GET', '/moderation/reports/{reportId}/assignment-history', 'Moderation', 'staff', 'Read the recorded case ownership transitions', { permission: 'moderate' }),
  e('POST', '/moderation/reports/{reportId}/assign', 'Moderation', 'staff', 'Assign, release or reassign an open rider report with a required note', { permission: 'moderate', reauth: true }),
  e('GET', '/moderation/actions', 'Moderation', 'staff', 'The audit log', { permission: 'view_audit' }),
  e('POST', '/moderation/reports/{reportId}/resolve', 'Moderation', 'staff', 'Dismiss a report or suspend the rider', { permission: 'moderate', reauth: true }),
  e('POST', '/moderation/reports/dismiss-many', 'Moderation', 'staff', 'Dismiss up to 50 open reports with one note, each audited on its own', { permission: 'moderate', reauth: true }),
  e('POST', '/moderation/reports/{reportId}/claim', 'Moderation', 'staff', 'Take a report, or let it go ({ release: true })', { permission: 'moderate' }),
  e('POST', '/moderation/riders/{riderId}/suspend', 'Moderation', 'staff', 'Suspend a rider, for some days or with no end', { permission: 'moderate', reauth: true }),
  e('POST', '/moderation/riders/{riderId}/unsuspend', 'Moderation', 'staff', 'Unsuspend a rider', { permission: 'moderate', reauth: true }),
  e('POST', '/moderation/riders/{riderId}/sign-out', 'Moderation', 'staff', 'Sign a rider out on every device', { permission: 'account_help', reauth: true }),
  e('POST', '/moderation/riders/{riderId}/password-reset', 'Moderation', 'staff', 'Email a rider a password reset link', { permission: 'account_help', reauth: true }),
  e('POST', '/moderation/riders/{riderId}/verify-email', 'Moderation', 'staff', 'Mark a rider\'s email verified', { permission: 'verify_email', reauth: true }),
  e('GET', '/moderation/social-posts', 'Moderation', 'staff', 'Hidden Social posts', { permission: 'moderate' }),
  e('GET', '/moderation/social-posts/{postId}', 'Moderation', 'staff', 'Look up an exact hidden Social post', { permission: 'moderate' }),
  e('POST', '/moderation/social-posts/{postId}/restore', 'Moderation', 'staff', 'Restore a hidden post', { permission: 'moderate', reauth: true }),
  e('POST', '/moderation/social-posts/{postId}/remove', 'Moderation', 'staff', 'Remove a hidden post', { permission: 'moderate', reauth: true }),

  e('GET', '/admin/me', 'Staff dashboard', 'staff', 'Your staff role and permissions'),
  e('GET', '/admin/alerts', 'Staff dashboard', 'staff', 'Your own email alert choices'),
  e('POST', '/admin/alerts', 'Staff dashboard', 'staff', 'Turn your morning summary and urgent-case emails on or off'),
  e('GET', '/admin/broadcasts', 'Staff dashboard', 'staff', 'Push notifications sent to riders, and how many riders one would reach now', { permission: 'send_notifications' }),
  e('POST', '/admin/broadcasts', 'Staff dashboard', 'staff', 'Send a push notification to every rider who allows updates (waits for a second admin when there is one), or a test to yourself', { permission: 'send_notifications', reauth: true }),
  e('GET', '/admin/announcements', 'Staff dashboard', 'staff', 'In-app announcements, newest first', { permission: 'send_notifications' }),
  e('POST', '/admin/announcements', 'Staff dashboard', 'staff', 'Schedule an in-app announcement riders see on the map, with a note for the audit log', { permission: 'send_notifications', reauth: true }),
  e('POST', '/admin/announcements/{id}/end', 'Staff dashboard', 'staff', 'Take an in-app announcement down early, with a note for the audit log', { permission: 'send_notifications', reauth: true }),
  e('GET', '/admin/member-inbox', 'Staff dashboard', 'staff', 'List scheduled and recent member inbox items', { permission: 'send_notifications' }),
  e('POST', '/admin/member-inbox', 'Staff dashboard', 'staff', 'Schedule an inbox-only update or opted-in offer', { permission: 'send_notifications', reauth: true }),
  e('POST', '/admin/member-inbox/{id}/end', 'Staff dashboard', 'staff', 'Stop an inbox item appearing', { permission: 'send_notifications', reauth: true }),
  e('GET', '/admin/settings', 'Staff dashboard', 'staff', 'App settings (hazard lifetimes, the oldest phone-app version allowed) and who last changed each', { permission: 'manage_switches' }),
  e('POST', '/admin/settings/{key}', 'Staff dashboard', 'staff', 'Change one app setting, with a note for the audit log', { permission: 'manage_switches', reauth: true }),
  e('GET', '/admin/switches', 'Staff dashboard', 'staff', 'Whether sign-ups, Social posting and Nearby Voice are on, and who last changed each', { permission: 'manage_switches' }),
  e('POST', '/admin/switches/{key}', 'Staff dashboard', 'staff', 'Pause or resume sign-ups, Social posting or Nearby Voice for every rider, with a note for the audit log', { permission: 'manage_switches', reauth: true }),
  e('GET', '/admin/content', 'Staff dashboard', 'staff', 'Hazards and rider-made scenic routes, for review', { permission: 'moderate' }),
  e('POST', '/admin/content/{kind}/{id}/remove', 'Staff dashboard', 'staff', 'Remove a hazard or scenic route with a note for the audit log', { permission: 'moderate', reauth: true }),
  e('POST', '/admin/content/routes/{id}/edit', 'Staff dashboard', 'staff', 'Rename or reword a rider-made scenic route, with a note for the audit log', { permission: 'moderate', reauth: true }),
  e('GET', '/admin/overview', 'Staff dashboard', 'staff', 'Business overview', { permission: 'view_overview' }),
  e('GET', '/admin/action-inbox', 'Staff dashboard', 'staff', 'Read the unified pending rider report and hidden Social post queue', { permission: 'moderate' }),
  e('GET', '/admin/social/brand', 'Staff dashboard', 'staff', 'Manage official Social editorial content', { permission: 'manage_social_brand' }),
  e('POST', '/admin/social/brand/profile', 'Staff dashboard', 'staff', 'Update official page bio', { permission: 'manage_social_brand', reauth: true }),
  e('POST', '/admin/social/brand/posts', 'Staff dashboard', 'staff', 'Create official editorial post', { permission: 'manage_social_brand', reauth: true }),
  e('POST', '/admin/social/brand/posts/{postId}', 'Staff dashboard', 'staff', 'Edit or unpublish official editorial post', { permission: 'manage_social_brand', reauth: true }),
  e('GET', '/admin/social/activity', 'Company operations', 'staff', 'Aggregated Rider Social posting and safety activity for 7 or 30 days, without private content or rider identifiers', { permission: 'moderate' }),
  e('GET', '/admin/cases', 'Company operations', 'staff', 'List case records by permitted workstream with bounded cursor pagination', { permission: 'view_cases' }),
  e('GET', '/admin/cases/summary', 'Company operations', 'staff', 'Role-scoped support, appeal, privacy and incident workload totals', { permission: 'view_cases' }),
  e('GET', '/admin/cases/activity', 'Company operations', 'staff', 'Complete role-scoped internal case event activity for the selected 7 or 30 days, independent of bounded queue samples, with median times to first action and to resolve', { permission: 'view_cases' }),
  e('POST', '/admin/cases', 'Company operations', 'staff', 'Create an internal support, appeal, privacy or incident case (type-restricted)', { permission: 'view_cases', reauth: true }),
  e('GET', '/admin/cases/{caseId}', 'Company operations', 'staff', 'Read an authorised internal case and its attributed history', { permission: 'view_cases' }),
  e('GET', '/admin/cases/{caseId}/public-mailbox-status', 'Company operations', 'staff', 'Read verified public mailbox consent and reply state; enrolled MFA and password confirmation required', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/public-mailbox-preview', 'Company operations', 'staff', 'Review an approved public reply template; no recipient details, account linkage or email sent', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/public-mailbox-publish', 'Company operations', 'staff', 'Explicitly confirm a reviewed public reply template when enabled, with one durable send claim', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/public-mailbox-revoke', 'Company operations', 'staff', 'Withdraw consent for the verified public mailbox reply', { permission: 'view_cases', reauth: true }),
  e('GET', '/admin/cases/{caseId}/reply-status', 'Company operations', 'staff', 'Read bounded support reply preparation and provider states for an authorised case, without content or private provider identifiers', { permission: 'view_cases' }),
  e('GET', '/admin/cases/{caseId}/rider-follow-ups', 'Company operations', 'staff', 'Read scoped rider follow-ups when enabled; requires enrolled staff MFA and a fresh password check', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/reply-preview', 'Company operations', 'staff', 'Preview an unsent support reply to the related verified rider, without exposing their address or using a delivery provider', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/reply-prepare', 'Company operations', 'staff', 'When enabled, record an exact reviewed support reply without sending it; recheck the case, reviewer and verified recipient', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/rider-share', 'Company operations', 'staff', 'Explicitly share an eligible open case with its verified linked rider when enabled; requires enrolled staff MFA', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/rider-withdraw', 'Company operations', 'staff', 'Withdraw the verified rider’s access to a shared case when enabled; requires enrolled staff MFA', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/reply-publish', 'Company operations', 'staff', 'Publish the exact reviewed reply to the private case thread when enabled; requires enrolled staff MFA', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/decision', 'Company operations', 'staff', 'Decide a moderation appeal as an independent admin or moderator', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/notes', 'Company operations', 'staff', 'Append an internal-only case note', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/assign', 'Company operations', 'staff', 'Claim, release or reassign a case', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/status', 'Company operations', 'staff', 'Change a case workflow status with reason', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/priority', 'Company operations', 'staff', 'Change case priority with reason', { permission: 'view_cases', reauth: true }),
  e('POST', '/admin/cases/{caseId}/target', 'Company operations', 'staff', 'Set or clear an internal case follow-up target, with role checks, password re-check, expected version and reason; not a legal deadline or customer SLA', { permission: 'view_cases', reauth: true }),
  e('GET', '/admin/partners', 'Partners', 'staff', 'List seller and advertiser applications by status (open, or one status) and type', { permission: 'review_partners' }),
  e('GET', '/admin/partners/summary', 'Partners', 'staff', 'Applications awaiting review or more information, and approved sellers and advertisers', { permission: 'review_partners' }),
  e('GET', '/admin/partners/{applicationId}', 'Partners', 'staff', 'One application and its history', { permission: 'review_partners' }),
  e('POST', '/admin/partners/{applicationId}/status', 'Partners', 'staff', 'Review, request information, approve (checklist complete) or reject, with a note and expected version', { permission: 'review_partners', reauth: true }),
  e('POST', '/admin/partners/{applicationId}/checklist', 'Partners', 'staff', 'Tick or clear one verification checklist item, with a note', { permission: 'review_partners', reauth: true }),
  e('POST', '/admin/partners/{applicationId}/notes', 'Partners', 'staff', 'Add a note to the application history', { permission: 'review_partners', reauth: true }),
  e('POST', '/admin/partners/{applicationId}/assign', 'Partners', 'staff', 'Take, release or (admins) reassign an application', { permission: 'review_partners', reauth: true }),
  e('GET', '/admin/system', 'Staff dashboard', 'staff', 'What the backend is set up to do', { permission: 'view_system' }),
  e('GET', '/admin/metrics', 'Staff dashboard', 'staff', 'Last hour of requests on this replica', { permission: 'view_system' }),
  e('GET', '/admin/client-errors', 'Staff dashboard', 'staff', 'App crash reports, grouped', { permission: 'view_system' }),
  e('GET', '/admin/retention', 'Staff dashboard', 'staff', 'What data is kept, for how long, and the last clean-up', { permission: 'view_system' }),
  e('GET', '/admin/riders', 'Staff dashboard', 'staff', 'Find riders', { permission: 'view_riders' }),
  e('GET', '/admin/riders/{riderId}', 'Staff dashboard', 'staff', 'One rider: account, reports, staff history, internal notes, devices and sign-ins as the role allows', { permission: 'view_riders' }),
  e('POST', '/admin/riders/{riderId}/notes', 'Staff dashboard', 'staff', 'Add an internal note about a rider (account help or moderate; staff only, deleted with the account)', { permission: 'account_help' }),
  e('GET', '/admin/decision-reviews', 'Staff dashboard', 'staff', 'A random sample of other staff’s recent decisions to review, and the 30-day agreement rate', { permission: 'manage_staff' }),
  e('POST', '/admin/decision-reviews', 'Staff dashboard', 'staff', 'Agree or disagree with a decision (a disagreement needs a note)', { permission: 'manage_staff' }),
  e('POST', '/admin/riders/{riderId}/delete', 'Staff dashboard', 'staff', 'Delete a rider\'s account at their verified request (waits for a second admin when there is one)', { permission: 'manage_staff', reauth: true }),
  e('GET', '/admin/approvals', 'Staff dashboard', 'staff', 'Account deletions and pushes to every rider waiting for a second admin, and the last 30 days of decisions', { permission: 'manage_staff' }),
  e('POST', '/admin/approvals/{id}/approve', 'Staff dashboard', 'staff', 'A second admin approves a waiting request with a note, which carries it out', { permission: 'manage_staff', reauth: true }),
  e('POST', '/admin/approvals/{id}/reject', 'Staff dashboard', 'staff', 'A second admin refuses a waiting request with a note', { permission: 'manage_staff', reauth: true }),
  e('POST', '/admin/approvals/{id}/cancel', 'Staff dashboard', 'staff', 'The admin who asked withdraws their waiting request', { permission: 'manage_staff' }),
  e('GET', '/admin/safety/records', 'Staff dashboard', 'staff', 'One month of trust and safety records (counts only) for record keeping', { permission: 'view_audit' }),
  e('GET', '/admin/safety/report', 'Staff dashboard', 'staff', 'The trust and safety report for a half-year or month, laid out like the DSA transparency template with Statement of Reasons codes (counts only)', { permission: 'view_audit' }),
  e('GET', '/admin/safety/performance', 'Staff dashboard', 'staff', 'Trust and safety volume, time to decision and backlog for 7 or 30 days', { permission: 'view_overview' }),
  e('GET', '/admin/revenue', 'Staff dashboard', 'staff', 'Active subscriptions by plan and store, new and lapsed for 7 or 30 days, and estimated monthly revenue at list price', { permission: 'view_finance' }),
  e('POST', '/admin/riders/{riderId}/export', 'Staff dashboard', 'staff', 'Export a rider\'s data for an access request', { permission: 'manage_staff', reauth: true }),
  e('GET', '/admin/security-events', 'Staff dashboard', 'staff', 'Account security history', { permission: 'manage_staff' }),
  e('GET', '/admin/staff', 'Staff dashboard', 'staff', 'Staff and their roles', { permission: 'manage_staff' }),
  e('POST', '/admin/staff', 'Staff dashboard', 'staff', 'Give or change a staff role', { permission: 'manage_staff', reauth: true }),
  e('POST', '/admin/staff/{riderId}/remove', 'Staff dashboard', 'staff', 'Remove a staff role', { permission: 'manage_staff', reauth: true }),
];

const ACCESS_NOTES: Record<Access, string> = {
  public: 'No sign-in needed.',
  rider: 'Signed in.',
  staff: 'Signed in staff.',
  appeal: 'Uses the short-lived credential for this notice only. Ordinary sessions and appeal credentials are not interchangeable.',
};

/** Posting content, joining voice and reporting need a verified email (server.ts). */
export function requiresVerifiedEmail(method: string | undefined, pathname: string): boolean {
  if (method !== 'POST') return false;
  if ([
    '/presence',
    '/voice/token',
    '/reports',
    '/friends/requests',
    '/messages',
    '/hideouts',
    '/hazards',
    '/scenic-routes',
    '/social/media',
    '/social/posts',
  ].includes(pathname)) return true;
  return /^\/social\/follows\/[^/]+$/.test(pathname) || /^\/hazards\/[^/]+\/(confirm|deny)$/.test(pathname) || /^\/social\/posts\/[^/]+\/report$/.test(pathname);
}


/** API version prefix: /v1/rides is /rides. */
export const API_VERSION_PREFIX = '/v1';
export function apiPath(pathname: string): string {
  if (pathname === API_VERSION_PREFIX) return '/';
  return pathname.startsWith(`${API_VERSION_PREFIX}/`) ? pathname.slice(API_VERSION_PREFIX.length) : pathname;
}


/** An OpenAPI 3.1 description of API_ENDPOINTS. */
export function openApiDocument(serverUrl?: string): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const endpoint of API_ENDPOINTS) {
    const parameters = [...endpoint.path.matchAll(/\{([A-Za-z]+)\}/g)].map((match) => ({ name: match[1], in: 'path', required: true, schema: { type: 'string' } }));
    const verified = requiresVerifiedEmail(endpoint.method, endpoint.path.replace(/\{[A-Za-z]+\}/g, 'x'));
    const notes = [verified ? 'Signed in with a verified email.' : ACCESS_NOTES[endpoint.access]];
    if (endpoint.permission) notes.push(`Needs the \`${endpoint.permission}\` permission.`);
    if (endpoint.reauth) notes.push('Needs the password re-entered within 15 minutes (POST /auth/reauthenticate); otherwise 403 `reauth_required`.');
    const responses: Record<string, unknown> = { 200: { description: 'OK' } };
    if (endpoint.access === 'rider' || endpoint.access === 'staff') responses[401] = { description: 'Not signed in' };
    if (endpoint.access === 'appeal') responses[404] = { description: 'Notice or credential unavailable' };
    if (verified) responses[403] = { description: 'Email not verified, or the current Terms not accepted' };
    if (endpoint.access === 'staff') responses[403] = { description: 'Not staff, missing the permission, or a password re-check is needed' };
    responses[429] = { description: 'Rate limited' };
    paths[endpoint.path] = {
      ...paths[endpoint.path],
      [endpoint.method.toLowerCase()]: {
        summary: endpoint.summary,
        description: notes.join(' '),
        tags: [endpoint.tag],
        ...(parameters.length ? { parameters } : {}),
        ...(endpoint.access === 'public' ? { security: [] } : endpoint.access === 'appeal' ? { security: [{ appeal: [] }] } : {}),
        ...(endpoint.permission ? { 'x-permission': endpoint.permission } : {}),
        responses,
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Rider Comms API',
      version: '1',
      description: 'The backend for Rider Comms and Rider Social. Every path also answers under /v1. Errors are JSON: { "error": "<code>" }. Each response carries an X-Request-Id to quote when reporting a problem.',
    },
    ...(serverUrl ? { servers: [{ url: serverUrl }, { url: `${serverUrl.replace(/\/$/, '')}/v1` }] } : {}),
    components: { securitySchemes: {
      bearer: { type: 'http', scheme: 'bearer' },
      appeal: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Appeal followed by the notice credential.' },
    } },
    security: [{ bearer: [] }],
    paths,
  };
}
