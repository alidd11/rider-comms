import type { AppleIdentityService } from './appleIdentity.ts';
import { createAppleSignInChallenges } from './appleSignInChallenge.ts';
import type { AppleChallengeStore, AppleChallengeScope } from './appleSignInChallenge.ts';
import type { createAppleAccountStore } from './appleAccountStore.ts';
import type { AppleAuthService } from './routes/appleAuth.ts';

export function createAppleSignInService(
  challenges: AppleChallengeStore,
  provider: Pick<AppleIdentityService, 'authorize'>,
  accounts: ReturnType<typeof createAppleAccountStore>,
): AppleAuthService & {
  recentlyConfirmed: ReturnType<typeof createAppleAccountStore>['recentlyConfirmed'];
  sessionMethod: ReturnType<typeof createAppleAccountStore>['sessionMethod'];
  issueStepUp(scope: Extract<AppleChallengeScope, { purpose: 'link' | 'step_up' }>): Promise<{ challengeId: string; nonce: string }>;
  confirmStepUp(scope: Extract<AppleChallengeScope, { purpose: 'link' | 'step_up' }>, proof: { challengeId: unknown; identityToken: unknown; authorizationCode: unknown }): Promise<boolean>;
} {
  const stepUpScope = (scope: Extract<AppleChallengeScope, { purpose: 'link' | 'step_up' }>) => ({
    purpose: 'step_up' as const, riderId: scope.riderId, sessionId: scope.sessionId,
  });
  const flow = createAppleSignInChallenges(challenges, (assertion, nonce) => {
    if (!assertion || typeof assertion !== 'object') throw new TypeError('Missing Apple proof');
    const proof = assertion as { identityToken?: unknown; authorizationCode?: unknown };
    return provider.authorize({ identityToken: proof.identityToken, authorizationCode: proof.authorizationCode }, nonce);
  });
  return {
    sessionMethod: accounts.sessionMethod,
    recentlyConfirmed: accounts.recentlyConfirmed,
    issueStepUp: (scope) => flow.issue(stepUpScope(scope)),
    async confirmStepUp(scope, proof) {
      const authorizationStarted = Date.now();
      return accounts.confirmSensitiveAction(await flow.redeem(proof.challengeId, stepUpScope(scope), proof), scope, authorizationStarted);
    },
    issue: (purpose) => flow.issue({ purpose }),
    async complete({ purpose, challengeId, identityToken, authorizationCode, signup }) {
      const authorizationStarted = Date.now();
      const grant = await flow.redeem(challengeId, { purpose }, { identityToken, authorizationCode });
      return accounts.complete(grant, purpose === 'signup' ? signup : undefined, authorizationStarted);
    },
  };
}
