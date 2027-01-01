import assert from 'node:assert/strict';
import { createSecretKey, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createAppleAccountStore } from '../src/appleAccountStore.ts';
import { ensureMigrated, getPool, withTransaction } from '../src/db.ts';

const fixtureDb = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const localFixture = Boolean(fixtureDb && ['127.0.0.1', 'localhost', '[::1]'].includes(fixtureDb.hostname)
  && fixtureDb.pathname === '/rider_comms_test');

test('Apple sign-in keeps a suspended synthetic account closed and respects the decision-notice rollout', {
  skip: !localFixture && 'requires local disposable Postgres',
}, async () => {
  await ensureMigrated();
  const tag = randomBytes(6).toString('hex');
  const clientId = 'fixture-suspended-' + tag;
  const store = createAppleAccountStore(withTransaction, clientId, createSecretKey(randomBytes(32)));
  const grant = { subject: 'fixture-suspended', verifiedEmail: tag + '@example.test', refreshToken: 'fixture-refresh' };
  const signup = { username: 'apple_' + tag, ageConfirmed: true as const, acceptTerms: true as const };
  const pool = getPool();
  const previousFlag = process.env.RIDER_DECISIONS_ENABLED;
  let riderId: string | undefined;
  try {
    const first = await store.complete(grant, signup);
    assert.ok('riderId' in first);
    riderId = first.riderId;
    const countSessions = async () => Number((await pool.query(
      'SELECT count(*) FROM account_sessions WHERE user_id = $1', [riderId])).rows[0].count);
    const before = await countSessions();
    await pool.query('UPDATE users SET suspended_at=$2, suspended_until=NULL WHERE id=$1', [riderId, Date.now()]);
    process.env.RIDER_DECISIONS_ENABLED = 'false';
    assert.deepEqual(await store.complete(grant), { error: 'account_suspended' });
    assert.equal(await countSessions(), before);
    process.env.RIDER_DECISIONS_ENABLED = 'true';
    assert.deepEqual(await store.complete(grant), { error: 'account_suspended', provenRiderId: riderId });
    assert.equal(await countSessions(), before);
    await pool.query('UPDATE users SET suspended_until=$2 WHERE id=$1', [riderId, Date.now() + 60_000]);
    assert.deepEqual(await store.complete(grant), { error: 'account_suspended', provenRiderId: riderId });
    assert.equal(await countSessions(), before);
    // When a temporary suspension has expired, the ordinary sign-in flow resumes.
    await pool.query('UPDATE users SET suspended_until=$2 WHERE id=$1', [riderId, Date.now() - 1000]);
    const after = await store.complete(grant);
    assert.ok('riderId' in after);
    assert.equal(after.riderId, riderId);
    assert.equal(await countSessions(), before + 1);
  } finally {
    if (previousFlag === undefined) delete process.env.RIDER_DECISIONS_ENABLED;
    else process.env.RIDER_DECISIONS_ENABLED = previousFlag;
    if (riderId) await pool.query('DELETE FROM users WHERE id=$1', [riderId]);
  }
});
