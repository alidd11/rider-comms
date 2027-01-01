import assert from 'node:assert/strict';
import { createSecretKey, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createAppleAccountStore } from '../src/appleAccountStore.ts';
import { createPostgresAppleChallengeStore } from '../src/appleSignInChallengeStore.ts';
import { createAppleSignInService } from '../src/appleSignInService.ts';
import { ensureMigrated, getPool, resetDbForTests, withTransaction } from '../src/db.ts';
import { sessionTokenHash } from '../src/authStore.ts';
import { startTestServer } from './httpTestUtils.ts';

test('existing rider links only from fresh password session and keeps account identity', {
  skip: !process.env.DATABASE_URL && 'requires disposable Postgres',
}, async () => {
  await ensureMigrated();
  const tag = randomBytes(5).toString('hex');
  const pool = getPool();
  const password = 'Example-moon-482!';
  const name = 'link_' + tag;
  const email = tag + '@example.test';
  const store = createAppleAccountStore(withTransaction, 'fixture-' + tag, createSecretKey(randomBytes(32)));
  let expireDuringExchange: string | undefined;
  const routes = createAppleSignInService(createPostgresAppleChallengeStore(pool), {
    async authorize(proof, nonce) {
      assert.equal(proof.identityToken, nonce);
      if (expireDuringExchange) {
        await pool.query('UPDATE account_sessions SET expires_at = now() WHERE token_hash = $1', [sessionTokenHash(expireDuringExchange)]);
      }
      return { subject: String(proof.authorizationCode), verifiedEmail: 'different@privaterelay.appleid.com', refreshToken: 'fixture-refresh' };
    },
  }, store);
  const server = startTestServer({ appleAuth: routes, appleStepUp: routes, appleLink: routes });
  const disabled = startTestServer({ appleAuth: routes, appleStepUp: routes });
  const riders: string[] = [];
  try {
    await Promise.all([server.ready, disabled.ready]);
    const a = await server.authStore.signUp(name, email, password);
    const b = await server.authStore.signUp('other_' + tag, 'other-' + email, password);
    assert.ok('token' in a && 'token' in b);
    riders.push(a.riderId, b.riderId);
    const post = (token: string, path: string, payload: object = {}, base = server.baseUrl()) =>
      fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const getStatus = (token: string, base = server.baseUrl()) =>
      fetch(base + '/auth/apple/link/status', { headers: { Authorization: 'Bearer ' + token } });
    assert.equal((await getStatus(a.token, disabled.baseUrl())).status, 404);
    assert.equal((await getStatus('fake-token')).status, 401);
    assert.deepEqual(await (await getStatus(a.token)).json(), { status: 'ready' });
    const challenge = '/auth/apple/link/challenge';
    const complete = '/auth/apple/link/complete';
    const reauth = '/auth/reauthenticate';
    const issue = async (token: string, subject: string) => {
      const r = await post(token, challenge);
      assert.equal(r.status, 200);
      const { challengeId, nonce } = await r.json() as { challengeId: string; nonce: string };
      return { challengeId, identityToken: nonce, authorizationCode: subject };
    };
    assert.equal((await post(a.token, challenge, {}, disabled.baseUrl())).status, 404);
    assert.equal((await post(a.token, challenge)).status, 403);
    assert.equal((await post(a.token, reauth, { password: 'incorrect' })).status, 401);
    assert.equal((await post(a.token, challenge)).status, 403);
    assert.equal((await post(a.token, reauth, { password })).status, 200);
    assert.equal((await post(b.token, reauth, { password })).status, 200);
    const aProof = await issue(a.token, 'fixture-apple-subject');
    assert.equal((await post(b.token, complete, aProof)).status, 403);
    const linked = await post(a.token, complete, { ...aProof, riderId: b.riderId, email: 'ignored@example.test' });
    assert.equal(linked.status, 200);
    assert.deepEqual(await (await getStatus(a.token)).json(), { status: 'connected' });
    assert.deepEqual(await linked.json(), { connected: true });
    assert.equal(linked.headers.get('cache-control'), 'no-store');
    assert.equal((await post(a.token, complete, aProof)).status, 403);
    assert.equal((await post(b.token, complete, await issue(b.token, 'fixture-apple-subject'))).status, 409);
    const { rows } = await pool.query('SELECT rider_id, sealed_refresh_credential FROM apple_account_identities WHERE rider_id = ANY($1)', [riders]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].rider_id, a.riderId);
    assert.notEqual(rows[0].sealed_refresh_credential, 'fixture-refresh');
    const oldPassword = await server.authStore.logIn(name, password, 'Fixture');
    assert.ok('riderId' in oldPassword);
    assert.equal(oldPassword.riderId, a.riderId);
    const publicChallenge = await routes.issue('login');
    const appleLogin = await routes.complete({ purpose: 'login', challengeId: publicChallenge.challengeId, identityToken: publicChallenge.nonce, authorizationCode: 'fixture-apple-subject' });
    assert.ok('riderId' in appleLogin);
    assert.equal(appleLogin.riderId, a.riderId);
    assert.equal((await pool.query('SELECT email FROM users WHERE id=$1', [a.riderId])).rows[0].email, email);
    assert.equal((await post(appleLogin.token, challenge)).status, 403);
    const fresh = await post(appleLogin.token, '/auth/apple/step-up/challenge');
    assert.equal(fresh.status, 200);
    const freshProof = await fresh.json() as { challengeId: string; nonce: string };
    const confirmation = await post(appleLogin.token, '/auth/apple/step-up/complete', {
      challengeId: freshProof.challengeId, identityToken: freshProof.nonce, authorizationCode: 'fixture-apple-subject',
    });
    assert.equal(confirmation.status, 200);
    assert.deepEqual(await confirmation.json(), { reauthenticated: true });
    assert.equal(confirmation.headers.get('cache-control'), 'no-store');
    await pool.query("UPDATE account_sessions SET reauthenticated_at = now() - interval '6 minutes' WHERE token_hash = $1", [sessionTokenHash(b.token)]);
    assert.equal((await post(b.token, challenge)).status, 403);
    assert.equal((await post(b.token, reauth, { password })).status, 200);
    await pool.query('UPDATE users SET is_admin = true WHERE id = $1', [b.riderId]);
    assert.deepEqual(await (await getStatus(b.token)).json(), { status: 'unavailable' });
    assert.equal((await post(b.token, challenge)).status, 403);
    await pool.query('UPDATE users SET is_admin = false WHERE id = $1', [b.riderId]);
    const lateProof = await issue(b.token, 'fixture-other-subject');
    expireDuringExchange = b.token;
    assert.equal((await post(b.token, complete, lateProof)).status, 409);
    assert.equal((await pool.query('SELECT 1 FROM apple_account_identities WHERE rider_id=$1', [b.riderId])).rowCount, 0);
  } finally {
    await Promise.all([server.close(), disabled.close()]);
    await pool.query('DELETE FROM users WHERE id=ANY($1)', [riders]);
    await resetDbForTests();
  }
});
