import type { AppleIdentityService } from './appleIdentity.ts';
import { createAppleSignInChallenges } from './appleSignInChallenge.ts';
import type { AppleChallengeStore, AppleChallengeScope } from './appleSignInChallenge.ts';
import type { createAppleAccountStore } from './appleAccountStore.ts';
import type { AppleAuthService } from './routes/appleAuth.ts';

type LinkScope = { purpose: 'link'; riderId: string; sessionId: string };
type LinkProof = { challengeId: unknown; identityToken: unknown; authorizationCode: unknown };

export interface AppleLinkService {
  linkStatus(scope: LinkScope): Promise<'ready' | 'connected' | 'unavailable'>;
  canLink(scope: LinkScope): Promise<boolean>;
  issueLink(scope: LinkScope): Promise<{ challengeId: string; nonce: string }>;
  completeLink(scope: LinkScope, proof: LinkProof): Promise<boolean>;
}

export function createAppleSignInService(
  challenges: AppleChallengeStore,
  provider: Pick<AppleIdentityService, 'authorize'>,
  accounts: ReturnType<typeof createAppleAccountStore>,
): AppleAuthService & AppleLinkService & {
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
    linkStatus: accounts.linkStatus,
    canLink: accounts.canLink,
    issueLink: (scope) => flow.issue(scope),
    async completeLink(scope, proof) {
      const grant = await flow.redeem(proof.challengeId, scope, proof);
      return accounts.link(grant, scope);
    },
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
