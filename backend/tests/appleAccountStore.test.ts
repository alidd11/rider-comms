import assert from 'node:assert/strict';
import { createSecretKey, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createAppleAccountStore } from '../src/appleAccountStore.ts';
import { createAppleLifecycle } from '../src/appleLifecycle.ts';
import { queueAppleRevocation, runAppleRevocation } from '../src/appleRevocationOutbox.ts';
import { ensureMigrated, getPool, withTransaction } from '../src/db.ts';
import { sessionTokenHash } from '../src/authStore.ts';

test('Apple account, confirmation, revocation and retry with the real Postgres migration', {
  skip: !process.env.DATABASE_URL && 'requires isolated Postgres',
}, async () => {
  await ensureMigrated();
  const tag = randomBytes(6).toString('hex');
  const clientId = 'synthetic-client-' + tag;
  const key = createSecretKey(randomBytes(32));
  const store = createAppleAccountStore(withTransaction, clientId, key);
  const grant = { subject: 'fixture-subject', verifiedEmail: tag + '@example.test', refreshToken: 'fixture-refresh' };
  const signup = { username: 'apple_' + tag, ageConfirmed: true as const, acceptTerms: true as const };
  const pool = getPool();
  let riderId: string | undefined;
  try {
    assert.deepEqual(await store.complete(grant), { error: 'signup_required' });
    const first = await store.complete(grant, signup);
    assert.ok('riderId' in first);
    riderId = first.riderId;
    const returning = await store.complete({ ...grant, verifiedEmail: null });
    assert.ok('riderId' in returning);
    assert.equal(returning.riderId, riderId);
    assert.notEqual(returning.token, first.token);
    const { rows: [current] } = await pool.query<{ id: string }>(
      'SELECT id FROM account_sessions WHERE token_hash = $1', [sessionTokenHash(returning.token)],
    );
    assert.ok(current);
    const scope = { riderId, sessionId: current.id };
    assert.equal(await store.sessionMethod(scope), 'apple');
    assert.equal(await store.recentlyConfirmed(scope, 10_000), false);
    assert.equal(await store.confirmSensitiveAction({ ...grant, subject: 'wrong-fixture' }, scope), false);
    assert.equal(await store.confirmSensitiveAction(grant, scope), true);
    assert.equal(await store.recentlyConfirmed(scope, 10_000), true);
    assert.equal(await store.recentlyConfirmed({ ...scope, sessionId: 'bad-fixture' }, 10_000), false);
    const lifecycle = createAppleLifecycle(withTransaction, {
      async notification() { return { id: 'fixture-event', subject: grant.subject, type: 'consent-revoked', occurredAt: Date.now() + 50 }; },
    }, clientId);
    await lifecycle.consume('signed-fixture');
    await lifecycle.consume('signed-fixture');
    assert.equal(await store.sessionMethod(scope), null);
    assert.deepEqual(await store.complete({ ...grant, subject: 'different' }, { ...signup, username: 'other_' + tag }), { error: 'email_conflict' });
    await withTransaction(async (db) => {
      await queueAppleRevocation(db, riderId!);
      await db.query('DELETE FROM users WHERE id=$1', [riderId]);
    });
    const now = Date.now() + 100;
    assert.equal(await runAppleRevocation(pool, { async revoke() { throw new Error('fixture provider offline'); } }, clientId, key, now), 'retry');
    assert.equal(await runAppleRevocation(pool, { async revoke() {} }, clientId, key, now + 10), 'idle');
    let revoked: string | undefined;
    assert.equal(await runAppleRevocation(pool, { async revoke(value) { revoked = value; } }, clientId, key, now + 31_000), 'revoked');
    assert.equal(revoked, grant.refreshToken);
  } finally {
    if (riderId) await pool.query('DELETE FROM users WHERE id=$1', [riderId]);
    await pool.query('DELETE FROM apple_revocation_outbox WHERE client_id=$1', [clientId]);
  }
});
