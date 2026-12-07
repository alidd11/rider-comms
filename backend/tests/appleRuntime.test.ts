import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { test } from 'node:test';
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
  assert.throws(() => appleConfiguration({ ...env, APPLE_SIGN_IN_REFRESH_KEY: 'x'.repeat(43) }), /refresh key is invalid/);
});
