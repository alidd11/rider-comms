import { moderationDecisionForm } from '../decisionNoticeStore.ts';
import { providerHealthSnapshot } from '../providerHealth.ts';
import { buildActionInbox, INBOX_FILTERS, INBOX_SAMPLE_SIZE, MAX_INBOX_PAGE_SIZE } from '../actionInbox.ts';
import type { InboxFilter } from '../actionInbox.ts';
import { exportRiderData } from '../accountExport.ts';
import { accessReviewItems, applyAccessDecisions, parseAccessDecisions, recordAccessDecisions } from '../accessRequest.ts';
import { MAX_RIDER_OFFSET, MAX_RIDER_SEARCH_RESULTS, RIDER_FILTERS } from '../adminStatsStore.ts';
import type { RiderFilter } from '../adminStatsStore.ts';
import { getPool } from '../db.ts';
import { emailDeliveryStatus } from '../email.ts';
import { MAX_MODERATION_NOTE_LENGTH } from '../moderationStore.ts';
import { bearerToken, consumeRateLimit, rateLimitSubject, readJsonBody, sendJson } from '../serverHttp.ts';
import { GRANTABLE_STAFF_ROLES, isGrantableStaffRole, permissionsFor, roleCan } from '../staffRoles.ts';
import type { StaffPermission } from '../staffRoles.ts';
import { ejectFromVoice, NOT_HANDLED, refuseWithoutRecentReauth, refuseWithoutStaffCode, voiceMembershipsOf } from './context.ts';
import type { PoolClient } from 'pg';
import { RETENTION_GRACE_MS, RETENTION_SWEEP_LATE_MS, retentionReport } from '../retentionPolicy.ts';
import { RetentionStore } from '../retentionStore.ts';
import { MAX_RIDER_NOTE_LENGTH, riderNotes } from '../riderNotes.ts';
import { safetyPerformance } from '../safetyPerformance.ts';
import { revenueStats } from '../revenueStats.ts';
import { monthBounds, safetyRecords } from '../safetyRecords.ts';
import { reportPeriod, safetyReport } from '../safetyReport.ts';
import { decisionReviews, MAX_REVIEW_NOTE_LENGTH } from '../decisionReviews.ts';
import { staffMfa } from '../staffMfa.ts';
import { staffPasskeys, staffPasskeysAvailable } from '../staffPasskeys.ts';
import { getStaffAlertPrefs, setStaffAlertPrefs } from '../staffAlerts.ts';
import { BROADCAST_COOLDOWN_MS, broadcastStore, parseBroadcast } from '../staffBroadcasts.ts';
import { CONTENT_KINDS, ROUTE_DESCRIPTION_MAX, ROUTE_NAME_MAX, staffContentStore } from '../staffContentStore.ts';
import { appSwitches, isAppSwitch } from '../appSwitches.ts';
import { announcementStore, parseAnnouncement } from '../announcements.ts';
import { handleStaffMemberInbox } from './memberInbox.ts';
import { appSettings, isAppSettingKey, parseAppSetting } from '../appSettings.ts';
import type { ContentKind } from '../staffContentStore.ts';
import type { PublicSupportMailbox } from '../publicSupportMailbox.ts';
import type { PrivateSupportWorkflow } from '../privateSupportWorkflow.ts';
import { handleCompanyCaseRoutes, type FixtureStaffReadFollowUps } from './adminCases.ts';
import { handlePartnerRoutes } from './adminPartners.ts';
import { handleBrandAdminRoutes } from './socialBrand.ts';
import { parseOperationsWindow, socialSafetyActivityReport } from '../operationsReports.ts';
import { CLIENT_ERROR_WINDOWS, clientErrorStore, parseClientErrorWindow } from '../clientErrorStore.ts';
import type { RouteContext } from './context.ts';
import { approvalsStore, SOLO_ADMIN_FLAG } from '../approvalsStore.ts';
import type { Approval } from '../approvalsStore.ts';

type BroadcastRequest = Exclude<ReturnType<typeof parseBroadcast>, { error: string }>;
type ActionResult = { ok: true; status: number; body: Record<string, unknown> } | { ok: false; status: number; error: string; extra?: Record<string, unknown> };

/** Deletes a rider's account and logs it, re-checking the rider at the moment it runs. */
async function carryOutDeletion(ctx: RouteContext, staffId: string, riderId: string, note: string): Promise<ActionResult> {
  const rider = await ctx.adminStatsStore.riderSummary(riderId);
  if (!rider) return { ok: false, status: 404, error: 'not_found' };
  if (riderId === staffId || rider.staffRole) return { ok: false, status: 409, error: 'is_staff' };
  const memberships = await voiceMembershipsOf(ctx, riderId);
  await ctx.accountDeletionStore.deleteRider(riderId,
    (client) => ctx.moderationStore.recordAccountDeletion(client as PoolClient, staffId, riderId, note).then(() => undefined));
  await ejectFromVoice(ctx, riderId, memberships);
  ctx.authStore.forgetRider(riderId);
  return { ok: true, status: 200, body: { ok: true } };
}

/** Pushes a notification to every rider and logs it, honouring the cooldown at the moment it runs. */
async function carryOutBroadcast(ctx: RouteContext, staffId: string, input: BroadcastRequest, note: string): Promise<ActionResult> {
  const last = await broadcastStore.lastFullSendAt();
  if (last !== null && Date.now() - last < BROADCAST_COOLDOWN_MS) {
    return { ok: false, status: 429, error: 'broadcast_cooldown', extra: { retryAfterMs: BROADCAST_COOLDOWN_MS - (Date.now() - last) } };
  }
  const broadcaster = ctx.pushNotifier.broadcast;
  if (!broadcaster) return { ok: false, status: 503, error: 'push_unavailable' };
  const record = await broadcastStore.start(input, staffId, note, false);
  await ctx.moderationStore.recordPushBroadcast(staffId, note);
  // Sending can take a while for many devices; the page polls the list.
  void broadcaster.call(ctx.pushNotifier, { ...input, tag: 'broadcast:' + record.id }, undefined)
    .then((result) => broadcastStore.finish(record.id, result), () => broadcastStore.finish(record.id, null));
  return { ok: true, status: 202, body: { broadcast: record } };
}

const APPROVAL_PERMISSION: Record<Approval['kind'], StaffPermission> = { account_delete: 'manage_staff', push_broadcast: 'send_notifications' };

/**
 * An action that needs a second admin: queued for approval when another
 * admin could approve it, otherwise run now and flagged in the audit log.
 */
async function needsSecondAdmin(ctx: RouteContext, request: { kind: Approval['kind']; payload: Record<string, unknown>; summary: string;
  targetRiderId?: string; note: string }, runNow: (note: string) => Promise<ActionResult>): Promise<unknown> {
  const { res, actorId } = ctx;
  if (await approvalsStore.otherAdminExists(actorId)) {
    const queued = await approvalsStore.request({ ...request, requestedBy: actorId });
    if (!queued.ok) return sendJson(res, 409, { error: queued.error });
    return sendJson(res, 202, { approval: queued.approval });
  }
  const result = await runNow(`${SOLO_ADMIN_FLAG} ${request.note}`);
  return result.ok ? sendJson(res, result.status, { ...result.body, secondAdmin: false })
    : sendJson(res, result.status, { error: result.error, ...result.extra });
}

/** Runs an approved request as the admin who asked, naming who approved it in the log. */
async function carryOutApproval(ctx: RouteContext, approval: Approval, deciderId: string, decisionNote: string): Promise<ActionResult> {
  const note = `${approval.requestNote} · Approved by ${deciderId}: ${decisionNote}`.slice(0, MAX_MODERATION_NOTE_LENGTH);
  if (approval.kind === 'account_delete') return carryOutDeletion(ctx, approval.requestedBy, String(approval.payload.riderId), note);
  return carryOutBroadcast(ctx, approval.requestedBy, approval.payload.input as BroadcastRequest, note);
}


/** Staff dashboard. The caller's role is re-read from Postgres on every request. */
export async function handleAdminRoutes(ctx: RouteContext, fixtureStaffReadFollowUps?: FixtureStaffReadFollowUps, privateSupport?: PrivateSupportWorkflow, publicMailbox?: PublicSupportMailbox): Promise<unknown> {
  const { req, res, url, actorId, s, authStore, adminStatsStore, moderationStore, profileStore } = ctx;
  if (s[0] !== 'admin') return NOT_HANDLED;
  const role = await authStore.staffRole(actorId);
  if (!role) return sendJson(res, 403, { error: 'admin_required' });
  const lacks = (permission: StaffPermission) => !roleCan(role, permission);
  const refuse = (permission: StaffPermission) => sendJson(res, 403, { error: 'permission_required', permission });

  // Two-step sign-in: setting it up and passing a code are the only staff
  // requests a session that still needs a code may make.
  if (s[1] === 'mfa') {
    const token = bearerToken(req);
    if (req.method === 'GET' && s.length === 2) return sendJson(res, 200, await staffMfa.status(actorId));
    if (req.method !== 'POST' || s.length !== 3) return sendJson(res, 404, { error: 'not_found' });
    if (!(await consumeRateLimit(res, ctx.rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return;
    const body = await readJsonBody(req);
    if (s[2] === 'verify') {
      // Code guesses share the per-account sign-in limit (10 per 15 minutes).
      if (!(await consumeRateLimit(res, ctx.rateLimitStore, rateLimitSubject('account', 'mfa:' + actorId), 'auth_account'))) return;
      if (!(await staffMfa.verify(actorId, body.code))) return sendJson(res, 401, { error: 'invalid_code' });
      await staffMfa.markSessionVerified(token);
      return sendJson(res, 200, { verified: true });
    }
    if (s[2] === 'setup') {
      if (await refuseWithoutRecentReauth(ctx)) return;
      const result = await staffMfa.beginSetup(actorId, actorId);
      return 'error' in result ? sendJson(res, 409, result) : sendJson(res, 200, result);
    }
    if (s[2] === 'confirm') {
      if (await refuseWithoutRecentReauth(ctx)) return;
      const result = await staffMfa.confirmSetup(actorId, token, typeof body.code === 'string' ? body.code.trim() : '');
      if ('error' in result) return sendJson(res, result.error === 'invalid_code' ? 401 : 409, result);
      return sendJson(res, 200, result);
    }
    if (s[2] === 'disable') {
      if (await refuseWithoutRecentReauth(ctx)) return;
      if (!(await staffMfa.verify(actorId, body.code))) return sendJson(res, 401, { error: 'invalid_code' });
      await staffMfa.disable(actorId);
      return sendJson(res, 200, { enabled: false });
    }
    return sendJson(res, 404, { error: 'not_found' });
  }
  if (await refuseWithoutStaffCode(ctx)) return;
  if (s[1] === 'passkeys') {
    res.setHeader('Cache-Control', 'no-store');
    if (!staffPasskeysAvailable(req.headers.origin)) return sendJson(res, 404, { error: 'not_found' });
    if (!(await staffMfa.status(actorId)).enabled) return sendJson(res, 403, { error: 'mfa_setup_required' });
    if (req.method === 'GET' && s.length === 2) return sendJson(res, 200, { passkeys: await staffPasskeys.list(actorId) });
    if (req.method !== 'POST' || s.length !== 3) return sendJson(res, 404, { error: 'not_found' });
    if (await refuseWithoutRecentReauth(ctx)) return;
    if (!(await consumeRateLimit(res, ctx.rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return;
    const token = bearerToken(req);
    if (s[2] === 'begin') {
      const options = await staffPasskeys.beginEnrolment(actorId, token);
      return options ? sendJson(res, 200, { options }) : sendJson(res, 409, { error: 'passkey_unavailable' });
    }
    const body = await readJsonBody(req);
    if (s[2] === 'verify') {
      return await staffPasskeys.completeEnrolment(actorId, token, body.credential)
        ? sendJson(res, 201, { registered: true }) : sendJson(res, 400, { error: 'invalid_passkey' });
    }
    if (s[2] === 'remove' && typeof body.id === 'string' && /^[A-Za-z0-9_-]{1,1400}$/.test(body.id)) {
      return await staffPasskeys.remove(actorId, body.id)
        ? sendJson(res, 200, { removed: true }) : sendJson(res, 404, { error: 'not_found' });
    }
    return sendJson(res, 404, { error: 'not_found' });
  }


  if (s[1] === 'member-inbox') {
    if (lacks('send_notifications')) return refuse('send_notifications');
    return handleStaffMemberInbox(ctx);
  }

  if (s[1] === 'cases') return handleCompanyCaseRoutes(ctx, role, fixtureStaffReadFollowUps, privateSupport, publicMailbox);
  if (s[1] === 'partners') return handlePartnerRoutes(ctx, role);
  if (s[1] === 'social' && s[2] === 'brand') return handleBrandAdminRoutes(ctx, role);

  if (req.method === 'GET' && url.pathname === '/admin/me') {
    const decisionForm = roleCan(role, 'moderate') ? moderationDecisionForm() : null;
    return sendJson(res, 200, { riderId: actorId, role, permissions: permissionsFor(role), ...(decisionForm ? { decisionForm } : {}) });
  }
  // Map content riders post for everyone (hazards, scenic routes). Moderators
  // can list it and remove an item with a note, recorded in the audit log.
  if (s[1] === 'content') {
    if (lacks('moderate')) return refuse('moderate');
    if (req.method === 'GET' && s.length === 2) {
      const kind = url.searchParams.get('kind') ?? 'hazards';
      if (!(CONTENT_KINDS as readonly string[]).includes(kind)) return sendJson(res, 400, { error: 'invalid_kind', values: CONTENT_KINDS });
      const offset = Number(url.searchParams.get('offset') ?? 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > MAX_RIDER_OFFSET) return sendJson(res, 400, { error: 'invalid_offset' });
      const page = kind === 'hazards'
        ? await staffContentStore.hazards({ includeExpired: url.searchParams.get('include') === 'expired', offset })
        : await staffContentStore.routes({ q: (url.searchParams.get('q') ?? '').slice(0, 100), offset });
      return sendJson(res, 200, page);
    }
    const action = s[4];
    const known = (CONTENT_KINDS as readonly string[]).includes(s[2] ?? '') && (action === 'remove' || (s[2] === 'routes' && action === 'edit'));
    if (req.method === 'POST' && s.length === 5 && known) {
      const body = await readJsonBody(req);
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
        return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
      }
      const id = decodeURIComponent(s[3]!);
      if (action === 'edit') {
        const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
        const description = typeof body.description === 'string' ? body.description.trim() : '';
        if (!name || name.length > ROUTE_NAME_MAX) return sendJson(res, 400, { error: `name must be 1-${ROUTE_NAME_MAX} characters` });
        if (!description || description.length > ROUTE_DESCRIPTION_MAX) return sendJson(res, 400, { error: `description must be 1-${ROUTE_DESCRIPTION_MAX} characters` });
        if (await refuseWithoutRecentReauth(ctx)) return;
        const route = await staffContentStore.editRoute(id, { name, description }, actorId, note);
        return route ? sendJson(res, 200, { route }) : sendJson(res, 404, { error: 'not_found' });
      }
      if (await refuseWithoutRecentReauth(ctx)) return;
      const result = await staffContentStore.remove(s[2] as ContentKind, id, actorId, note);
      return result.ok ? sendJson(res, 200, result) : sendJson(res, 404, { error: result.error });
    }
    return sendJson(res, 404, { error: 'not_found' });
  }

  // Switches that pause sign-ups, Social posting or Nearby Voice for every
  // rider (admins only). A change needs a note and a recent password check.
  if (s[1] === 'switches') {
    if (lacks('manage_switches')) return refuse('manage_switches');
    if (req.method === 'GET' && s.length === 2) return sendJson(res, 200, { switches: await appSwitches.list() });
    if (req.method !== 'POST' || s.length !== 3) return sendJson(res, s.length === 2 ? 405 : 404, { error: s.length === 2 ? 'method_not_allowed' : 'not_found' });
    if (!isAppSwitch(s[2])) return sendJson(res, 404, { error: 'not_found' });
    const body = await readJsonBody(req);
    if (typeof body.on !== 'boolean') return sendJson(res, 400, { error: 'on must be true or false' });
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    if (await refuseWithoutRecentReauth(ctx)) return;
    return sendJson(res, 200, { switch: await appSwitches.set(s[2], body.on, actorId, note) });
  }

  // App settings (admins only, like the switches): hazard lifetimes and the
  // oldest phone-app version allowed. A change needs a note and a recent
  // password check.
  if (s[1] === 'settings') {
    if (lacks('manage_switches')) return refuse('manage_switches');
    if (req.method === 'GET' && s.length === 2) return sendJson(res, 200, await appSettings.read());
    if (req.method !== 'POST' || s.length !== 3) return sendJson(res, s.length === 2 ? 405 : 404, { error: s.length === 2 ? 'method_not_allowed' : 'not_found' });
    const key = s[2];
    if (!isAppSettingKey(key)) return sendJson(res, 404, { error: 'not_found' });
    const body = await readJsonBody(req);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    const value = parseAppSetting(key, body.value);
    if ('error' in value) return sendJson(res, 400, value);
    if (await refuseWithoutRecentReauth(ctx)) return;
    await appSettings.set(key, value, actorId, note);
    return sendJson(res, 200, await appSettings.read());
  }

  // In-app announcements riders see on the map (admins only). Publishing or
  // ending one needs a note and a recent password check.
  if (s[1] === 'announcements') {
    if (lacks('send_notifications')) return refuse('send_notifications');
    if (req.method === 'GET' && s.length === 2) return sendJson(res, 200, { items: await announcementStore.list() });
    const ending = s.length === 4 && s[3] === 'end';
    if (req.method !== 'POST' || !(s.length === 2 || ending)) {
      return sendJson(res, s.length === 2 ? 405 : 404, { error: s.length === 2 ? 'method_not_allowed' : 'not_found' });
    }
    const body = await readJsonBody(req);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    if (ending) {
      if (await refuseWithoutRecentReauth(ctx)) return;
      const ended = await announcementStore.end(decodeURIComponent(s[2]!), actorId, note);
      return ended ? sendJson(res, 200, { announcement: ended }) : sendJson(res, 404, { error: 'not_found' });
    }
    const input = parseAnnouncement(body);
    if ('error' in input) return sendJson(res, 400, input);
    if (await refuseWithoutRecentReauth(ctx)) return;
    return sendJson(res, 201, { announcement: await announcementStore.publish(input, actorId, note) });
  }

  // Requests waiting for a second admin, and the record of past decisions.
  if (s[1] === 'approvals') {
    if (lacks('manage_staff')) return refuse('manage_staff');
    if (req.method === 'GET' && s.length === 2) return sendJson(res, 200, { items: await approvalsStore.list() });
    if (req.method !== 'POST' || s.length !== 4 || !['approve', 'reject', 'cancel'].includes(s[3])) return sendJson(res, 404, { error: 'not_found' });
    const id = decodeURIComponent(s[2]);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return sendJson(res, 404, { error: 'not_found' });
    if (s[3] === 'cancel') {
      const cancelled = await approvalsStore.cancel(id, actorId);
      return cancelled.ok ? sendJson(res, 200, { approval: cancelled.approval }) : sendJson(res, cancelled.error === 'not_found' ? 404 : 409, { error: cancelled.error });
    }
    const body = await readJsonBody(req);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    if (await refuseWithoutRecentReauth(ctx)) return;
    if (s[3] === 'approve') {
      const pending = (await approvalsStore.list()).find((item) => item.id === id);
      if (pending && lacks(APPROVAL_PERMISSION[pending.kind])) return refuse(APPROVAL_PERMISSION[pending.kind]);
    }
    const decided = await approvalsStore.decide(id, actorId, s[3] === 'approve' ? 'approved' : 'rejected', note);
    if (!decided.ok) return sendJson(res, decided.error === 'not_found' ? 404 : 409, { error: decided.error });
    if (s[3] === 'reject') return sendJson(res, 200, { approval: decided.approval });
    const result = await carryOutApproval(ctx, decided.approval, actorId, note);
    if (!result.ok) {
      await approvalsStore.markFailed(id, result.error);
      return sendJson(res, result.status, { error: result.error, ...result.extra });
    }
    return sendJson(res, 200, { approval: decided.approval, result: result.body });
  }

  // Push notifications to riders (admins only). A test goes to the sender's
  // own devices; a send to everyone needs a note, a recent password check and
  // waits out a cooldown, and is recorded in the audit log.
  if (s[1] === 'broadcasts' && s.length === 2) {
    if (lacks('send_notifications')) return refuse('send_notifications');
    if (req.method === 'GET') {
      const [audience, items] = await Promise.all([broadcastStore.audience(), broadcastStore.list()]);
      return sendJson(res, 200, { audience, items, cooldownMs: BROADCAST_COOLDOWN_MS });
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
    const body = await readJsonBody(req);
    const input = parseBroadcast(body);
    if ('error' in input) return sendJson(res, 400, input);
    const test = body.test === true;
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!test && (!note || note.length > MAX_MODERATION_NOTE_LENGTH)) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    if (!test) {
      if (await refuseWithoutRecentReauth(ctx)) return;
      // Reaching every rider needs a second admin's approval.
      return needsSecondAdmin(ctx, { kind: 'push_broadcast', payload: { input }, summary: `Push to every rider: “${input.title}”`, note },
        (logged) => carryOutBroadcast(ctx, actorId, input, logged));
    }
    const broadcaster = ctx.pushNotifier.broadcast;
    if (!broadcaster) return sendJson(res, 503, { error: 'push_unavailable' });
    const record = await broadcastStore.start(input, actorId, 'Test send', true);
    void broadcaster.call(ctx.pushNotifier, { ...input, tag: 'broadcast:' + record.id }, actorId)
      .then((result) => broadcastStore.finish(record.id, result), () => broadcastStore.finish(record.id, null));
    return sendJson(res, 202, { broadcast: record });
  }

  // Each staff member's own email alert choices; no other staff member can change them.
  if (url.pathname === '/admin/alerts') {
    if (req.method === 'GET') return sendJson(res, 200, await getStaffAlertPrefs(actorId));
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
    const body = await readJsonBody(req);
    if (typeof body.dailyDigest !== 'boolean' || typeof body.urgentAlerts !== 'boolean') {
      return sendJson(res, 400, { error: 'dailyDigest and urgentAlerts must be true or false' });
    }
    return sendJson(res, 200, await setStaffAlertPrefs(actorId, { dailyDigest: body.dailyDigest, urgentAlerts: body.urgentAlerts }));
  }
  if (req.method === 'GET' && url.pathname === '/admin/overview') {
    if (lacks('view_overview')) return refuse('view_overview');
    return sendJson(res, 200, await adminStatsStore.overview());
  }
  // Phase 2: one view of real work waiting for a moderator. Source workflows
  // retain their own claim, reauthentication and audit rules.
  if (req.method === 'GET' && url.pathname === '/admin/action-inbox') {
    if (lacks('moderate')) return refuse('moderate');
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit === null ? 25 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_INBOX_PAGE_SIZE) {
      return sendJson(res, 400, { error: `limit must be an integer from 1 to ${MAX_INBOX_PAGE_SIZE}` });
    }
    const filter = url.searchParams.get('type') ?? 'all';
    if (!(INBOX_FILTERS as readonly string[]).includes(filter)) {
      return sendJson(res, 400, { error: 'type must be all, rider_report or social_post' });
    }
    const type = filter as InboxFilter;
    const [reports, socialPosts] = await Promise.all([
      type === 'social_post' ? Promise.resolve([]) : moderationStore.listReports('open', INBOX_SAMPLE_SIZE, { excludeHiddenSocial: true }),
      type === 'rider_report' ? Promise.resolve([]) : ctx.socialPostStore.listHidden(INBOX_SAMPLE_SIZE),
    ]);
    return sendJson(res, 200, buildActionInbox(reports, socialPosts, {
      limit, filter: type, sampleLimit: INBOX_SAMPLE_SIZE,
    }));
  }
  // Complete retained-database aggregate of Rider Social posts/reports,
  // only to staff permitted to moderate. No rider identifiers are returned.
  if (req.method === 'GET' && url.pathname === '/admin/social/activity') {
    if (lacks('moderate')) return refuse('moderate');
    const days = parseOperationsWindow(url.searchParams.get('days'));
    if (days === null) return sendJson(res, 400, { error: 'invalid_report_window', values: [7, 30] });
    return sendJson(res, 200, await socialSafetyActivityReport(days));
  }

  // What the running backend is set up to do, for the dashboard's System page.
  if (req.method === 'GET' && url.pathname === '/admin/system') {
    if (lacks('view_system')) return refuse('view_system');
    return sendJson(res, 200, {
      socialMediaStorage: ctx.socialMedia !== null,
      socialMediaScanning: Boolean(ctx.socialMedia?.scan),
      socialPosting: ctx.socialPostingEnabled && await appSwitches.isOn('social_posting'),
      email: emailDeliveryStatus(),
      ...providerHealthSnapshot(),
    });
  }
  // App crash reports, grouped, for the System page.
  if (req.method === 'GET' && url.pathname === '/admin/client-errors') {
    if (lacks('view_system')) return refuse('view_system');
    const days = parseClientErrorWindow(url.searchParams.get('days'));
    if (days === null) return sendJson(res, 400, { error: 'invalid_report_window', values: CLIENT_ERROR_WINDOWS });
    return sendJson(res, 200, await clientErrorStore.summary(days));
  }
  // What Rider Comms keeps and for how long, with counts and the last
  // clean-up, for the System page. Counts and timestamps only.
  if (req.method === 'GET' && url.pathname === '/admin/retention') {
    if (lacks('view_system')) return refuse('view_system');
    if (!process.env.DATABASE_URL) return sendJson(res, 503, { error: 'database_unavailable' });
    const now = Date.now();
    const [rules, sweep] = await Promise.all([retentionReport(getPool(), now), new RetentionStore().status()]);
    return sendJson(res, 200, {
      rules,
      sweep: { ...sweep, late: sweep.lastSuccessAt === null || sweep.lastSuccessAt < now - RETENTION_SWEEP_LATE_MS },
      graceHours: RETENTION_GRACE_MS / 3_600_000,
    });
  }
  // Request rates, errors and response times on the replica that answers.
  if (req.method === 'GET' && url.pathname === '/admin/metrics') {
    if (lacks('view_system')) return refuse('view_system');
    return sendJson(res, 200, ctx.requestMetrics.snapshot(process.env.DATABASE_URL ? getPool() : null));
  }
  if (req.method === 'GET' && url.pathname === '/admin/riders') {
    if (lacks('view_riders')) return refuse('view_riders');
    const query = url.searchParams.get('q') ?? '';
    if (query.length > 100) return sendJson(res, 400, { error: 'q must be at most 100 characters' });
    const limitParam = url.searchParams.get('limit');
    const limit = limitParam === null ? 20 : Number(limitParam);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RIDER_SEARCH_RESULTS) {
      return sendJson(res, 400, { error: `limit must be an integer from 1 to ${MAX_RIDER_SEARCH_RESULTS}` });
    }
    const filter = url.searchParams.get('filter') ?? 'all';
    if (!(RIDER_FILTERS as readonly string[]).includes(filter)) return sendJson(res, 400, { error: 'invalid_filter', values: RIDER_FILTERS });
    const offset = Number(url.searchParams.get('offset') ?? 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > MAX_RIDER_OFFSET) {
      return sendJson(res, 400, { error: `offset must be an integer from 0 to ${MAX_RIDER_OFFSET}` });
    }
    const riders = await adminStatsStore.searchRiders(query, limit, { filter: filter as RiderFilter, offset });
    return sendJson(res, 200, { riders, nextOffset: riders.length === limit ? offset + limit : null });
  }

  // Sign-ins, failed passwords, resets and revoked devices; staff only, or one rider.
  if (req.method === 'GET' && url.pathname === '/admin/security-events') {
    if (lacks('manage_staff')) return refuse('manage_staff');
    const limit = Number(url.searchParams.get('limit') ?? 100);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return sendJson(res, 400, { error: 'limit must be an integer from 1 to 200' });
    const riderId = url.searchParams.get('riderId')?.trim() || undefined;
    return sendJson(res, 200, { events: await authStore.listSecurityEvents({ riderId, staffOnly: url.searchParams.get('staff') === '1', limit }) });
  }
  // One rider, everything staff may see about them: what each role sees
  // depends on its permissions (reports for moderators, devices and sign-ins
  // for account help, notes for those who can read the audit log).
  if (req.method === 'GET' && s[1] === 'riders' && s[2] && s.length === 3) {
    if (lacks('view_riders')) return refuse('view_riders');
    const riderId = decodeURIComponent(s[2]);
    const rider = await adminStatsStore.riderSummary(riderId);
    if (!rider) return sendJson(res, 404, { error: 'not_found' });
    const [reports, actions, devices, securityEvents, notes] = await Promise.all([
      roleCan(role, 'moderate') ? moderationStore.reportsForRider(riderId) : null,
      roleCan(role, 'view_audit') ? moderationStore.listActions(riderId, 50) : null,
      roleCan(role, 'account_help') ? authStore.listSessions(riderId, '') : null,
      roleCan(role, 'account_help') ? authStore.listSecurityEvents({ riderId, limit: 50 }) : null,
      riderNotes.list(riderId),
    ]);
    return sendJson(res, 200, {
      rider,
      reportsAgainst: reports?.against ?? null,
      reportsFiled: reports?.filed ?? null,
      actions,
      devices: devices?.map(({ current: _current, ...device }) => device) ?? null,
      securityEvents,
      notes,
      canAddNote: roleCan(role, 'account_help') || roleCan(role, 'moderate'),
    });
  }
  // Internal notes: support and moderators leave context for whoever helps
  // this rider next. Append-only; released only in a formal access request.
  if (req.method === 'POST' && s[1] === 'riders' && s[2] && s[3] === 'notes' && s.length === 4) {
    if (lacks('account_help') && lacks('moderate')) return refuse('account_help');
    const body = await readJsonBody(req);
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text || text.length > MAX_RIDER_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_RIDER_NOTE_LENGTH} characters is required` });
    }
    const riderId = decodeURIComponent(s[2]);
    if (!(await adminStatsStore.riderSummary(riderId))) return sendJson(res, 404, { error: 'not_found' });
    return sendJson(res, 201, { note: await riderNotes.add(riderId, actorId, text) });
  }
  // Second review of decisions (admins): a random sample of other staff's
  // recent decisions to agree or disagree with, and the agreement rate.
  if (url.pathname === '/admin/decision-reviews') {
    if (lacks('manage_staff')) return refuse('manage_staff');
    if (req.method === 'GET') {
      const [sample, summary] = await Promise.all([decisionReviews.sample(actorId), decisionReviews.summary()]);
      return sendJson(res, 200, { sample, ...summary });
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
    const body = await readJsonBody(req);
    const verdict = body.verdict === 'agree' || body.verdict === 'disagree' ? body.verdict : null;
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    const actionId = typeof body.actionId === 'string' ? body.actionId : '';
    if (!actionId || !verdict) return sendJson(res, 400, { error: 'actionId and a verdict of agree or disagree are required' });
    if (note.length > MAX_REVIEW_NOTE_LENGTH || (verdict === 'disagree' && !note)) {
      return sendJson(res, 400, { error: `a disagreement needs a note of 1-${MAX_REVIEW_NOTE_LENGTH} characters` });
    }
    const result = await decisionReviews.record(actionId, actorId, verdict, note);
    if (!result.ok) return sendJson(res, result.error === 'not_found' ? 404 : 409, { error: result.error });
    return sendJson(res, 201, { ok: true });
  }
  // The month's safety record (counts only), for record keeping and review.
  if (req.method === 'GET' && url.pathname === '/admin/safety/records') {
    if (lacks('view_audit')) return refuse('view_audit');
    const month = url.searchParams.get('month') ?? '';
    const bounds = monthBounds(month);
    if (!bounds) return sendJson(res, 400, { error: 'month must be YYYY-MM, this month or within the last two years' });
    return sendJson(res, 200, { month, generatedAt: Date.now(), rows: await safetyRecords(getPool(), bounds.start, bounds.end) });
  }
  // The trust and safety report for a half-year or a month, laid out like
  // the DSA's harmonised transparency template (counts only).
  if (req.method === 'GET' && url.pathname === '/admin/safety/report') {
    if (lacks('view_audit')) return refuse('view_audit');
    const period = url.searchParams.get('period') ?? '';
    const bounds = reportPeriod(period);
    if (!bounds) return sendJson(res, 400, { error: 'period must be YYYY-H1, YYYY-H2 or YYYY-MM, started and within the last two years' });
    return sendJson(res, 200, { period, start: bounds.start, end: bounds.end, generatedAt: Date.now(), rows: await safetyReport(getPool(), bounds.start, bounds.end) });
  }
  // Subscriptions and estimated revenue (admins only).
  if (req.method === 'GET' && url.pathname === '/admin/revenue') {
    if (lacks('view_finance')) return refuse('view_finance');
    const days = url.searchParams.get('days') === '30' ? 30 : 7;
    return sendJson(res, 200, await revenueStats(getPool(), days));
  }
  if (req.method === 'GET' && url.pathname === '/admin/safety/performance') {
    if (lacks('view_overview')) return refuse('view_overview');
    const days = url.searchParams.get('days') === '30' ? 30 : 7;
    return sendJson(res, 200, await safetyPerformance(getPool(), days, { withStaff: roleCan(role, 'view_audit') }));
  }
  // A data access request answered by staff: needs a reason and is recorded.
  if (req.method === 'POST' && s[1] === 'riders' && s[2] && s[3] === 'export' && s.length === 4) {
    if (lacks('manage_staff')) return refuse('manage_staff');
    if (await refuseWithoutRecentReauth(ctx)) return;
    const body = await readJsonBody(req);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    const parsed = parseAccessDecisions(body.decisions);
    if ('error' in parsed) return sendJson(res, 400, { error: parsed.error });
    const riderId = decodeURIComponent(s[2]);
    const data = await exportRiderData(riderId);
    if (!data) return sendJson(res, 404, { error: 'not_found' });
    // Staff-written records go out with their wording, as reviewed.
    const applied = applyAccessDecisions(await accessReviewItems(riderId), parsed.decisions);
    if ('error' in applied) return sendJson(res, 409, { error: applied.error });
    await moderationStore.recordDataExport(riderId, actorId, note, Date.now(),
      (client, actionId) => recordAccessDecisions(client, actionId, applied.recorded));
    return sendJson(res, 200, { ...data, formalAccessRequest: { answeredAt: Date.now(), ...applied.section } });
  }
  // Right to erasure for a rider who can't delete their own account (for
  // example while suspended). The same deletion as Settings, recorded in the
  // audit log on the same transaction. Staff accounts lose their role first.
  if (req.method === 'POST' && s[1] === 'riders' && s[2] && s[3] === 'delete' && s.length === 4) {
    if (lacks('manage_staff')) return refuse('manage_staff');
    if (await refuseWithoutRecentReauth(ctx)) return;
    const body = await readJsonBody(req);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    const riderId = decodeURIComponent(s[2]);
    const rider = await adminStatsStore.riderSummary(riderId);
    if (!rider) return sendJson(res, 404, { error: 'not_found' });
    if (body.confirmUsername !== rider.username) return sendJson(res, 400, { error: 'confirm_username' });
    if (riderId === actorId || rider.staffRole) return sendJson(res, 409, { error: 'is_staff' });
    // Deletion can't be undone, so a second admin approves it.
    return needsSecondAdmin(ctx, { kind: 'account_delete', payload: { riderId, username: rider.username },
      summary: `Delete @${rider.username}’s account`, targetRiderId: riderId, note },
    (logged) => carryOutDeletion(ctx, actorId, riderId, logged));
  }
  // The staff-written records about a rider, for review before a formal export.
  if (req.method === 'GET' && s[1] === 'riders' && s[2] && s[3] === 'export-review' && s.length === 4) {
    if (lacks('manage_staff')) return refuse('manage_staff');
    const riderId = decodeURIComponent(s[2]);
    if (!(await adminStatsStore.riderSummary(riderId))) return sendJson(res, 404, { error: 'not_found' });
    return sendJson(res, 200, { items: await accessReviewItems(riderId) });
  }
  if (s[1] === 'staff') {
    if (lacks('manage_staff')) return refuse('manage_staff');
    if (req.method === 'GET' && s.length === 2) {
      const staff = await moderationStore.listStaff();
      const enrolled = await staffMfa.enabledFor(staff.map((member) => member.riderId));
      return sendJson(res, 200, { staff: staff.map((member) => ({ ...member, twoStep: enrolled.has(member.riderId) })) });
    }
    if (req.method !== 'POST') return sendJson(res, 404, { error: 'not_found' });
    if (await refuseWithoutRecentReauth(ctx)) return;
    const body = await readJsonBody(req);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) {
      return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
    }
    if (s.length === 2) {
      if (!isGrantableStaffRole(body.role)) return sendJson(res, 400, { error: `role must be one of ${GRANTABLE_STAFF_ROLES.join(', ')}` });
      const rider = typeof body.rider === 'string' ? body.rider.trim() : '';
      if (!rider || rider.length > 100) return sendJson(res, 400, { error: 'rider must be a rider ID or handle' });
      const riderId = rider.startsWith('rider_') ? rider : await profileStore.findRiderIdByHandle(`@${rider.replace(/^@/, '')}`) ?? rider;
      if (riderId === actorId) return sendJson(res, 409, { error: 'is_admin' });
      const result = await moderationStore.setStaffRole(riderId, body.role, actorId, note);
      if (!result.ok) return sendJson(res, result.error === 'not_found' ? 404 : 409, { error: result.error });
      return sendJson(res, 200, result);
    }
    // An admin can switch off a colleague's two-step sign-in (lost phone and
    // recovery codes). The colleague then signs in with a password and can
    // set it up again. Recorded in the audit log with the reason.
    if (s.length === 4 && s[3] === 'mfa-reset') {
      const riderId = decodeURIComponent(s[2]!);
      if (riderId === actorId) return sendJson(res, 409, { error: 'use_own_settings' });
      const action = await moderationStore.resetStaffMfa(riderId, actorId, note);
      return action ? sendJson(res, 200, { ok: true, action }) : sendJson(res, 404, { error: 'not_enrolled' });
    }
    if (s.length === 4 && s[3] === 'remove') {
      const result = await moderationStore.removeStaffRole(decodeURIComponent(s[2]!), actorId, note);
      if (!result.ok) return sendJson(res, result.error === 'not_found' ? 404 : 409, { error: result.error });
      return sendJson(res, 200, result);
    }
  }
  return sendJson(res, 404, { error: 'not_found' });
}
