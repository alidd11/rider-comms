import { createPrivateKey, createSecretKey } from 'node:crypto';
import { AppleIdentityService } from './appleIdentity.ts';
import { createAppleAccountStore } from './appleAccountStore.ts';
import { createPostgresAppleChallengeStore } from './appleSignInChallengeStore.ts';
import { createAppleSignInService } from './appleSignInService.ts';
import type { AppleLinkService } from './appleSignInService.ts';
import { createAppleLifecycle } from './appleLifecycle.ts';
import { runAppleRevocation } from './appleRevocationOutbox.ts';
import { getPool, withTransaction } from './db.ts';

const IOS_CLIENT_ID = 'com.ridercomms.app';

export function appleConfiguration(env: NodeJS.ProcessEnv) {
  const enabled = env.APPLE_SIGN_IN_ENABLED === 'true';
  const teamId = env.APPLE_SIGN_IN_TEAM_ID;
  const keyId = env.APPLE_SIGN_IN_KEY_ID;
  const pem = env.APPLE_SIGN_IN_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  const encodedKey = env.APPLE_SIGN_IN_REFRESH_KEY;
  if (!enabled && !teamId && !keyId && !pem && !encodedKey) return null;
  if (!teamId || !keyId || !pem || !encodedKey || !/^[A-Z0-9]{10}$/.test(teamId) ||
      !/^[A-Z0-9]{10}$/.test(keyId) || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) {
    throw new Error('Sign in with Apple configuration is incomplete');
  }
  let signingKey;
  try {
    signingKey = createPrivateKey(pem);
    if (signingKey.asymmetricKeyType !== 'ec' || signingKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('Wrong key curve');
    }
  } catch {
    throw new Error('Sign in with Apple signing key is invalid');
  }
  const bytes = Buffer.from(encodedKey, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== encodedKey) throw new Error('Sign in with Apple refresh key is invalid');
  return { enabled, identity: { clientId: IOS_CLIENT_ID, teamId, keyId, signingKey }, refreshKey: createSecretKey(bytes) };
}

type SignInRoutes = ReturnType<typeof createAppleSignInService>;
type AppleRuntime = {
  appleAuth?: SignInRoutes;
  appleLink?: AppleLinkService;
  appleStepUp: Pick<SignInRoutes, 'sessionMethod' | 'recentlyConfirmed' | 'issueStepUp' | 'confirmStepUp'>;
  appleLifecycle?: ReturnType<typeof createAppleLifecycle>;
  cleanup?: () => Promise<void>;
  revoke?: () => ReturnType<typeof runAppleRevocation>;
};

export function createAppleRuntime(env: NodeJS.ProcessEnv): AppleRuntime {
  const options = appleConfiguration(env);
  // Even if provider keys are absent, the session method must not fall
  // back to password for an existing Apple session.
  const sessionMethod = async ({ riderId, sessionId }: { riderId: string; sessionId: string }) => {
    const { rows } = await getPool().query<{ sign_in_method: 'apple' | 'password' | 'passkey' }>(
      'SELECT sign_in_method FROM account_sessions WHERE id = $1 AND user_id = $2 AND expires_at > now()', [sessionId, riderId],
    );
    const method = rows[0]?.sign_in_method;
    return method === 'passkey' ? 'password' : method ?? null;
  };
  if (!options) return {
    appleStepUp: {
      sessionMethod,
      async recentlyConfirmed() { return false; },
      async issueStepUp(): Promise<never> { throw new Error('Apple service unavailable'); },
      async confirmStepUp(): Promise<never> { throw new Error('Apple service unavailable'); },
    },
  };
  const provider = new AppleIdentityService(options.identity);
  const clientId = options.identity.clientId;
  const store = createAppleAccountStore(withTransaction, clientId, options.refreshKey);
  const routes = createAppleSignInService(
    createPostgresAppleChallengeStore(getPool()), provider, store,
  );
  const cleanup = async () => {
    await getPool().query('DELETE FROM apple_sign_in_challenges WHERE expires_at <= $1', [Date.now()]);
    // Valid notices older than 30d are refused; retention this long keeps retries idempotent.
    await getPool().query('DELETE FROM apple_lifecycle_events WHERE processed_at <= $1', [Date.now() - 31 * 86_400_000]);
  };
  return {
    ...(options.enabled && { appleAuth: routes }),
    ...(options.enabled && env.APPLE_ACCOUNT_LINKING_ENABLED === 'true' && { appleLink: routes }),
    appleStepUp: routes,
    appleLifecycle: createAppleLifecycle(withTransaction, provider, clientId),
    cleanup,
    revoke: async () => runAppleRevocation(getPool(), provider, clientId, options.refreshKey),
  };
}
