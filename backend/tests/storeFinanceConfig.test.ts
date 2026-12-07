import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readStoreFinanceConfig } from '../src/storeFinanceConfig.ts';

test('purchase verification config does not opt in to finance imports', () => {
  assert.deepEqual(readStoreFinanceConfig({
    APPLE_IAP_KEY_ID: 'verification-key',
    GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: 'verification-account',
    GOOGLE_PLAY_PACKAGE_NAME: 'com.example.ride',
  }), { apple: { state: 'off' }, google: { state: 'off' } });
});
test('partial and malformed finance credentials fail closed and never echo input', () => {
  assert.deepEqual(readStoreFinanceConfig({
    ASC_FINANCE_ISSUER_ID: 'not-an-issuer',
    GOOGLE_PLAY_REPORTS_BUCKET: 'wrong-bucket',
  }), { apple: { state: 'invalid' }, google: { state: 'invalid' } });
  assert.deepEqual(readStoreFinanceConfig({
    ASC_FINANCE_ISSUER_ID: '006cb859-62ba-4d8a-a7d6-c59b176c89a0',
    ASC_FINANCE_KEY_ID: 'TESTKEY001',
    ASC_FINANCE_PRIVATE_KEY: 'invalid-private-key',
    ASC_VENDOR_NUMBER: '12345678',
    ASC_FINANCE_APP_ID: '1234567890',
    ASC_FINANCE_APP_SKU: 'ride_app',
    GOOGLE_PLAY_REPORTS_BUCKET: 'pubsite_prod_rev_123456',
    GOOGLE_PLAY_PACKAGE_NAME: 'com.example.ride',
    GOOGLE_PLAY_FINANCE_SERVICE_ACCOUNT_JSON: 'not-json',
  }), { apple: { state: 'invalid' }, google: { state: 'invalid' } });
});


test('Google accepts only scoped finance account configuration backed by a valid RSA fixture', () => {
  const ephemeral = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const defaults = { GOOGLE_PLAY_REPORTS_BUCKET: 'pubsite_prod_rev_123456', GOOGLE_PLAY_PACKAGE_NAME: 'com.example.ride' };
  const account = { type: 'service_account', client_email: 'finance@sample-123.iam.gserviceaccount.com', private_key: ephemeral };
  const config = readStoreFinanceConfig({ ...defaults, GOOGLE_PLAY_FINANCE_SERVICE_ACCOUNT_JSON: JSON.stringify(account) });
  assert.equal(config.google.state, 'configured');
  if (config.google.state === 'configured') assert.equal(config.google.settings.packageName, 'com.example.ride');
  for (const body of [null, { ...account, private_key: 'invalid' }, { ...account, client_email: 'finance@example.com' }]) {
    assert.deepEqual(readStoreFinanceConfig({
      ...defaults, GOOGLE_PLAY_FINANCE_SERVICE_ACCOUNT_JSON: JSON.stringify(body),
    }).google, { state: 'invalid' });
  }
});
