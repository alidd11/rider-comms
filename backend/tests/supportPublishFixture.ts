import type { AuthStore } from '../src/authStore.ts';
import type { RateLimitStore } from '../src/rateLimitStore.ts';
import type { createRiderSupportMessageStore } from '../src/riderSupportMessages.ts';
import { rateLimitSubject } from '../src/serverHttp.ts';

type Publisher = NonNullable<ReturnType<typeof createRiderSupportMessageStore>>;
type FixtureCommand = {
  caseId: string; expectedVersion: number; preparationId: string; reference: string;
  message: unknown; reviewToken: unknown; confirmed: unknown;
};

/** Direct invocation only. This file is outside src/ and never bound to HTTP. */
export function createFixturePublishHandler(
  auth: Pick<AuthStore, 'riderForToken' | 'staffRole'>,
  rate: Pick<RateLimitStore, 'consume'>,
  store: Publisher,
) {
  return async (sessionToken: string, command: FixtureCommand) => {
    const actorId = await auth.riderForToken(sessionToken);
    if (!actorId) return { status: 401, body: { error: 'authentication_required' } };
    const role = await auth.staffRole(actorId);
    if (role !== 'admin' && role !== 'support') return { status: 404, body: { error: 'not_found' } };
    const limit = await rate.consume(rateLimitSubject('rider', actorId), 'staff_support_publish');
    if (!limit.allowed) return { status: 429, retryAfterSeconds: limit.retryAfterSeconds, body: { error: 'rate_limited' } };
    const result = await store.publish({ actorId, sessionToken, caseId: command.caseId,
      version: command.expectedVersion, preparationId: command.preparationId, reference: command.reference,
      message: command.message, reviewToken: command.reviewToken, confirmed: command.confirmed, now: Date.now() });
    if ('state' in result) return { status: result.state === 'published' ? 201 : 200, body: { state: result.state } };
    return { status: ({
      confirmation_required: 400, invalid_request: 400, staff_session_required: 403,
      reauth_required: 403, not_found: 404, stale_case: 409, reply_review_required: 409,
    })[result.error], body: { error: result.error } };
  };
}
