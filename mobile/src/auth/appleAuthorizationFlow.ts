/**
 * Native Sign in with Apple handshake. The native adapter and endpoints
 * are injected by the signed-in app; this module never stores credentials.
 * The server, not the client, verifies identity and allocates sessions.
 */
const WIRE_ID = /^[A-Za-z0-9_-]{43}$/;
const MAX_TOKEN_LENGTH = 16_384;
const MAX_CODE_LENGTH = 4_096;

export type ApplePublicPurpose = 'login' | 'signup';
export type ApplePublicChallenge = { challengeId: string; nonce: string };
export type AppleNativeProof = { state: string | null; identityToken: string | null; authorizationCode: string | null };

interface AppleAuthorizationDependencies<Session, Purpose extends ApplePublicPurpose | 'step_up' | 'link'> {
  available: () => Promise<boolean>;
  issue: (purpose: Purpose, signal: AbortSignal) => Promise<ApplePublicChallenge>;
  authorize: (options: { nonce: string; state: string; requestEmail: boolean }) => Promise<AppleNativeProof>;
  redeem: (proof: { purpose: Purpose; challengeId: string; identityToken: string; authorizationCode: string }, signal: AbortSignal) => Promise<Session>;
}

type AppleFlowResult<Session> =
  | { status: 'authenticated'; session: Session }
  | { status: 'busy' | 'unavailable' | 'cancelled' | 'invalid-response' | 'failed' };

function wasNativeCancellation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ERR_REQUEST_CANCELED');
}

function validProof(value: string | null, maxLength: number): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= maxLength && !/\s/.test(value);
}

export function createAppleAuthorizationFlow<Session, Purpose extends ApplePublicPurpose | 'step_up' | 'link' = ApplePublicPurpose>(dependencies: AppleAuthorizationDependencies<Session, Purpose>) {
  let current: AbortController | null = null;
  return {
    // Call when leaving the auth screen or switching auth mode. iOS owns the
    // sheet, but a late result from it must not enter the discarded screen.
    cancel() {
      current?.abort();
    },
    async run(purpose: Purpose): Promise<AppleFlowResult<Session>> {
      if (current) return { status: 'busy' };
      const attempt = new AbortController();
      current = attempt;
      try {
        if (!(await dependencies.available())) {
          return { status: attempt.signal.aborted ? 'cancelled' : 'unavailable' };
        }
        if (attempt.signal.aborted) return { status: 'cancelled' };
        const { challengeId, nonce } = await dependencies.issue(purpose, attempt.signal);
        if (attempt.signal.aborted) return { status: 'cancelled' };
        if (typeof challengeId !== 'string' || typeof nonce !== 'string' || !WIRE_ID.test(challengeId) || !WIRE_ID.test(nonce)) {
          return { status: 'invalid-response' };
        }
        // The native adapter requests EMAIL on signup only; returning login
        // does not need an address or a native user identifier.
        const proof = await dependencies.authorize({ nonce, state: challengeId, requestEmail: purpose === 'signup' });
        if (attempt.signal.aborted) return { status: 'cancelled' };
        if (proof.state !== challengeId || !validProof(proof.identityToken, MAX_TOKEN_LENGTH) || !validProof(proof.authorizationCode, MAX_CODE_LENGTH)) {
          return { status: 'invalid-response' };
        }
        const session = await dependencies.redeem({
          purpose, challengeId, identityToken: proof.identityToken, authorizationCode: proof.authorizationCode,
        }, attempt.signal);
        // An already-sent redemption may have completed server-side. Do
        // not persist or apply its session after the user left this flow.
        if (attempt.signal.aborted) return { status: 'cancelled' };
        return { status: 'authenticated', session };
      } catch (error) {
        return { status: attempt.signal.aborted || wasNativeCancellation(error) ? 'cancelled' : 'failed' };
      } finally {
        current = null;
      }
    },
  };
}
