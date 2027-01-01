import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Social iOS declares the app-container file metadata reason for its draft protection module', () => {
  const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const declarations = config.expo.ios.privacyManifests.NSPrivacyAccessedAPITypes;
  const fileTimestamp = declarations.filter((entry: { NSPrivacyAccessedAPIType: string }) =>
    entry.NSPrivacyAccessedAPIType === 'NSPrivacyAccessedAPICategoryFileTimestamp');
  // The app-owned native bridge checks local file attributes and size. Do
  // not substitute an SDK wrapper or user-selected external-file reason.
  assert.deepEqual(fileTimestamp, [{
    NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
    NSPrivacyAccessedAPITypeReasons: ['C617.1'],
  }]);
});
