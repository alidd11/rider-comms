import type { RiderPasskeyManagement, RiderPasskeySignIn } from '../riderPasskeys.ts';
import { bearerToken, consumeRateLimit, rateLimitSubject, readJsonBody, RequestError, sendJson } from '../serverHttp.ts';
import { NOT_HANDLED, type PublicRouteContext, type RouteContext } from './context.ts';

/** The management namespace is authenticated; no passkey sign-in route is registered. */
export async function handleRiderPasskeyManagement(ctx: RouteContext, service?: RiderPasskeyManagement) {
  const { req, res, url, actorId, rateLimitStore } = ctx;
  const match = url.pathname === '/auth/passkeys' || url.pathname.startsWith('/auth/passkeys/');
  if (!match) return NOT_HANDLED;
  res.setHeader('Cache-Control', 'no-store');
  if (!service) return sendJson(res, 404, { error: 'not_found' });
  const operation = [
    ['GET', '/auth/passkeys', 'list'],
    ['POST', '/auth/passkeys/enrol/challenge', 'challenge'],
    ['POST', '/auth/passkeys/enrol/complete', 'complete'],
    ['POST', '/auth/passkeys/remove', 'remove'],
  ].find(([method, path]) => req.method === method && url.pathname === path)?.[2];
  if (!operation) return sendJson(res, 404, { error: 'not_found' });

  const bearer = bearerToken(req);
  try {
    if (operation !== 'list' &&
        !(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return;
    if (!await service.canManage(actorId, bearer, operation !== 'list')) {
      return sendJson(res, 403, { error: 'passkey_management_not_available' });
    }
    switch (operation) {
      case 'list':
        return sendJson(res, 200, { passkeys: await service.list(actorId, bearer) });
      case 'challenge': {
        const options = await service.beginRegistration(actorId, bearer);
        return options ? sendJson(res, 200, { options }) : sendJson(res, 409, { error: 'passkey_enrolment_unavailable' });
      }
      case 'complete': {
        const { credential } = await readJsonBody(req);
        return await service.completeRegistration(actorId, bearer, credential)
          ? sendJson(res, 201, { registered: true }) : sendJson(res, 400, { error: 'invalid_passkey' });
      }
      case 'remove': {
        const { id } = await readJsonBody(req);
        return await service.remove(actorId, bearer, id)
          ? sendJson(res, 200, { removed: true }) : sendJson(res, 404, { error: 'not_found' });
      }
    }
  } catch (error) {
    if (error instanceof RequestError) return sendJson(res, error.status, { error: 'invalid_passkey_request' });
    // Do not pass credential verification or database errors to request logging.
    return sendJson(res, 503, { error: 'passkey_management_unavailable' });
  }
}

/** A discoverable passkey signs in; the challenge never takes an account identifier. */
export async function handleRiderPasskeySignIn(ctx: PublicRouteContext, service?: RiderPasskeySignIn) {
  const { req, res, url, address, rateLimitStore, socialActivityStore } = ctx;
  if (req.method === 'GET' && url.pathname === '/auth/passkeys/availability') {
    res.setHeader('Cache-Control', 'no-store');
    return sendJson(res, 200, { enabled: Boolean(service) });
  }
  const challenge = url.pathname === '/auth/passkeys/sign-in/challenge';
  if (req.method !== 'POST' || (!challenge && url.pathname !== '/auth/passkeys/sign-in/complete')) return NOT_HANDLED;
  res.setHeader('Cache-Control', 'no-store');
  if (!service) return sendJson(res, 404, { error: 'not_found' });
  if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'auth'))) return;
  try {
    const body = await readJsonBody(req);
    if (challenge) return sendJson(res, 200, { options: await service.beginSignIn() });
    if (typeof body.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.challenge))
      return sendJson(res, 401, { error: 'invalid_passkey' });
    const session = await service.completeSignIn(body.challenge, body.credential);
    if (!session) return sendJson(res, 401, { error: 'invalid_passkey' });
    await socialActivityStore.touch(session.riderId).catch(() => undefined);
    return sendJson(res, 200, session);
  } catch (error) {
    if (error instanceof RequestError) return sendJson(res, error.status, { error: 'invalid_passkey_request' });
    return sendJson(res, 503, { error: 'passkey_signin_unavailable' });
  }
}
