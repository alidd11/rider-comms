import { bearerToken, consumeRateLimit, rateLimitSubject, readJsonBody, RequestError, sendEmpty, sendJson } from '../serverHttp.ts';
import { exportRiderData } from '../accountExport.ts';
import { syncRecentRides, validateRecentRideBatch } from '../recentRideStore.ts';
import type { createAppleSignInService, AppleLinkService } from '../appleSignInService.ts';
import { AppleChallengeRejectedError } from '../appleSignInChallenge.ts';
import { AppleIdentityError } from '../appleIdentity.ts';
import { TERMS_VERSION } from '../authStore.ts';
import { NOT_HANDLED, STAFF_REAUTH_WINDOW_MS, ejectFromVoice, refuseWithoutRecentReauth, voiceMembershipsOf } from './context.ts';
import type { RouteContext } from './context.ts';

type AppleStepUp = Pick<ReturnType<typeof createAppleSignInService>, 'sessionMethod' | 'issueStepUp' | 'confirmStepUp' | 'recentlyConfirmed'>;

export async function handleAccountRoutes(ctx: RouteContext, appleStepUp?: AppleStepUp, appleLink?: AppleLinkService): Promise<unknown> {
  const { req, res, url, actorId, authStore, accountDeletionStore, rateLimitStore } = ctx;
  const methodAndScope = async () => {
    if (!appleStepUp) return { method: 'password' as const };
    const sessionId = await authStore.sessionIdForToken(bearerToken(req));
    if (!sessionId) return { method: null };
    const scope = { riderId: actorId, sessionId, purpose: 'step_up' as const };
    return { method: await appleStepUp.sessionMethod(scope), scope };
  };

  if (req.method === 'POST' && (url.pathname === '/auth/apple/step-up/challenge' || url.pathname === '/auth/apple/step-up/complete')) {
    res.setHeader('Cache-Control', 'no-store');
    if (!appleStepUp) return sendJson(res, 404, { error: 'apple_unavailable' });
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return;
    const { method, scope } = await methodAndScope();
    if (method !== 'apple' || !scope) return sendJson(res, 403, { error: 'apple_confirmation_unavailable' });
    try {
      if (url.pathname.endsWith('/challenge')) return sendJson(res, 200, await appleStepUp.issueStepUp(scope));
      const { challengeId, identityToken, authorizationCode } = await readJsonBody(req);
      if (typeof challengeId !== 'string' || challengeId.length !== 43 ||
          typeof identityToken !== 'string' || !identityToken || identityToken.length > 16_384 ||
          typeof authorizationCode !== 'string' || !authorizationCode || authorizationCode.length > 2_048) {
        return sendJson(res, 400, { error: 'invalid_apple_credential' });
      }
      const ok = await appleStepUp.confirmStepUp(scope, { challengeId, identityToken, authorizationCode });
      return sendJson(res, ok ? 200 : 403, ok ? { reauthenticated: true } : { error: 'apple_confirmation_failed' });
    } catch (error) {
      const invalid = error instanceof AppleChallengeRejectedError ||
        (error instanceof AppleIdentityError && error.code === 'invalid_apple_credential');
      return sendJson(res, invalid ? 403 : 503, { error: invalid ? 'apple_confirmation_failed' : 'apple_unavailable' });
    }
  }

  if (req.method === 'GET' && url.pathname === '/auth/apple/link/status') {
    res.setHeader('Cache-Control', 'no-store');
    if (!appleLink) return sendJson(res, 404, { error: 'apple_unavailable' });
    const sessionId = await authStore.sessionIdForToken(bearerToken(req));
    const status = sessionId
      ? await appleLink.linkStatus({ purpose: 'link', riderId: actorId, sessionId })
      : 'unavailable';
    return sendJson(res, 200, { status });
  }

  if (req.method === 'POST' && (url.pathname === '/auth/apple/link/challenge' || url.pathname === '/auth/apple/link/complete')) {
    res.setHeader('Cache-Control', 'no-store');
    if (!appleLink) return sendJson(res, 404, { error: 'apple_unavailable' });
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return true;
    try {
      const sessionId = await authStore.sessionIdForToken(bearerToken(req));
      if (!sessionId) return sendJson(res, 403, { error: 'apple_link_not_available_for_session' });
      const scope = { purpose: 'link' as const, riderId: actorId, sessionId };
      if (!await appleLink.canLink(scope)) return sendJson(res, 403, { error: 'apple_link_not_available_for_session' });
      if (url.pathname.endsWith('/challenge')) return sendJson(res, 200, await appleLink.issueLink(scope));
      const { challengeId, identityToken, authorizationCode } = await readJsonBody(req);
      const validToken = (value: unknown, max: number) =>
        typeof value === 'string' && value.length > 0 && value.length <= max && !/\s/.test(value);
      if (typeof challengeId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challengeId) ||
          !validToken(identityToken, 16_384) || !validToken(authorizationCode, 2_048)) {
        return sendJson(res, 400, { error: 'invalid_apple_credential' });
      }
      const connected = await appleLink.completeLink(scope, { challengeId, identityToken, authorizationCode });
      return connected
        ? sendJson(res, 200, { connected: true })
        : sendJson(res, 409, { error: 'apple_link_not_completed' });
    } catch (error) {
      if (error instanceof RequestError) return sendJson(res, error.status, { error: 'invalid_apple_credential' });
      const invalid = error instanceof AppleChallengeRejectedError ||
        (error instanceof AppleIdentityError && error.code === 'invalid_apple_credential');
      return sendJson(res, invalid ? 403 : 503, { error: invalid ? 'apple_link_not_completed' : 'apple_unavailable' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/auth/recent-rides/sync') {
    res.setHeader('Cache-Control', 'no-store');
    if (process.env.RIDER_RECENT_RIDES_SYNC_ENABLED !== 'true') return sendJson(res, 404, { error: 'recent_rides_unavailable' });
    const entries = validateRecentRideBatch(await readJsonBody(req));
    if (!entries) return sendJson(res, 400, { error: 'invalid_ride_summaries' });
    const result = await syncRecentRides(actorId, entries);
    return result === null
      ? sendJson(res, 403, { error: 'account_required' })
      : sendJson(res, 200, { entries: result });
  }
  if (req.method === 'GET' && url.pathname === '/auth/me') {
    const identity = await authStore.getIdentity(actorId);
    return sendJson(res, 200, {
      riderId: actorId,
      username: identity?.username ?? null,
      emailVerified: identity?.emailVerified ?? false,
      termsAccepted: identity?.termsAccepted ?? true,
      termsVersion: TERMS_VERSION,
      ...(appleStepUp && { confirmationMethod: (await methodAndScope()).method }),
    });
  }
  if (req.method === 'POST' && url.pathname === '/auth/accept-terms') {
    const body = await readJsonBody(req);
    const result = await authStore.acceptTerms(actorId, body.version);
    return 'error' in result ? sendJson(res, 409, { error: result.error, termsVersion: TERMS_VERSION }) : sendJson(res, 200, result);
  }
  if (req.method === 'GET' && url.pathname === '/auth/sessions') {
    return sendJson(res, 200, { sessions: await authStore.listSessions(actorId, bearerToken(req)) });
  }
  const sessionMatch = url.pathname.match(/^\/auth\/sessions\/([^/]+)$/);
  if (req.method === 'DELETE' && sessionMatch) {
    const removed = await authStore.revokeSession(actorId, decodeURIComponent(sessionMatch[1]));
    return removed ? sendEmpty(res, 204) : sendJson(res, 404, { error: 'session_not_found' });
  }
  if (req.method === 'POST' && url.pathname === '/auth/logout') {
    await authStore.revokeToken(bearerToken(req));
    return sendEmpty(res, 204);
  }
  // Staff re-enter their password before sensitive changes (STAFF_REAUTH_WINDOW_MS).
  if (req.method === 'POST' && url.pathname === '/auth/reauthenticate') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return;
    const body = await readJsonBody(req);
    const confirmed = await authStore.reauthenticate(actorId, bearerToken(req), body.password);
    return confirmed
      ? sendJson(res, 200, { reauthenticated: true, validForMs: STAFF_REAUTH_WINDOW_MS })
      : sendJson(res, 401, { error: 'invalid_credentials' });
  }
  // Disabled by default until password-confirming PWA and native clients ship.
  const requiresStepUp = async () => {
    const { method, scope } = await methodAndScope();
    if (method === null) {
      sendJson(res, 403, { error: 'confirmation_unavailable' });
      return true;
    }
    if (method === 'apple') {
      if (appleStepUp && scope && await appleStepUp.recentlyConfirmed(scope, STAFF_REAUTH_WINDOW_MS)) return false;
      sendJson(res, 403, { error: 'reauth_required', windowMs: STAFF_REAUTH_WINDOW_MS });
      return true;
    }
    return process.env.ACCOUNT_SENSITIVE_REAUTH_ENFORCED === 'true' && await refuseWithoutRecentReauth(ctx);
  };
  // Download my data: everything held about this rider, as one JSON file.
  if (req.method === 'GET' && url.pathname === '/auth/export') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return;
    if (await requiresStepUp()) return;
    const data = await exportRiderData(actorId);
    if (!data) return sendJson(res, 404, { error: 'not_found' });
    res.setHeader('Content-Disposition', `attachment; filename="rider-comms-data-${new Date().toISOString().slice(0, 10)}.json"`);
    return sendJson(res, 200, data);
  }
  if (req.method === 'GET' && url.pathname === '/auth/security-events') {
    return sendJson(res, 200, { events: await authStore.listSecurityEvents({ riderId: actorId, limit: 50 }) });
  }
  if (req.method === 'POST' && url.pathname === '/auth/resend-verification') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'verification_resend'))) return;
    const result = await authStore.resendVerification(actorId);
    if ('error' in result) return sendJson(res, result.error === 'not_found' ? 404 : 409, { error: result.error });
    return sendJson(res, 200, result);
  }
  if (req.method === 'DELETE' && url.pathname === '/auth/me') {
    if (await requiresStepUp()) return;
    // Read the voice rooms first: deletion removes the rows that say where
    // the rider is connected.
    const memberships = await voiceMembershipsOf(ctx, actorId);
    await accountDeletionStore.deleteRider(actorId);
    // A deleted account must not stay audible in rides or Nearby pairs.
    await ejectFromVoice(ctx, actorId, memberships);
    // Do not revoke the in-process token until the database transaction
    // commits. If deletion fails, the rider can retry instead of being
    // logged out while their durable account and data still exist.
    authStore.forgetRider(actorId);
    return sendJson(res, 200, {});
  }
  return NOT_HANDLED;
}
