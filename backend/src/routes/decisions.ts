import { markNoticeRead, noticesForRider, riderDecisionsEnabled, scopedAppealNotice, submitAppeal } from '../decisionNoticeStore.ts';
import { consumeRateLimit, rateLimitSubject, readJsonBody, sendJson } from '../serverHttp.ts';
import { NOT_HANDLED, type PublicRouteContext, type RouteContext } from './context.ts';

export async function handleScopedAppeal(ctx: PublicRouteContext): Promise<unknown> {
  const { req, res, url, address, rateLimitStore } = ctx;
  const path = /^\/auth\/appeals\/([a-f0-9-]{36})(\/submit)?$/i.exec(url.pathname);
  if (!path) return NOT_HANDLED;
  res.setHeader('Cache-Control', 'no-store');
  if (!riderDecisionsEnabled() || (path[2] ? req.method !== 'POST' : req.method !== 'GET')) {
    return sendJson(res, 404, { error: 'not_found' });
  }
  if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', `appeals:${address}`), 'auth'))) return;
  const token = /^Appeal ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
  const id = path[1]!;
  const scope = token ? await scopedAppealNotice(token, id, Date.now()) : null;
  if (!scope) return sendJson(res, 404, { error: 'not_found' });
  if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('account', `appeals:${id}`), 'auth_account'))) return;
  if (!path[2]) return sendJson(res, 200, { notice: scope.notice });
  const { statement } = await readJsonBody(req);
  // Body carriage time must not extend a short-lived credential.
  const now = Date.now();
  return sendAppealResult(res, await submitAppeal(scope.riderId, id, typeof statement === 'string' ? statement : '', now, token));
}

export async function handleRiderDecisions(ctx: RouteContext): Promise<unknown> {
  const { req, res, url, actorId } = ctx;
  if (!url.pathname.startsWith('/account/decisions')) return NOT_HANDLED;
  res.setHeader('Cache-Control', 'no-store');
  if (!riderDecisionsEnabled()) return sendJson(res, 404, { error: 'not_found' });
  if (url.pathname === '/account/decisions' && req.method === 'GET') {
    return sendJson(res, 200, { notices: await noticesForRider(actorId) });
  }
  const path = /^\/account\/decisions\/([a-f0-9-]{36})\/(read|appeal)$/i.exec(url.pathname);
  if (!path || req.method !== 'POST') return sendJson(res, 404, { error: 'not_found' });
  const id = path[1]!;
  if (path[2] === 'read') {
    const ok = await markNoticeRead(actorId, id, Date.now());
    return ok ? sendJson(res, 200, { ok }) : sendJson(res, 404, { error: 'not_found' });
  }
  const { statement } = await readJsonBody(req);
  return sendAppealResult(res, await submitAppeal(actorId, id, typeof statement === 'string' ? statement : '', Date.now()));
}

function sendAppealResult(res: RouteContext['res'], result: Awaited<ReturnType<typeof submitAppeal>>) {
  if (result.ok) return sendJson(res, 201, result);
  return sendJson(res, ({ not_found: 404, expired: 410, invalid_statement: 400, already_submitted: 409 })[result.error], result);
}
