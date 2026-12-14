import type { PrivateSupportWorkflow } from '../privateSupportWorkflow.ts';
import { getPool } from '../db.ts';
import { bearerToken, readJsonBody, sendJson } from '../serverHttp.ts';
import type { createRiderSupportMessageStore } from '../riderSupportMessages.ts';
import { NOT_HANDLED, type RouteContext } from './context.ts';

const REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A shared reference is not authentication. This reader never selects
 * internal case metadata, staff events, rider details or draft content. */
export type FixtureReadPublishedThread = NonNullable<ReturnType<typeof createRiderSupportMessageStore>>['readThread'];

export type FixtureSubmitFollowUp = NonNullable<ReturnType<typeof createRiderSupportMessageStore>>['submitFollowUp'];

export async function handleRiderSupportCase(
  ctx: RouteContext, enabled: boolean, fixtureReadPublishedThread?: FixtureReadPublishedThread, fixtureSubmitFollowUp?: FixtureSubmitFollowUp, workflow?: PrivateSupportWorkflow,
): Promise<unknown> {
  const { req, res, s, actorId } = ctx;
  if (s[0] !== 'account' || s[1] !== 'support' || s[2] !== 'cases') return NOT_HANDLED;
  const reference = s[3];
  const notFound = () => sendJson(res, 404, { error: 'not_found' });
  // The generic landing is script-free. Only the native signed-in client
  // uses these endpoints; putting the landing on a public site needs no CORS change.
  if (workflow && req.headers.origin) return notFound();
  const readThread = workflow?.messages.readThread ?? fixtureReadPublishedThread;
  const submitFollowUp = workflow?.messages.submitFollowUp ?? fixtureSubmitFollowUp;
  if (workflow && req.method === 'GET' && s.length === 3) {
    return sendJson(res, 200, { items: await workflow.messages.listThreads(actorId, bearerToken(req)) });
  }
  if ((!enabled && !workflow) || !reference || !REFERENCE.test(reference)) return notFound();
  if (req.method === 'POST' && s.length === 5 && s[4] === 'follow-up' && readThread && submitFollowUp) {
    const { message, submissionId } = await readJsonBody(req);
    const result = await submitFollowUp({ reference, riderId: actorId, sessionToken: bearerToken(req),
      submissionId, message });
    if ('state' in result) return sendJson(res, result.state === 'submitted' ? 201 : 200, { state: result.state });
    if (result.error === 'rate_limited') res.setHeader('Retry-After', '60');
    return sendJson(res, ({ invalid_follow_up: 400, not_found: 404, rate_limited: 429,
      submission_conflict: 409, follow_up_limit_reached: 409 })[result.error], { error: result.error });
  }
  if (req.method !== 'GET' || s.length !== 4) return notFound();
  if (readThread) {
    const thread = await readThread({ reference, riderId: actorId, now: Date.now(), ...(workflow ? { sessionToken: bearerToken(req) } : {}) });
    if (!thread) return sendJson(res, 404, { error: 'not_found' });
    const { availableSince, messages, followUpAvailable } = thread;
    return sendJson(res, 200, { case: { reference, availableSince,
      messageContentAvailable: messages.length > 0, followUpAvailable: Boolean(workflow && followUpAvailable) }, messages });
  }
  const { rows } = await getPool().query<{ reference: string; visible_since: string }>(`
    SELECT audience.reference, audience.visible_since
    FROM rider_support_case_audience audience
    JOIN company_cases c ON c.id = audience.case_id AND c.kind = 'support'
      AND c.subject_rider_id = audience.rider_id
    JOIN users u ON u.id = audience.rider_id AND u.email_verified_at IS NOT NULL AND u.suspended_at IS NULL
    WHERE audience.reference = $1 AND audience.rider_id = $2 AND audience.withdrawn_at IS NULL
      AND audience.visible_since <= $3`, [reference, actorId, Date.now()]);
  const item = rows[0];
  if (!item) return sendJson(res, 404, { error: 'not_found' });
  return sendJson(res, 200, { case: { reference: item.reference, availableSince: Number(item.visible_since),
    messageContentAvailable: false, followUpAvailable: false } });
}
