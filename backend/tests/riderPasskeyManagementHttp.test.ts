import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { AuthStore } from '../src/authStore.ts';
import type { RiderPasskeyManagement } from '../src/riderPasskeys.ts';
import { createApp } from '../src/server.ts';

const root = '/auth/passkeys';
const challenge = root + '/enrol/challenge';
const complete = root + '/enrol/complete';
const remove = root + '/remove';

test('rider passkey management is default off and only exposes owner-scoped, password-confirmed enrolment', async () => {
  const auth = new AuthStore();
  const rider = auth.createTestSession('synthetic-rider');
  const stale = auth.createTestSession(rider.riderId);
  const other = auth.createTestSession('different-rider');
  const operations: string[] = [];
  const service: RiderPasskeyManagement = {
    async canManage(id, bearer, fresh) {
      return id === rider.riderId && (bearer === rider.token || (!fresh && bearer === stale.token));
    },
    async list(id) { operations.push('list:' + id); return []; },
    async beginRegistration(id) { operations.push('enrol:' + id); return null; },
    async completeRegistration(id, _bearer, _credential) { operations.push('complete:' + id); return true; },
    async remove(id, _bearer, _key) { operations.push('remove:' + id); return true; },
  };
  let limited = false;
  const common = {
    authStore: auth,
    rateLimitStore: { async consume(_subject: string, action: string) { return { allowed: !(limited && action === 'auth'), retryAfterSeconds: 1 }; } },
    socialActivityStore: { async touch() {}, async getFriendActivity() { return []; } },
  };
  const off = createApp(common);
  const stage = createApp({ ...common, riderPasskeyManagement: service });
  for (const app of [off, stage]) {
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
  }
  const request = (app: typeof stage, token: string, path: string, method = 'GET', body?: string) => {
    const address = app.address();
    assert(address && typeof address !== 'string');
    return fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: token ? { Authorization: 'Bearer ' + token } : {}, ...(body !== undefined && { body }),
    });
  };
  try {
    const disabled = await request(off, rider.token, root);
    assert.equal(disabled.status, 404);
    assert.equal(disabled.headers.get('cache-control'), 'no-store');
    assert.equal((await request(stage, '', root)).status, 401);
    assert.equal((await request(stage, other.token, root)).status, 403);
    assert.equal((await request(stage, stale.token, challenge, 'POST')).status, 403);
    assert.equal((await request(stage, rider.token, root + '/sign-in', 'POST')).status, 404);
    assert.deepEqual(operations, []);
    const metadata = await request(stage, stale.token, root);
    assert.equal(metadata.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await metadata.json(), { passkeys: [] });
    assert.equal((await request(stage, rider.token, challenge, 'POST')).status, 409);
    limited = true;
    assert.equal((await request(stage, rider.token, complete, 'POST', '{}')).status, 429);
    limited = false;
    assert.equal((await request(stage, rider.token, complete, 'POST', 'not json')).status, 400);
    assert.equal((await request(stage, rider.token, complete, 'POST', JSON.stringify({ credential: {}, riderId: other.riderId }))).status, 201);
    assert.equal((await request(stage, rider.token, remove, 'POST', JSON.stringify({ id: 'test-key', riderId: other.riderId }))).status, 200);
    assert.deepEqual(operations, ['list:', 'enrol:', 'complete:', 'remove:'].map(prefix => prefix + rider.riderId));
  } finally {
    await Promise.all([off, stage].map(app => new Promise<void>((resolve, reject) => app.close(error => error ? reject(error) : resolve()))));
  }
});


test('discoverable sign-in is default off and uses the same generic rejection for an unusable assertion', async () => {
  let rateLimited = false;
  const attempts: unknown[] = [];
  const challenge = 'a'.repeat(43);
  const common = {
    rateLimitStore: { async consume(_subject: string, action: string) { return { allowed: !(rateLimited && action === 'auth'), retryAfterSeconds: 1 }; } },
    socialActivityStore: { async touch() {}, async getFriendActivity() { return []; } },
  };
  const off = createApp(common);
  const stage = createApp({ ...common, riderPasskeySignIn: {
    async beginSignIn() { return { challenge, rpId: 'riders.example.test', userVerification: 'required' }; },
    async completeSignIn(challengeValue, credential) {
      if ((credential as { id?: string } | null)?.id === 'fixture-unavailable') throw new Error('fixture provider unavailable');
      attempts.push([challengeValue, credential]);
      return (credential as { id?: string } | null)?.id === 'fixture'
        ? { riderId: 'synthetic-rider', token: 'test-session', emailVerified: true, termsAccepted: true } : null;
    },
  } });
  for (const app of [off, stage]) {
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
  }
  const request = (app: typeof stage, path: string, body?: string) => {
    const address = app.address();
    assert(address && typeof address !== 'string');
    return fetch(`http://127.0.0.1:${address.port}${root}${path}`, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    });
  };
  try {
    const disabled = await request(off, '/availability');
    assert.equal(disabled.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await disabled.json(), { enabled: false });
    assert.equal((await request(off, '/sign-in/challenge', '{}')).status, 404);
    assert.deepEqual(await (await request(stage, '/availability')).json(), { enabled: true });
    const optionResponse = await request(stage, '/sign-in/challenge', '{}');
    assert.equal(optionResponse.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await optionResponse.json(), { options: { challenge, rpId: 'riders.example.test', userVerification: 'required' } });
    assert.equal((await request(stage, '/sign-in/challenge', 'not-json')).status, 400);
    rateLimited = true;
    assert.equal((await request(stage, '/sign-in/complete', '{}')).status, 429);
    rateLimited = false;
    for (const input of [{ challenge: 'malformed' }, { challenge, credential: null }]) {
      const result = await request(stage, '/sign-in/complete', JSON.stringify(input));
      assert.equal(result.status, 401);
      assert.deepEqual(await result.json(), { error: 'invalid_passkey' });
    }
    const unavailable = await request(stage, '/sign-in/complete', JSON.stringify({ challenge, credential: { id: 'fixture-unavailable' } }));
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'passkey_signin_unavailable' });
    const session = await request(stage, '/sign-in/complete', JSON.stringify({ challenge, credential: { id: 'fixture' } }));
    assert.equal(session.status, 200);
    assert.deepEqual(await session.json(), { riderId: 'synthetic-rider', token: 'test-session', emailVerified: true, termsAccepted: true });
    assert.deepEqual(attempts, [[challenge, null], [challenge, { id: 'fixture' }]]);
  } finally {
    await Promise.all([off, stage].map(app => new Promise<void>((resolve, reject) => app.close(error => error ? reject(error) : resolve()))));
  }
});
