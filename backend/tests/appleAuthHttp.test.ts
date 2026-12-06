import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/server.ts';
import type { AppleAuthService } from '../src/routes/appleAuth.ts';

const challengeId = 'a'.repeat(43);
const nonce = 'n'.repeat(43);
const proof = { challengeId, identityToken: 'synthetic.identity.token', authorizationCode: 'synthetic-code' };
function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
async function withApp<T>(service: AppleAuthService | undefined, run: (base: string) => Promise<T>): Promise<T> {
  const server: Server = createApp({
    appleAuth: service,
    rateLimitStore: { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    socialActivityStore: { touch: async () => undefined, getFriendActivity: async () => [] },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    return await run('http://127.0.0.1:' + address.port);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('real application has Apple disabled unless configured, and ordinary authentication is still routed', async () => {
  await withApp(undefined, async (url) => {
    const availability = await fetch(url + '/auth/apple/availability');
    assert.deepEqual(await availability.json(), { enabled: false });
    assert.equal(availability.headers.get('cache-control'), 'no-store');
    const challenge = await fetch(url + '/auth/apple/challenge', post({ purpose: 'login' }));
    assert.equal(challenge.status, 404);
    const password = await fetch(url + '/auth/login', post({}));
    assert.equal(password.status, 401);
    assert.deepEqual(await password.json(), { error: 'invalid_credentials' });
  });
});

test('enabled test service issues a challenge and matches the native wire format', async () => {
  let received: unknown;
  await withApp({
    async issue(purpose) { assert.equal(purpose, 'signup'); return { challengeId, nonce }; },
    async complete(input) {
      received = input;
      return { riderId: 'synthetic-1', token: 'synthetic-session', emailVerified: true, termsAccepted: true };
    },
  }, async (url) => {
    assert.deepEqual(await (await fetch(url + '/auth/apple/availability')).json(), { enabled: true });
    const challenge = await fetch(url + '/auth/apple/challenge', post({ purpose: 'signup' }));
    assert.deepEqual(await challenge.json(), { challengeId, nonce });
    const blocked = await fetch(url + '/auth/apple/complete', post({ ...proof, purpose: 'signup', username: 'new_rider', acceptTerms: true }));
    assert.equal(blocked.status, 400);
    assert.equal(received, undefined);
    const result = await fetch(url + '/auth/apple/complete', post({
      ...proof, purpose: 'signup', username: 'new_rider', acceptTerms: true, ageConfirmed: true,
    }));
    assert.equal(result.status, 201);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), { riderId: 'synthetic-1', token: 'synthetic-session', emailVerified: true, termsAccepted: true });
    assert.deepEqual(received, { ...proof, purpose: 'signup', signup: { username: 'new_rider', acceptTerms: true, ageConfirmed: true } });
    const returning = await fetch(url + '/auth/apple/complete', post({ ...proof, purpose: 'login' }));
    assert.equal(returning.status, 200);
    assert.deepEqual(received, { ...proof, purpose: 'login' });
  });
});
