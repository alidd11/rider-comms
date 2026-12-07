import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

interface CollectedData {
  NSPrivacyCollectedDataType: string;
  NSPrivacyCollectedDataTypeLinked: boolean;
  NSPrivacyCollectedDataTypeTracking: boolean;
  NSPrivacyCollectedDataTypePurposes: string[];
}

const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
const manifest: { NSPrivacyTracking: boolean; NSPrivacyCollectedDataTypes: CollectedData[] } = config.expo.ios.privacyManifests;

test('keeps crash diagnostics and opt-in notification IDs aligned with iOS privacy disclosures', () => {
  // Request logging retains a network address and time alongside minimized
  // crash events. Push routing IDs are stored against the signed-in rider.
  assert.equal(manifest.NSPrivacyTracking, false);
  const declarations = manifest.NSPrivacyCollectedDataTypes;
  for (const category of ['CrashData', 'DeviceID']) {
    const exact = 'NSPrivacyCollectedDataType' + category;
    assert.deepEqual(declarations.filter((entry) => entry.NSPrivacyCollectedDataType === exact), [{
      NSPrivacyCollectedDataType: exact,
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    }]);
  }
});
