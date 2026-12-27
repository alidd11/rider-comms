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

test('keeps crash and non-crash diagnostics and opt-in notification IDs aligned with iOS privacy disclosures', () => {
  // Request logging retains a network address and time alongside minimized
  // crash and non-crash events. Push routing IDs are stored against the signed-in rider.
  assert.equal(manifest.NSPrivacyTracking, false);
  const declarations = manifest.NSPrivacyCollectedDataTypes;
  for (const category of ['CrashData', 'OtherDiagnosticData', 'DeviceID']) {
    const exact = 'NSPrivacyCollectedDataType' + category;
    assert.deepEqual(declarations.filter((entry) => entry.NSPrivacyCollectedDataType === exact), [{
      NSPrivacyCollectedDataType: exact,
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    }]);
  }
});

test('discloses account-linked Inbox read status as app functionality', () => {
  const category = 'NSPrivacyCollectedDataTypeProductInteraction';
  assert.deepEqual(manifest.NSPrivacyCollectedDataTypes.filter((entry) => entry.NSPrivacyCollectedDataType === category), [{
    NSPrivacyCollectedDataType: category,
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: [
      'NSPrivacyCollectedDataTypePurposeAnalytics',
      'NSPrivacyCollectedDataTypePurposeAppFunctionality',
    ],
  }]);
});

test('discloses account-synced ride summaries as linked, non-tracking app functionality', () => {
  const category = 'NSPrivacyCollectedDataTypeOtherUsageData';
  assert.deepEqual(manifest.NSPrivacyCollectedDataTypes.filter(entry => entry.NSPrivacyCollectedDataType === category), [{
    NSPrivacyCollectedDataType: category,
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  }]);
});
