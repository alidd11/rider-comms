import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppleAuthorizationFlow, type AppleNativeProof } from '../src/auth/appleAuthorizationFlow.ts';

const challengeId = 's'.repeat(43);
const nonce = 'n'.repeat(43);
const proof: AppleNativeProof = { state: challengeId, identityToken: 'synthetic.jwt.token', authorizationCode: 'synthetic-code' };

function fixture(overrides: Partial<Parameters<typeof createAppleAuthorizationFlow<string>>[0]> = {}) {
  const sent: unknown[] = [];
  const requests: unknown[] = [];
  const issues: string[] = [];
  const flow = createAppleAuthorizationFlow({
    available: async () => true,
    issue: async (purpose) => { issues.push(purpose); return { challengeId, nonce }; },
    authorize: async (options) => { requests.push(options); return proof; },
    redeem: async (input) => { sent.push(input); return 'server-session'; },
    ...overrides,
  });
  return { flow, sent, requests, issues };
}

test('signup asks only for email; returning login needs no claimed email', async () => {
  for (const purpose of ['signup', 'login'] as const) {
    const f = fixture();
    assert.deepEqual(await f.flow.run(purpose), { status: 'authenticated', session: 'server-session' });
    assert.deepEqual(f.issues, [purpose]);
    assert.deepEqual(f.requests, [{ nonce, state: challengeId, requestEmail: purpose === 'signup' }]);
    assert.deepEqual(f.sent, [{ purpose, challengeId, identityToken: proof.identityToken, authorizationCode: proof.authorizationCode }]);
  }
});

test('unsupported native sign-in does not request a challenge', async () => {
  const f = fixture({ available: async () => false });
  assert.deepEqual(await f.flow.run('login'), { status: 'unavailable' });
  assert.deepEqual(f.issues, []);
});

test('native cancellation is silent and releases the pending attempt', async () => {
  let cancel = true;
  const f = fixture({ authorize: async () => {
    if (cancel) { cancel = false; throw { code: 'ERR_REQUEST_CANCELED' }; }
    return proof;
  } });
  assert.deepEqual(await f.flow.run('login'), { status: 'cancelled' });
  assert.deepEqual(f.sent, []);
  assert.equal((await f.flow.run('login')).status, 'authenticated');
});

test('does not forward a mismatched state, missing proof, or malformed server challenge', async () => {
  for (const invalid of [{ ...proof, state: null }, { ...proof, state: 'other-state' }, { ...proof, authorizationCode: null }, { ...proof, identityToken: '' }, { ...proof, identityToken: 'with space' }]) {
    const f = fixture({ authorize: async () => invalid });
    assert.deepEqual(await f.flow.run('login'), { status: 'invalid-response' });
    assert.deepEqual(f.sent, []);
  }
  const f = fixture({ issue: async () => ({ challengeId, nonce: 'short' }) });
  assert.deepEqual(await f.flow.run('signup'), { status: 'invalid-response' });
  assert.deepEqual(f.requests, []);
});

test('double taps cannot open another native sheet, and late proof after leaving is ignored', async () => {
  let open!: () => void;
  let resolve!: (value: AppleNativeProof) => void;
  const opened = new Promise<void>(r => { open = r; });
  const sheet = new Promise<AppleNativeProof>(r => { resolve = r; });
  const f = fixture({ authorize: async () => { open(); return sheet; } });
  const result = f.flow.run('signup');
  await opened;
  assert.deepEqual(await f.flow.run('login'), { status: 'busy' });
  f.flow.cancel();
  resolve(proof);
  assert.deepEqual(await result, { status: 'cancelled' });
  assert.deepEqual(f.sent, []);
});

test('leaving during redemption aborts the request and never returns a stale session', async () => {
  let started!: () => void;
  let resolve!: (value: string) => void;
  let forwarded: AbortSignal | undefined;
  const ready = new Promise<void>(r => { started = r; });
  const reply = new Promise<string>(r => { resolve = r; });
  const f = fixture({ redeem: async (_proof, signal) => { forwarded = signal; started(); return reply; } });
  const result = f.flow.run('login');
  await ready;
  f.flow.cancel();
  assert.equal(forwarded?.aborted, true);
  resolve('discarded-session');
  assert.deepEqual(await result, { status: 'cancelled' });
});

test('does not expose provider or server error details', async () => {
  const f = fixture({ redeem: async () => { throw new Error('raw secret-looking message'); } });
  assert.deepEqual(await f.flow.run('login'), { status: 'failed' });
});
