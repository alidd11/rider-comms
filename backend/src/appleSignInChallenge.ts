import { createHash, randomBytes } from 'node:crypto';

const TTL_MS = 5 * 60_000;
const WIRE_ID = /^[A-Za-z0-9_-]{43}$/;

export type AppleChallengeScope =
  | { purpose: 'signup' | 'login' }
  | { purpose: 'link' | 'step_up'; riderId: string; sessionId: string };

export interface AppleChallengeRecord {
  idHash: string;
  /** The exact server-chosen value to send to Apple and later compare with the signed nonce claim. */
  expectedNonce: string;
  scopeHash: string;
  expiresAt: number;
}

/** Dormant persistence contract. Production must implement this in shared durable storage. */
export interface AppleChallengeStore {
  insert(record: AppleChallengeRecord): Promise<void>;
  find(idHash: string): Promise<AppleChallengeRecord | undefined>;
  /** Atomically delete and return true ONLY for the exact unexpired record. Never implement as read then delete. */
  consumeIfCurrent(record: AppleChallengeRecord, now: number): Promise<boolean>;
}

export class AppleChallengeRejectedError extends Error {
  constructor() {
    super('invalid_apple_challenge');
    this.name = 'AppleChallengeRejectedError';
  }
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function bindScope(scope: AppleChallengeScope): string {
  switch (scope.purpose) {
    case 'signup':
    case 'login':
      return hash(JSON.stringify([scope.purpose]));
    case 'link':
    case 'step_up':
      // Values must come from the authenticated request context, never its body.
      if (typeof scope.riderId !== 'string' || !scope.riderId || scope.riderId.length > 255
        || typeof scope.sessionId !== 'string' || !scope.sessionId || scope.sessionId.length > 255) {
        throw new AppleChallengeRejectedError();
      }
      return hash(JSON.stringify([scope.purpose, scope.riderId, scope.sessionId]));
    default:
      throw new AppleChallengeRejectedError();
  }
}

/**
 * No Apple/network/session side effects. The verifier callback must check the
 * signed nonce and finish same-subject code exchange before returning evidence.
 * Only a successful redemption permits any later account or session mutation.
 */
export function createAppleSignInChallenges<T>(
  store: AppleChallengeStore,
  verify: (assertion: unknown, expectedNonce: string) => Promise<T>,
  now: () => number = Date.now,
) {
  return {
    async issue(scope: AppleChallengeScope): Promise<{ challengeId: string; nonce: string }> {
      const scopeHash = bindScope(scope);
      const challengeId = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      await store.insert({
        idHash: hash(challengeId),
        expectedNonce: nonce,
        scopeHash,
        expiresAt: now() + TTL_MS,
      });
      return { challengeId, nonce };
    },

    async redeem(challengeId: unknown, scope: AppleChallengeScope, assertion: unknown): Promise<T> {
      if (typeof challengeId !== 'string' || !WIRE_ID.test(challengeId)) {
        throw new AppleChallengeRejectedError();
      }
      const idHash = hash(challengeId);
      const scopeHash = bindScope(scope);
      const record = await store.find(idHash);
      if (!record || record.idHash !== idHash || record.scopeHash !== scopeHash || record.expiresAt <= now()) {
        throw new AppleChallengeRejectedError();
      }
      const result = await verify(assertion, record.expectedNonce);
      if (!await store.consumeIfCurrent(record, now())) throw new AppleChallengeRejectedError();
      return result;
    },
  };
}
