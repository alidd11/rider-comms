import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import {
  createAppleSignInChallenges,
  type AppleChallengeRecord,
  type AppleChallengeScope,
  type AppleChallengeStore,
} from '../src/appleSignInChallenge.ts';

const epoch = 1_800_000_000_000;
const login = { purpose: 'login' } as const;
const rejected = { name: 'AppleChallengeRejectedError', message: 'invalid_apple_challenge' };

function fixture(verify?: Parameters<typeof createAppleSignInChallenges<{ subject: string }>>[1]) {
  const db = new Map<string, AppleChallengeRecord>();
  let now = epoch;
  let verificationCalls = 0;
  const store: AppleChallengeStore = {
    async insert(record) { assert(!db.has(record.idHash)); db.set(record.idHash, { ...record }); },
    async find(idHash) { const record = db.get(idHash); return record && { ...record }; },
    async consumeIfCurrent(record, at) {
      const current = db.get(record.idHash);
      if (!current || current.expiresAt <= at || current.expiresAt !== record.expiresAt
        || current.scopeHash !== record.scopeHash || current.expectedNonce !== record.expectedNonce) return false;
      return db.delete(record.idHash);
    },
  };
  const challenges = createAppleSignInChallenges(store, async (assertion, expected) => {
    verificationCalls++;
    if (verify) return verify(assertion, expected);
    assert.equal(assertion, expected);
    return { subject: 'fixture-subject' };
  }, () => now);
  return { ...challenges, db, moveClock: (ms: number) => { now += ms; }, calls: () => verificationCalls };
}

test('issues separate random identifiers and nonces without storing the raw ID', async () => {
  const f = fixture();
  const one = await f.issue(login);
  const two = await f.issue(login);
  assert.equal(new Set([one.challengeId, one.nonce, two.challengeId, two.nonce]).size, 4);
  assert.match(one.challengeId, /^[A-Za-z0-9_-]{43}$/);
  assert.match(one.nonce, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!f.db.has(one.challengeId));
  assert.deepEqual(await f.redeem(one.challengeId, login, one.nonce), { subject: 'fixture-subject' });
  await assert.rejects(f.redeem(one.challengeId, login, one.nonce), rejected);
  assert.equal(f.calls(), 1);
});

test('binds exact purpose, actor and authenticated session before verification', async () => {
  const f = fixture();
  const scope = { purpose: 'link', riderId: 'rider-a', sessionId: 'session-a' } as const;
  const { challengeId, nonce } = await f.issue(scope);
  for (const attempted of [
    login, { purpose: 'step_up', riderId: 'rider-a', sessionId: 'session-a' },
    { ...scope, riderId: 'rider-b' }, { ...scope, sessionId: 'session-b' },
  ] satisfies AppleChallengeScope[]) {
    await assert.rejects(f.redeem(challengeId, attempted, nonce), rejected);
  }
  assert.equal(f.calls(), 0);
  await f.redeem(challengeId, scope, nonce);
});

test('rejects at expiry both before verification and if verification finishes after expiry', async () => {
  const f = fixture(async () => {
    f.moveClock(1);
    return { subject: 'fixture-subject' };
  });
  const { challengeId, nonce } = await f.issue(login);
  f.moveClock(5 * 60_000 - 1);
  await assert.rejects(f.redeem(challengeId, login, nonce), rejected);
  assert.equal(f.calls(), 1);
  await assert.rejects(f.redeem(challengeId, login, nonce), rejected);
  assert.equal(f.calls(), 1);
});

test('validates a signed fixture nonce, then atomically admits only one concurrent redemption', async () => {
  // Test-only RS256 fixture, matching the signed identity tests. Production
  // provider verification remains in AppleIdentityService.
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pack = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const f = fixture(async (assertion, expected) => {
    assert.equal(typeof assertion, 'string');
    const parts = (assertion as string).split('.');
    assert.equal(parts.length, 3);
    const [header, claims, signature] = parts;
    assert.ok(header && claims && signature);
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString('utf8')), { alg: 'RS256' });
    assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + claims), key.publicKey, Buffer.from(signature, 'base64url')));
    const payload = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
    assert.equal(payload.nonce, expected);
    assert(typeof payload.sub === 'string');
    return { subject: payload.sub };
  });
  const { challengeId, nonce } = await f.issue(login);
  const signFixture = (value: string) => {
    const signed = pack({ alg: 'RS256' }) + '.' + pack({ nonce: value, sub: 'signed-fixture' });
    return signed + '.' + sign('RSA-SHA256', Buffer.from(signed), key.privateKey).toString('base64url');
  };
  await assert.rejects(f.redeem(challengeId, login, signFixture('wrong nonce')));
  const token = signFixture(nonce);
  const [header, , signature] = token.split('.');
  await assert.rejects(f.redeem(challengeId, login, `${header}.${pack({ nonce, sub: 'tampered' })}.${signature}`));
  const outcomes = await Promise.allSettled([f.redeem(challengeId, login, token), f.redeem(challengeId, login, token)]);
  const accepted = outcomes.filter((item) => item.status === 'fulfilled');
  assert.deepEqual(accepted, [{ status: 'fulfilled', value: { subject: 'signed-fixture' } }]);
  assert.equal(outcomes.filter((item) => item.status === 'rejected').length, 1);
});

test('invalid scope or malformed challenge ID never reaches the verifier', async () => {
  const f = fixture();
  await assert.rejects(f.issue({ purpose: 'step_up', riderId: '', sessionId: 'fixture' }), rejected);
  await assert.rejects(f.issue({ purpose: 'unsupported' } as unknown as AppleChallengeScope), rejected);
  await assert.rejects(f.redeem('malformed', login, 'fixture'), rejected);
  assert.equal(f.calls(), 0);
  assert.equal(f.db.size, 0);
});
