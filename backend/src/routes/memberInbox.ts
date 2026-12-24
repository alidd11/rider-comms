import { memberInboxStore, parseMemberInboxItem } from '../memberInbox.ts';
import { MAX_MODERATION_NOTE_LENGTH } from '../moderationStore.ts';
import { readJsonBody, sendJson } from '../serverHttp.ts';
import { NOT_HANDLED, refuseWithoutRecentReauth } from './context.ts';
import type { RouteContext } from './context.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function handleMemberInbox(ctx: RouteContext) {
  const { s, req, res, actorId } = ctx;
  if (s[0] !== 'inbox') return NOT_HANDLED;
  res.setHeader('Cache-Control', 'no-store');
  if (s.length === 1 && req.method === 'GET') return sendJson(res, 200, await memberInboxStore.list(actorId));
  if (s.length === 2 && s[1] === 'preferences' && req.method === 'PATCH') {
    const body = await readJsonBody(req);
    if (typeof body.offersEnabled !== 'boolean') return sendJson(res, 400, { error: 'offersEnabled must be boolean' });
    return sendJson(res, 200, await memberInboxStore.preferences(actorId, body.offersEnabled));
  }
  if (s.length === 3 && s[2] === 'read' && req.method === 'POST' && uuid.test(s[1])) {
    const receipt = await memberInboxStore.read(actorId, s[1]);
    if (receipt) return sendJson(res, 200, receipt);
  }
  return sendJson(res, 404, { error: 'not_found' });
}

/** Dispatcher already checked staff role, permission and the staff MFA gate. */
export async function handleStaffMemberInbox(ctx: RouteContext) {
  const { s, req, res, actorId } = ctx;
  res.setHeader('Cache-Control', 'no-store');
  if (s.length === 2 && req.method === 'GET') return sendJson(res, 200, { items: await memberInboxStore.staffList() });
  const ending = s.length === 4 && s[3] === 'end' && uuid.test(s[2]);
  if (req.method !== 'POST' || !(s.length === 2 || ending)) return sendJson(res, 404, { error: 'not_found' });
  const body = await readJsonBody(req);
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) return sendJson(res, 400, { error: `a note of 1-${MAX_MODERATION_NOTE_LENGTH} characters is required` });
  if (await refuseWithoutRecentReauth(ctx)) return;
  if (ending) {
    const item = await memberInboxStore.end(s[2], actorId, note);
    return item ? sendJson(res, 200, { item }) : sendJson(res, 404, { error: 'not_found' });
  }
  const parsed = parseMemberInboxItem(body);
  if ('error' in parsed) return sendJson(res, 400, parsed);
  return sendJson(res, 201, { item: await memberInboxStore.publish(parsed, actorId, note) });
}
