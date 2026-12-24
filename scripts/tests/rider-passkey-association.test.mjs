import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRiderPasskeyAssociation } from '../check-rider-passkey-association.mjs';

const rpId = 'passkeys.riders.example.test';
const appId = 'ABCD234567.com.ridercomms.app';
const fixture = () => ({
  rpId, expectedOrigin: `https://${rpId}`,
  signedEntitlements: {
    'application-identifier': appId,
    'com.apple.developer.associated-domains': [`webcredentials:${rpId}`],
  },
  aasa: { webcredentials: { apps: [appId] } },
});

test('offline artifact contract requires exact signed consumer association', () => {
  assert.deepEqual(checkRiderPasskeyAssociation(fixture()), { ok: true });
  const wrongScope = fixture();
  wrongScope.signedEntitlements['com.apple.developer.associated-domains'] = [`applinks:${rpId}`, `webcredentials:${rpId}?mode=developer`];
  assert.throws(() => checkRiderPasskeyAssociation(wrongScope), /exact webcredentials/);
  const wrongApp = fixture();
  wrongApp.aasa.webcredentials.apps = ['ZZZZ234567.com.ridercomms.app'];
  assert.throws(() => checkRiderPasskeyAssociation(wrongApp), /exact application identifier/);
  const wrongBundle = fixture();
  wrongBundle.signedEntitlements['application-identifier'] = 'ABCD234567.com.ridercomms.other';
  assert.throws(() => checkRiderPasskeyAssociation(wrongBundle), /Rider Comms iOS application identifier/);
});

test('offline artifact contract denies unknown origin, staff, and wildcard or malformed hostnames', () => {
  for (const rpId of ['staff.btslabs.co.uk', '*.example.test', '-riders.example.test', 'riders.example.test/', 'localhost', '']) {
    assert.throws(() => checkRiderPasskeyAssociation({ ...fixture(), rpId }), /consumer relying-party hostname/);
  }
  for (const expectedOrigin of [undefined, `https://${rpId}/`, `http://${rpId}`, `https://${rpId}:443`]) {
    assert.throws(() => checkRiderPasskeyAssociation({ ...fixture(), expectedOrigin }), /exact HTTPS relying party/);
  }
});
