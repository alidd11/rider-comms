import { staffMfa } from '../staffMfa.ts';
import { PUBLIC_MAILBOX_TEMPLATES, type PublicSupportMailbox } from '../publicSupportMailbox.ts';
import type { PrivateSupportWorkflow } from '../privateSupportWorkflow.ts';
import { decideAppeal, riderDecisionsEnabled, staffAppealContext } from '../decisionNoticeStore.ts';
import { bearerToken, consumeRateLimit, rateLimitSubject, readJsonBody, sendJson } from '../serverHttp.ts';
import { refuseWithoutRecentReauth } from './context.ts';
import type { createRiderSupportMessageStore } from '../riderSupportMessages.ts';
import type { RouteContext } from './context.ts';
import { CompanyCaseStore, CASE_KINDS, CASE_STATUSES, CASE_PRIORITIES,
  MAX_CASE_LIMIT, MAX_CASE_BODY_LENGTH, MAX_CASE_TITLE_LENGTH,
  canAccessCaseKind, caseKindsForRole, isCaseKind, isCasePriority, isCaseStatus, parseCaseCursor,
} from '../companyCaseStore.ts';
import type { StaffRole, StaffPermission } from '../staffRoles.ts';
import { parseSupportReplyDraft, supportReplyRecipient } from '../supportReplyPolicy.ts';
import { supportReplyPreparationKey, supportReplyReviewToken } from '../supportReplyPreparation.ts';
import { runReviewedSupportReply } from '../supportReplyDelivery.ts';
import { readSupportReplyStatuses } from '../supportReplyDeliveryStore.ts';
import { supportReplySubject } from '../email.ts';
import { caseActivityReport, parseOperationsWindow } from '../operationsReports.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const subjectPattern = /^rider_[A-Za-z0-9_-]{1,80}$/;
const store = new CompanyCaseStore();
const validNote = (v: unknown) => typeof v === 'string' && v.trim().length >= 1 &&
  v.trim().length <= MAX_CASE_BODY_LENGTH;

/** Type-scoped access is checked on every request, including exact item
 * lookup and every mutation. Internal cases never message riders. */
export type FixtureStaffReadFollowUps = NonNullable<ReturnType<typeof createRiderSupportMessageStore>>['staffReadFollowUps'];

export async function handleCompanyCaseRoutes(
  ctx: RouteContext, role: StaffRole, fixtureStaffReadFollowUps?: FixtureStaffReadFollowUps, workflow?: PrivateSupportWorkflow, publicMailbox?: PublicSupportMailbox,
): Promise<unknown> {
  const { req, res, url, s, actorId } = ctx;
  const lacks = (permission: StaffPermission) => sendJson(res, 403, { error: 'permission_required', permission });
  if (!caseKindsForRole(role).length) return lacks('view_cases');

  if (url.pathname === '/admin/cases/summary' && req.method === 'GET') {
    return sendJson(res, 200, await store.summary(caseKindsForRole(role), actorId));
  }
  if (url.pathname === '/admin/cases/activity' && req.method === 'GET') {
    const days = parseOperationsWindow(url.searchParams.get('days'));
    if (days === null) return sendJson(res, 400, { error: 'invalid_report_window', values: [7, 30] });
    return sendJson(res, 200, await caseActivityReport(caseKindsForRole(role), days));
  }

  if (url.pathname === '/admin/cases' && req.method === 'GET') {
    const kindRaw = url.searchParams.get('kind');
    const kind = kindRaw === null || kindRaw === 'all' ? undefined : kindRaw;
    const statusRaw = url.searchParams.get('status');
    const status = statusRaw === null || statusRaw === 'all' ? undefined : statusRaw;
    if (kind !== undefined && !isCaseKind(kind)) {
      return sendJson(res, 400, { error: 'invalid_case_kind', values: CASE_KINDS });
    }
    if (kind !== undefined && !canAccessCaseKind(role, kind)) return lacks('view_cases');
    if (status !== undefined && !isCaseStatus(status)) {
      return sendJson(res, 400, { error: 'invalid_case_status', values: CASE_STATUSES });
    }
    const limit = Number(url.searchParams.get('limit') ?? 25);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CASE_LIMIT) {
      return sendJson(res, 400, { error: 'invalid_limit', max: MAX_CASE_LIMIT });
    }
    const before = parseCaseCursor(url.searchParams.get('before'));
    if (before === undefined) return sendJson(res, 400, { error: 'invalid_cursor' });
    const owner = url.searchParams.get('owner') ?? 'all';
    if (!['all', 'mine', 'unassigned'].includes(owner)) {
      return sendJson(res, 400, { error: 'invalid_owner_filter' });
    }
    return sendJson(res, 200, await store.list(caseKindsForRole(role), {
      kind, status, limit, before, owner: owner as 'all' | 'mine' | 'unassigned', actorId,
    }));
  }
  if (url.pathname === '/admin/cases' && req.method === 'POST') {
    if (await refuseWithoutRecentReauth(ctx)) return;
    const body = await readJsonBody(req);
    if (!isCaseKind(body.kind)) return sendJson(res, 400, { error: 'invalid_case_kind' });
    if (!canAccessCaseKind(role, body.kind)) return lacks('view_cases');
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (title.length < 3 || title.length > MAX_CASE_TITLE_LENGTH ||
      description.length > MAX_CASE_BODY_LENGTH) {
      return sendJson(res, 400, { error: 'invalid_case_content' });
    }
    const priority = body.priority === undefined ? 'normal' : body.priority;
    if (!isCasePriority(priority)) return sendJson(res, 400, {
      error: 'invalid_case_priority', values: CASE_PRIORITIES,
    });
    const subjectRiderId = body.subjectRiderId === null || body.subjectRiderId === undefined ? null : body.subjectRiderId;
    if (subjectRiderId !== null && (typeof subjectRiderId !== 'string' || !subjectPattern.test(subjectRiderId))) {
      return sendJson(res, 400, { error: 'invalid_subject_rider' });
    }
    const item = await store.create({ kind: body.kind, title, description,
      priority, subjectRiderId, actorId });
    if (!item) return sendJson(res, 404, { error: 'subject_not_found' });
    return sendJson(res, 201, { item });
  }

  if (s.length < 3 || s.length > 4 || typeof s[2] !== 'string' || !uuid.test(s[2])) {
    return sendJson(res, 404, { error: 'not_found' });
  }
  const id = s[2];
  if (s.length===4 && ['public-mailbox-status','public-mailbox-preview','public-mailbox-publish','public-mailbox-revoke'].includes(s[3])) {
    const notFound=()=>sendJson(res,404,{error:'not_found'});
    res.setHeader('Cache-Control','no-store');
    if(!publicMailbox || (role!=='support'&&role!=='admin'))return notFound();
    if(!(await staffMfa.status(actorId)).enabled)return sendJson(res,403,{error:'mfa_setup_required'});
    if(await refuseWithoutRecentReauth(ctx))return;
    const actor={id:actorId,role,sessionToken:bearerToken(req)};
    if(s[3]==='public-mailbox-status' && req.method==='GET'){
      const status=await publicMailbox.status(id,actor);
      return status?sendJson(res,200,{...status,templates:Object.keys(PUBLIC_MAILBOX_TEMPLATES)}):notFound();
    }
    if(req.method!=='POST')return notFound();
    const body=await readJsonBody(req);
    if(s[3]==='public-mailbox-preview'){
      const preview=await publicMailbox.preview(id,actor,body.expectedVersion,body.template);
      return preview?sendJson(res,200,preview):notFound();
    }
    if(s[3]==='public-mailbox-publish'){
      if(body.confirmed!==true || body.publicChannelOnly!==true)return sendJson(res,400,{error:'explicit_review_required'});
      if(!(await consumeRateLimit(res,ctx.rateLimitStore,rateLimitSubject('rider',actorId),'staff_support_publish')))return;
      const result=await publicMailbox.publish(id,actor,body.expectedVersion,body.template,body.reviewToken);
      return result?sendJson(res,200,result):notFound();
    }
    if(s[3]==='public-mailbox-revoke'){
      if(body.confirmed!==true)return sendJson(res,400,{error:'explicit_review_required'});
      return await publicMailbox.revoke(id,actor)?sendJson(res,200,{state:'revoked'}):notFound();
    }
    return notFound();
  }
  if (req.method === 'GET' && s.length === 4 && s[3] === 'rider-follow-ups') {
    const readFollowUps = workflow?.messages.staffReadFollowUps ?? fixtureStaffReadFollowUps;
    if (!readFollowUps || (role !== 'admin' && role !== 'support')) {
      return sendJson(res, 404, { error: 'not_found' });
    }
    const result = await readFollowUps({ caseId: id, actorId, sessionToken: bearerToken(req) });
    if ('error' in result) {
      return sendJson(res, result.error === 'not_found' ? 404 : 403, { error: result.error });
    }
    return sendJson(res, 200, { items: result.items });
  }
  if (req.method === 'GET' && s.length === 4 && s[3] === 'reply-status') {
    if (role !== 'admin' && role !== 'support') return sendJson(res, 404, { error: 'not_found' });
    const statuses = await readSupportReplyStatuses(id, actorId);
    return statuses === null ? sendJson(res, 404, { error: 'not_found' }) : sendJson(res, 200, { items: statuses });
  }
  if (req.method === 'GET' && s.length === 3) {
    const detail = await store.detail(id);
    if (!detail || !canAccessCaseKind(role, detail.item.kind)) return sendJson(res, 404, { error: 'not_found' });
    const appeal = detail.item.kind === 'appeal' && (role === 'admin' || role === 'moderator')
      ? await staffAppealContext(id, actorId) : null;
    const sharingStatus = workflow && detail.item.kind === 'support' && (role === 'admin' || role === 'support')
      && (!detail.item.assignedTo || detail.item.assignedTo === actorId) && detail.item.subjectRiderId
      ? await workflow.sharingStatus(id, detail.item.subjectRiderId) : undefined;
    const publicMailboxAvailable=publicMailbox && detail.item.kind==='support' && !detail.item.subjectRiderId
      && detail.item.createdBy==='system:public_support_form' && (role==='admin'||role==='support')
      && (!detail.item.assignedTo||detail.item.assignedTo===actorId) && await publicMailbox.exists(id);
    return sendJson(res, 200, { ...detail, ...(publicMailboxAvailable ? { publicMailboxAvailable:true } : {}), ...(appeal ? { decisionAppeal: appeal } : {}),
      ...(sharingStatus ? { privateSharingStatus: sharingStatus } : {}),
      ...(sharingStatus === 'shared' ? { privateFollowUpAvailable: true } : {}) });
  }
  if (req.method === 'POST' && s.length === 4 && (s[3] === 'rider-share' || s[3] === 'rider-withdraw')) {
    if (!workflow || (role !== 'admin' && role !== 'support')) return sendJson(res, 404, { error: 'not_found' });
    if (await refuseWithoutRecentReauth(ctx)) return;
    // The publish/share quota does not block a privacy withdrawal; general
    // API limits and the same durable staff/assignment checks still apply.
    if (s[3] === 'rider-share' &&
      !(await consumeRateLimit(res, ctx.rateLimitStore, rateLimitSubject('rider', actorId), 'staff_support_publish'))) return;
    const body = await readJsonBody(req);
    if (body.confirmed !== true) return sendJson(res, 400, { error: 'confirmation_required' });
    if (!Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) {
      return sendJson(res, 400, { error: 'expected_version_required' });
    }
    const result = await workflow.messages.changeAudience({ actorId, sessionToken: bearerToken(req), caseId: id,
      version: Number(body.expectedVersion), action: s[3] === 'rider-share' ? 'share' : 'withdraw' });
    if ('state' in result) return sendJson(res, 200, result);
    return sendJson(res, ({ not_found: 404, stale_case: 409, staff_session_required: 403,
      reauth_required: 403, case_sharing_conflict: 409 })[result.error], result);
  }
  const replyTestFetch = process.env.BTS_SUPPORT_REPLY_CONFIRMATION_TEST_ENABLED === 'true' &&
    process.env.BTS_SUPPORT_REPLY_DELIVERY_ENABLED === 'true' ? ctx.supportReplyTestFetch : undefined;
  if (req.method === 'POST' && s.length === 4 && ['reply-preview', 'reply-prepare', 'reply-confirm-test', 'reply-publish'].includes(s[3]!)) {
    const preparing = s[3] === 'reply-prepare';
    const key = supportReplyPreparationKey();
    const confirming = s[3] === 'reply-confirm-test';
    const publishing = s[3] === 'reply-publish';
    if (publishing && !workflow) return sendJson(res, 404, { error: 'not_found' });
    if ((preparing && !key) || (confirming && (!replyTestFetch || !key))) {
      return sendJson(res, 404, { error: 'not_found' });
    }
    if (role !== 'admin' && role !== 'support') return sendJson(res, 404, { error: 'not_found' });
    if (await refuseWithoutRecentReauth(ctx)) return;
    const body = await readJsonBody(req);
    if (!Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) {
      return sendJson(res, 400, { error: 'expected_version_required' });
    }
    const draft = parseSupportReplyDraft(body.message);
    if (!draft) return sendJson(res, 400, { error: 'invalid_reply_message' });
    if (publishing && workflow) {
      if (body.confirmed !== true) return sendJson(res, 400, { error: 'confirmation_required' });
      if (!(await consumeRateLimit(res, ctx.rateLimitStore, rateLimitSubject('rider', actorId), 'staff_support_publish'))) return;
      const now = Date.now();
      const version = Number(body.expectedVersion);
      const context = await store.supportReplyContext(id);
      const reference = context?.rider && await workflow.findReference(id, context.rider.riderId, now);
      if (!reference) return sendJson(res, 404, { error: 'not_found' });
      const prepared = await store.prepareSupportReply({ id, version, actorId, role, message: draft,
        reviewToken: body.reviewToken, key: workflow.reviewKey, now });
      if (prepared.error) return sendJson(res, prepared.error === 'not_found' ? 404 : 409, { error: prepared.error });
      const result = await workflow.messages.publishForNotice({ actorId, sessionToken: bearerToken(req),
        caseId: id, version, preparationId: prepared.id, reference, message: draft,
        reviewToken: body.reviewToken, confirmed: true, now });
      if ('error' in result) {
        const status = result.error === 'not_found' ? 404
          : result.error === 'staff_session_required' || result.error === 'reauth_required' ? 403
          : result.error === 'stale_case' || result.error === 'reply_review_required' ? 409
          : result.error === 'notification_unavailable' ? 503 : 400;
        return sendJson(res, status, { error: result.error });
      }
      if (result.state === 'already_published') return sendJson(res, 200, { state: result.state });
      // Persisted publication is already final. Failure to record a notice
      // outcome must never encourage the UI to retry or resend it.
      const notice = await workflow.dispatchNotice(prepared.id).catch(() => 'unknown' as const);
      return sendJson(res, 201, { state: result.state, notice });
    }
    if (preparing && key) {
      const result = await store.prepareSupportReply({ id, version: Number(body.expectedVersion),
        actorId, role, message: draft, reviewToken: body.reviewToken, key, now: Date.now() });
      if (result.error) return sendJson(res, result.error === 'not_found' ? 404 : 409, { error: result.error });
      return sendJson(res, 200, { id: result.id, delivery: 'prepared_not_sent' });
    }
    if (confirming && key && replyTestFetch) {
      // No live provider, email or rider-facing link exists in this rehearsal.
      // Do not treat an editable draft as confirmation or expose the recipient.
      if (body.confirmed !== true) return sendJson(res, 400, { error: 'confirmation_required' });
      const version = Number(body.expectedVersion);
      const prepared = await store.prepareSupportReply({ id, version, actorId, role,
        message: draft, reviewToken: body.reviewToken, key, now: Date.now() });
      if (prepared.error) return sendJson(res, prepared.error === 'not_found' ? 404 : 409, { error: prepared.error });
      const result = await runReviewedSupportReply({ caseId: id, expectedVersion: version, actorId,
        preparationId: prepared.id, message: draft, reviewToken: body.reviewToken }, { fetchImpl: replyTestFetch });
      if ('error' in result) return sendJson(res, result.error === 'not_found' ? 404 : 409, { error: result.error });
      return sendJson(res, 200, { id: prepared.id, state: result.state, testOnly: true });
    }
    const context = await store.supportReplyContext(id);
    if (!context) return sendJson(res, 404, { error: 'not_found' });
    if (context.version !== body.expectedVersion) return sendJson(res, 409, { error: 'stale_case' });
    const recipient = supportReplyRecipient(context.item, { id: actorId, role }, context.rider);
    if (!recipient || !context.rider) {
      return sendJson(res, 409, { error: 'reply_preview_unavailable' });
    }
    // Never return an email address, create a case event, or invoke a provider.
    const publishAvailable = workflow && Boolean(await workflow.findReference(id, context.rider.riderId, Date.now()));
    const previewKey = publishAvailable ? workflow?.reviewKey : key;
    const reviewToken = previewKey ? supportReplyReviewToken(previewKey, { caseId: id, version: context.version,
      actorId, riderId: context.rider.riderId, email: recipient, message: draft }, Date.now()) : undefined;
    return sendJson(res, 200, { subject: supportReplySubject(id), message: draft, delivery: 'preview_only',
      ...(reviewToken ? { reviewToken } : {}), ...(publishAvailable ? { publishAvailable: true } : {}),
      ...(reviewToken && replyTestFetch && !publishAvailable ? { localConfirmationAvailable: true } : {}) });
  }
  if (req.method !== 'POST' || s.length !== 4 ||
    !['notes', 'status', 'priority', 'assign', 'target', 'decision'].includes(s[3]!)) {
    return sendJson(res, 404, { error: 'not_found' });
  }
  if (await refuseWithoutRecentReauth(ctx)) return;
  const body = await readJsonBody(req);
  const expectedVersion = body.expectedVersion;
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return sendJson(res, 400, { error: 'expected_version_required' });
  }
  if (!validNote(body.note)) return sendJson(res, 400, { error: 'note_required' });
  if (s[3] === 'decision') {
    if (!riderDecisionsEnabled()) return sendJson(res, 404, { error: 'not_found' });
    if (role !== 'admin' && role !== 'moderator') return lacks('moderate');
    const { outcome, riderMessage, shortenedUntil } = body;
    if ((outcome !== 'upheld' && outcome !== 'reversed' && outcome !== 'partly_reversed') ||
      typeof riderMessage !== 'string' || (shortenedUntil !== undefined && typeof shortenedUntil !== 'number')) {
      return sendJson(res, 400, { error: 'invalid_outcome' });
    }
    const result = await decideAppeal({ caseId: id, actorId, actorRole: role, expectedVersion,
      outcome, riderMessage, auditNote: (body.note as string).trim(), shortenedUntil, now: Date.now() });
    if (result.ok) return sendJson(res, 200, result);
    return sendJson(res, ({ not_found: 404, stale_case: 409, original_reviewer: 403,
      invalid_outcome: 400, assigned_to_other: 409 })[result.error], result);
  }
  const action = s[3] === 'notes' ? 'note' : s[3] === 'assign' ? 'assign' : s[3]!;
  let value: string | null | undefined;
  if (action === 'status') {
    if (!isCaseStatus(body.status)) return sendJson(res, 400, { error: 'invalid_case_status' });
    value = body.status;
  } else if (action === 'priority') {
    if (!isCasePriority(body.priority)) return sendJson(res, 400, { error: 'invalid_case_priority' });
    value = body.priority;
  } else if (action === 'target') {
    if (body.dueAt !== null && (typeof body.dueAt !== 'number' ||
      !Number.isSafeInteger(body.dueAt))) {
      return sendJson(res, 400, { error: 'invalid_internal_target' });
    }
    value = body.dueAt === null ? null : String(body.dueAt);
  } else if (action === 'assign') {
    const candidate = body.assigneeId;
    if (candidate !== undefined && candidate !== null &&
      (typeof candidate !== 'string' || !subjectPattern.test(candidate))) {
      return sendJson(res, 400, { error: 'invalid_assignee' });
    }
    value = typeof candidate === 'string' ? candidate : candidate === null ? null : actorId;
  }
  const changed = await store.mutate({
    id, actorId, actorRole: role, expectedVersion,
    action: action as 'note' | 'status' | 'priority' | 'assign' | 'target',
    note: (body.note as string).trim(), value,
  });
  if (!changed.ok) {
    const code = changed.error;
    const httpStatus = code === 'not_found' ? 404 : code === 'invalid_assignee' ? 400 : 409;
    return sendJson(res, httpStatus, { error: code });
  }
  return sendJson(res, 200, changed);
}
