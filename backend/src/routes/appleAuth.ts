import { suspendedNoticeForProof } from '../decisionNoticeStore.ts';
import type { LoginSession } from '../authStore.ts';
import { appSwitches } from '../appSwitches.ts';
import { AppleIdentityError } from '../appleIdentity.ts';
import { AppleChallengeRejectedError } from '../appleSignInChallenge.ts';
import { consumeRateLimit, rateLimitSubject, readJsonBody, sendJson } from '../serverHttp.ts';
import type { PublicRouteContext } from './context.ts';

type Purpose = 'signup' | 'login';
type AppleAuthInput = {
  purpose: Purpose; challengeId: string; identityToken: string; authorizationCode: string;
  signup?: { username: string; acceptTerms: true; ageConfirmed: true };
};
type Failure = 'signup_required' | 'email_conflict' | 'username_taken' | 'account_suspended' | 'email_required' | 'invalid_username';

/** An implementation must verify provider evidence and account lifecycle before it can issue a session. */
export interface AppleAuthService {
  issue(purpose: Purpose): Promise<{ challengeId: string; nonce: string }>;
  complete(input: AppleAuthInput): Promise<LoginSession | { error: Failure; provenRiderId?: string }>;
}

const wireId = /^[A-Za-z0-9_-]{43}$/;
const usernamePattern = /^[A-Za-z0-9_]{3,20}$/;
function token(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/\s/.test(value);
}

export async function handleAppleAuth(ctx: PublicRouteContext, service?: AppleAuthService): Promise<boolean> {
  const { req, res, url, address, rateLimitStore, socialActivityStore } = ctx;
  if (req.method === 'GET' && url.pathname === '/auth/apple/availability') {
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, { enabled: Boolean(service) });
    return true;
  }
  const challenge = url.pathname === '/auth/apple/challenge';
  if (req.method !== 'POST' || (!challenge && url.pathname !== '/auth/apple/complete')) return false;
  res.setHeader('Cache-Control', 'no-store');
  if (!service) {
    sendJson(res, 404, { error: 'apple_unavailable' });
    return true;
  }
  const subject = rateLimitSubject('ip', address);
  if (!(await consumeRateLimit(res, rateLimitStore, subject, 'auth'))) return true;
  const body = await readJsonBody(req);
  const { purpose, challengeId, identityToken, authorizationCode } = body;
  if (purpose !== 'signup' && purpose !== 'login') {
    sendJson(res, 400, { error: 'invalid_apple_purpose' });
    return true;
  }
  if (purpose === 'signup' && !challenge) {
    if (!(await consumeRateLimit(res, rateLimitStore, subject, 'signup_ip'))) return true;
    if (!(await appSwitches.isOn('signups'))) {
      sendJson(res, 403, { error: 'signups_paused' });
      return true;
    }
  }
  try {
    if (challenge) {
      const { challengeId, nonce } = await service.issue(purpose);
      sendJson(res, 200, { challengeId, nonce });
      return true;
    }
    if (typeof challengeId !== 'string' || !wireId.test(challengeId) ||
        !token(identityToken, 16_384) || !token(authorizationCode, 2_048)) {
      sendJson(res, 400, { error: 'invalid_apple_credential' });
      return true;
    }
    let signup: AppleAuthInput['signup'];
    if (purpose === 'signup') {
      if (body.acceptTerms !== true || body.ageConfirmed !== true ||
          typeof body.username !== 'string' || !usernamePattern.test(body.username)) {
        sendJson(res, 400, { error: 'invalid_apple_signup' });
        return true;
      }
      signup = { username: body.username, acceptTerms: true, ageConfirmed: true };
    }
    const result = await service.complete({ purpose, challengeId, identityToken, authorizationCode, ...(signup ? { signup } : {}) });
    if ('error' in result) {
      const proof = result.error === 'account_suspended' && result.provenRiderId
        ? await suspendedNoticeForProof(result.provenRiderId, Date.now()) : null;
      sendJson(res, result.error === 'account_suspended' ? 403 : 409, { error: result.error, ...proof });
      return true;
    }
    // The normal profile endpoint initializes profiles on first use. Do not
    // discard a valid, already committed session on an optional activity write.
    await socialActivityStore.touch(result.riderId).catch(() => undefined);
    const { riderId, token: sessionToken, emailVerified, termsAccepted } = result;
    sendJson(res, purpose === 'signup' ? 201 : 200, { riderId, token: sessionToken, emailVerified, termsAccepted });
  } catch (error) {
    if (error instanceof AppleChallengeRejectedError || (error instanceof AppleIdentityError && error.code === 'invalid_apple_credential')) {
      sendJson(res, 401, { error: 'invalid_apple_credential' });
    } else if (error instanceof AppleIdentityError) {
      sendJson(res, 503, { error: 'apple_unavailable' });
    } else {
      // Unlike standard route errors, do not send an identity-provider or SQL
      // error to a logger that might include credential-bearing details.
      sendJson(res, 503, { error: 'apple_unavailable' });
    }
  }
  return true;
}
