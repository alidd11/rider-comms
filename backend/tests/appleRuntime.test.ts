import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { appleConfiguration, createAppleRuntime } from '../src/appleRuntime.ts';

test('Apple stays off by default and missing provisioning never falls through', () => {
  assert.equal(appleConfiguration({}), null);
  assert.equal(createAppleRuntime({}).appleStepUp !== undefined, true);
  assert.throws(() => appleConfiguration({ APPLE_SIGN_IN_ENABLED: 'true' }), /configuration is incomplete/);
});

test('separate Apple signing and encrypted refresh-token credentials are required', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const env = {
    APPLE_SIGN_IN_TEAM_ID: 'AB12345678',
    APPLE_SIGN_IN_KEY_ID: 'CD12345678',
    APPLE_SIGN_IN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n'),
    APPLE_SIGN_IN_REFRESH_KEY: randomBytes(32).toString('base64url'),
  };
  assert.equal(appleConfiguration(env)?.enabled, false);
  const candidate = appleConfiguration({ ...env, APPLE_SIGN_IN_ENABLED: 'true' });
  assert.equal(candidate?.enabled, true);
  assert.equal(candidate?.identity.clientId, 'com.ridercomms.app');
  assert.equal(candidate?.refreshKey.symmetricKeySize, 32);
  assert.throws(() => appleConfiguration({ ...env, APPLE_SIGN_IN_PRIVATE_KEY: 'not-a-key' }), /signing key is invalid/);
  const wrongCurve = generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).privateKey;
  assert.throws(() => appleConfiguration({
    ...env, APPLE_SIGN_IN_PRIVATE_KEY: wrongCurve.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }), /signing key is invalid/);
  assert.throws(() => appleConfiguration({ ...env, APPLE_SIGN_IN_REFRESH_KEY: 'x'.repeat(43) }), /refresh key is invalid/);
});

test('missing Apple provider keys do not allow step-up confirmation', async () => {
  const runtime = createAppleRuntime({});
  const scope = { purpose: 'step_up' as const, riderId: 'fixture-rider', sessionId: 'fixture-session' };
  assert.equal(runtime.appleAuth, undefined);
  assert.equal(runtime.appleLink, undefined);
  assert.equal(await runtime.appleStepUp.recentlyConfirmed(scope, Date.now()), false);
  await assert.rejects(runtime.appleStepUp.issueStepUp(scope), /Apple service unavailable/);
  await assert.rejects(runtime.appleStepUp.confirmStepUp(scope, { challengeId: '', identityToken: '', authorizationCode: '' }), /Apple service unavailable/);
});


test('runtime preserves existing session method, gates enrollment, and cleans expired records locally', { skip: !process.env.DATABASE_URL }, async (t) => {
  await ensureMigrated();
  const riderId = 'apple_runtime_fixture_' + randomUUID();
  const sessionId = randomUUID();
  const pool = getPool();
  // Any attempted provider call in this host-only test fails without network access.
  const noNetwork = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected runtime provider request'); });
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const env = {
    APPLE_SIGN_IN_TEAM_ID: 'AB12345678',
    APPLE_SIGN_IN_KEY_ID: 'CD12345678',
    APPLE_SIGN_IN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    APPLE_SIGN_IN_REFRESH_KEY: randomBytes(32).toString('base64url'),
  };
  try {
    await pool.query('INSERT INTO users(id,username,password_hash) VALUES($1,$1,$2)', [riderId, 'fixture']);
    await pool.query(`INSERT INTO account_sessions (id,token_hash,user_id,expires_at,device_name,sign_in_method)
      VALUES($1,$2,$3,now()+interval '5 minutes','Fixture','apple')`, [sessionId, randomBytes(32).toString('hex'), riderId]);
    const off = createAppleRuntime({});
    assert.equal(await off.appleStepUp.sessionMethod({ riderId, sessionId }), 'apple');
    assert.equal(await off.appleStepUp.sessionMethod({ riderId, sessionId: randomUUID() }), null);
    const configuredOff = createAppleRuntime(env);
    assert.equal(configuredOff.appleAuth, undefined);
    assert.equal(configuredOff.appleLink, undefined);
    const configuredOn = createAppleRuntime({ ...env, APPLE_SIGN_IN_ENABLED: 'true', APPLE_ACCOUNT_LINKING_ENABLED: 'true' });
    assert.ok(configuredOn.appleAuth);
    assert.ok(configuredOn.appleLink);
    assert.ok(configuredOn.appleLifecycle);
    await configuredOn.cleanup?.();
    // Only on a dedicated disposable test DB; no credentials leave this machine.
    const pending = await pool.query('SELECT 1 FROM apple_revocation_outbox WHERE client_id=$1', ['com.ridercomms.app']);
    assert.equal(pending.rowCount, 0);
    assert.equal(await configuredOn.revoke?.(), 'idle');
    assert.equal(noNetwork.mock.callCount(), 0);
  } finally {
    await pool.query('DELETE FROM users WHERE id=$1', [riderId]);
    await resetDbForTests();
  }
});
