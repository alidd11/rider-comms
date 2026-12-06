import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/server.ts';
import { AuthStore } from '../src/authStore.ts';
import { RideStore } from '../src/rideStore.ts';
import { PresenceStore } from '../src/presenceStore.ts';

class TestRides extends RideStore { override async getRideIdsForMember() { return []; } }
class TestPresence extends PresenceStore { override async getPairedRiderIds() { return []; } }

test('Apple account requests require current-session confirmation; password sessions keep the previous contract', async () => {
  const auth = new AuthStore();
  const apple = auth.createTestSession('apple-rider');
  const second = auth.createTestSession('apple-rider');
  const password = auth.createTestSession('password-rider');
  const claimedSessions = new Set<string>();
  const appleSession = (await auth.sessionIdForToken(apple.token))!;
  const deleted: string[] = [];
  const challengeId = 'a'.repeat(43);
  const app = createApp({
    authStore: auth,
    presenceStore: new TestPresence(),
    rideStore: new TestRides(),
    accountDeletionStore: { async deleteRider(id) { deleted.push(id); } },
    rateLimitStore: { async consume() { return { allowed: true, retryAfterSeconds: 0 }; } },
    socialActivityStore: { async touch() {}, async getFriendActivity() { return []; } },
    appleStepUp: {
      async sessionMethod(scope) { return scope.riderId === apple.riderId ? 'apple' : 'password'; },
      async issueStepUp(scope) {
        assert.deepEqual(scope, { riderId: apple.riderId, sessionId: appleSession, purpose: 'step_up' });
        return { challengeId, nonce: 'n'.repeat(43) };
      },
      async confirmStepUp(scope, proof) {
        assert.equal(proof.challengeId, challengeId);
        if (scope.sessionId !== appleSession) return false;
        claimedSessions.add(scope.sessionId);
        return true;
      },
      async recentlyConfirmed(scope) { return claimedSessions.has(scope.sessionId); },
    },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  try {
    const address = app.address();
    assert(address && typeof address !== 'string');
    const send = (token: string, path: string, method = 'GET', body?: unknown) =>
      fetch('http://127.0.0.1:' + address.port + path, {
        method, headers: token ? { Authorization: 'Bearer ' + token } : {},
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    const raw = await send('', '/auth/apple/step-up/challenge', 'POST');
    assert.equal(raw.status, 401);
    assert.deepEqual(await (await send(apple.token, '/auth/export')).json(), { error: 'reauth_required', windowMs: 900_000 });
    assert.equal((await send(apple.token, '/auth/me', 'DELETE')).status, 403);
    assert.equal((await send(password.token, '/auth/apple/step-up/challenge', 'POST')).status, 403);
    assert.equal((await send(apple.token, '/auth/apple/step-up/challenge', 'POST')).status, 200);
    const proof = { challengeId, identityToken: 'synthetic', authorizationCode: 'synthetic', riderId: password.riderId };
    assert.equal((await send(second.token, '/auth/apple/step-up/complete', 'POST', proof)).status, 403);
    const result = await send(apple.token, '/auth/apple/step-up/complete', 'POST', proof);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal((await send(second.token, '/auth/me', 'DELETE')).status, 403);
    assert.deepEqual(deleted, []);
    assert.equal((await send(apple.token, '/auth/me', 'DELETE')).status, 200);
    assert.equal((await send(password.token, '/auth/me', 'DELETE')).status, 200);
    assert.deepEqual(deleted, [apple.riderId, password.riderId]);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((error) => error ? reject(error) : resolve()));
  }
});
