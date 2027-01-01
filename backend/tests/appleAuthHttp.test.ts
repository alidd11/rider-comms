import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/server.ts';
import { AppleChallengeRejectedError } from '../src/appleSignInChallenge.ts';
import { AppleIdentityError } from '../src/appleIdentity.ts';
import type { AppleAuthService } from '../src/routes/appleAuth.ts';

const challengeId = 'a'.repeat(43);
const nonce = 'n'.repeat(43);
const proof = { challengeId, identityToken: 'synthetic.identity.token', authorizationCode: 'synthetic-code' };
function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
async function withApp<T>(service: AppleAuthService | undefined, run: (base: string) => Promise<T>, lifecycle?: { consume(payload: unknown): Promise<void> }): Promise<T> {
  const server: Server = createApp({
    appleAuth: service,
    appleLifecycle: lifecycle,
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


test('Apple notification HTTP entry point is disabled without a verifier', async () => {
  await withApp(undefined, async (url) => {
    const res = await fetch(url + '/auth/apple/notifications', post({ payload: 'signed-fixture' }));
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'apple_unavailable' });
  });
});

test('Apple notification receives only verified work and returns safe retry or input errors', async () => {
  const seen: unknown[] = [];
  await withApp(undefined, async (url) => {
    const route = url + '/v1/auth/apple/notifications';
    const ok = await fetch(route, post({ payload: 'signed-fixture' }));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await ok.json(), { received: true });
    const unverified = await fetch(route, post({ payload: 'unverified-fixture' }));
    assert.equal(unverified.status, 400);
    assert.deepEqual(await unverified.json(), { error: 'invalid_apple_notification' });
    const unavailable = await fetch(route, post({ payload: 'temporary-fixture' }));
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'apple_unavailable' });
    const malformed = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'invalid_apple_notification' });
    assert.deepEqual(seen, ['signed-fixture', 'unverified-fixture', 'temporary-fixture']);
  }, { async consume(payload) {
    seen.push(payload);
    if (payload === 'unverified-fixture') throw new AppleIdentityError('invalid_apple_credential');
    if (payload === 'temporary-fixture') throw new Error('private-fixture-error');
  } });
});


test('Apple route rejects malformed requests and returns generic provider failure messages', async () => {
  let calls = 0;
  let complete: AppleAuthService['complete'] = async () => ({ error: 'signup_required' });
  await withApp({
    async issue() { return { challengeId, nonce }; },
    async complete(input) { calls++; return complete(input); },
  }, async (url) => {
    const route = url + '/auth/apple/complete';
    assert.equal((await fetch(route, post({ ...proof, purpose: 'unknown' }))).status, 400);
    assert.equal((await fetch(route, post({ ...proof, challengeId: '', purpose: 'login' }))).status, 400);
    assert.equal(calls, 0);
    const request = () => fetch(route, post({ ...proof, purpose: 'login' }));
    const conflict = await request();
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: 'signup_required' });
    complete = async () => ({ error: 'account_suspended' });
    const suspended = await request();
    assert.equal(suspended.status, 403);
    assert.deepEqual(await suspended.json(), { error: 'account_suspended' });
    for (const [error, status, code] of [
      [new AppleChallengeRejectedError(), 401, 'invalid_apple_credential'],
      [new AppleIdentityError('apple_unavailable'), 503, 'apple_unavailable'],
      [new Error('private fixture failure'), 503, 'apple_unavailable'],
    ] as const) {
      complete = async () => { throw error; };
      const response = await request();
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { error: code });
    }
  });
});
