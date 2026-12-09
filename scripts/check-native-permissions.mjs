// App Store / Play review guard for native permissions. Expo plugins add
// purpose strings for every API their SDKs link ("Allow $(PRODUCT_NAME) to
// access your camera"), whether or not the app uses it, and Apple rejects
// vague purpose strings under guideline 5.1.1. Android libraries likewise
// declare permissions the app never requests. Keep every key accurate and
// strip the unused Android permissions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

// This app uses Expo Prebuild. An accidentally tracked native file can turn
// a managed EAS build into an incomplete native project.
const repo = new URL('..', import.meta.url);
const trackedNative = execFileSync('git', ['ls-files', '--', 'mobile/ios', 'mobile/android'], { cwd: repo, encoding: 'utf8' }).trim();
assert.equal(trackedNative, '', 'Keep generated mobile/ios and mobile/android files out of Git');
for (const path of ['mobile/ios/Generated.entitlements', 'mobile/android/app/build.gradle']) {
  assert.ok(execFileSync('git', ['check-ignore', '--no-index', '--', path], { cwd: repo, encoding: 'utf8' }).trim(),
    `Generated path must be ignored: ${path}`);
}

const { expo } = JSON.parse(await readFile(new URL('../mobile/app.json', import.meta.url), 'utf8'));
const pluginOptions = new Map((expo.plugins ?? []).map((plugin) => (Array.isArray(plugin) ? plugin : [plugin, {}])));

const requiredStrings = {
  '@config-plugins/react-native-webrtc': ['cameraPermission'],
  'expo-secure-store': ['faceIDPermission'],
  'expo-location': ['locationAlwaysAndWhenInUsePermission', 'locationAlwaysPermission', 'motionUsagePermission'],
};
for (const [plugin, keys] of Object.entries(requiredStrings)) {
  assert.ok(pluginOptions.has(plugin), `${plugin} must stay configured in mobile/app.json`);
  for (const key of keys) {
    const value = pluginOptions.get(plugin)?.[key];
    assert.ok(typeof value === 'string' && value.startsWith('Rider Comms'), `${plugin} needs an accurate ${key}, not the plugin's generic default`);
  }
}
for (const [key, value] of Object.entries(expo.ios?.infoPlist ?? {})) {
  if (key.endsWith('UsageDescription')) assert.ok(!String(value).includes('$(PRODUCT_NAME)'), `${key} must be specific to Rider Comms`);
}
// Background location is only for navigation the rider starts, under the
// "While Using" permission (see APP_REVIEW.md). Never ask for Always access.
const location = pluginOptions.get('expo-location') ?? {};
assert.ok(expo.ios?.infoPlist?.UIBackgroundModes?.includes('location'), 'iOS needs the location background mode for locked-screen navigation');
assert.ok(expo.ios?.infoPlist?.UIBackgroundModes?.includes('audio'), 'iOS needs the audio background mode for voice and turn prompts');
assert.equal(location.isAndroidBackgroundLocationEnabled, false, 'Android must not request ACCESS_BACKGROUND_LOCATION');
assert.equal(location.isAndroidForegroundServiceEnabled, true, 'Android navigation runs as a location foreground service');
assert.ok((expo.android?.permissions ?? []).includes('FOREGROUND_SERVICE_LOCATION'), 'Android needs FOREGROUND_SERVICE_LOCATION for navigation');
assert.ok((expo.android?.blockedPermissions ?? []).includes('android.permission.ACCESS_BACKGROUND_LOCATION'), 'ACCESS_BACKGROUND_LOCATION must stay blocked');
const whenInUse = String(expo.ios?.infoPlist?.NSLocationWhenInUseUsageDescription ?? '');
assert.ok(whenInUse.startsWith('Rider Comms') && /active route.*screen locked/i.test(whenInUse), 'The While Using string must explain locked-screen navigation');
const onboarding = await readFile(new URL('../mobile/src/screens/OnboardingScreen.tsx', import.meta.url), 'utf8');
for (const [surface, wording] of [['iOS prompt', whenInUse], ['Onboarding', onboarding]]) {
  assert.match(wording, /active route[\s\S]*screen locked/i, `${surface} must explain background navigation`);
}
assert.match(whenInUse, /group sharing and Nearby matching are opt-in/i);
assert.match(onboarding, /only if you turn sharing on[\s\S]*Go Live in Nearby[\s\S]*without showing[\s\S]*exact location/i);
assert.match(String(expo.ios?.infoPlist?.NSMicrophoneUsageDescription ?? ''), /voice chat.*search by voice.*directions do not need your microphone/i, 'The mic prompt must distinguish optional input from directions playback');

// WebRTC can trigger iOS's local network prompt; without this string the
// prompt has no explanation.
// An SDK links Photos, so App Store Connect requires this string even though
// the app never reads the photo library (ITMS-90683).
// The native app stays upright: no landscape, and no upside-down portrait.
assert.equal(expo.orientation, 'portrait', 'The native app must be locked to portrait (expo.orientation)');
assert.deepEqual(expo.ios?.infoPlist?.UISupportedInterfaceOrientations, ['UIInterfaceOrientationPortrait'], 'iOS must allow upright portrait only');
assert.equal(expo.ios?.supportsTablet, false, 'The iPad layout would allow rotation; keep supportsTablet off');
assert.ok(String(expo.ios?.infoPlist?.NSPhotoLibraryUsageDescription ?? '').startsWith('Rider Comms'), 'NSPhotoLibraryUsageDescription must say Rider Comms does not use photos');
// An upgraded native SDK links Contacts.framework (check-ios-purpose-strings.sh); Rider Comms never reads contacts.
assert.ok(String(expo.ios?.infoPlist?.NSContactsUsageDescription ?? '').startsWith('Rider Comms'), 'NSContactsUsageDescription must say Rider Comms does not use contacts');
// The optional iOS trip controls only read Apple's current playback locally.
const musicUse = String(expo.ios?.infoPlist?.NSAppleMusicUsageDescription ?? '');
assert.match(musicUse, /^Rider Comms.*playing.*pause or skip tracks.*while parked/i,
  'The Apple Music prompt must explain playback access and the parked-only entry point');
const musicModule = JSON.parse(await readFile(new URL('../mobile/modules/rider-music/expo-module.config.json', import.meta.url), 'utf8'));
assert.deepEqual(musicModule.platforms, ['apple'], 'The playback bridge must not request permissions on Android');
const localNetwork = String(expo.ios?.infoPlist?.NSLocalNetworkUsageDescription ?? '');
assert.match(localNetwork, /^Rider Comms voice chat.*local network/i, 'The local network prompt must explain the voice connection without making an unverified promise');
// Android 13+ hides foreground-service notifications without it, and the
// voice and navigation services both post one.
assert.ok((expo.android?.permissions ?? []).includes('POST_NOTIFICATIONS'), 'Android needs POST_NOTIFICATIONS for the service notifications');
// The Android map needs a Google Maps key, injected from the environment.
const appConfig = await readFile(new URL('../mobile/app.config.js', import.meta.url), 'utf8');
assert.ok(appConfig.includes('GOOGLE_MAPS_ANDROID_API_KEY') && appConfig.includes('androidGoogleMapsApiKey'), 'mobile/app.config.js must pass the Android Google Maps key to react-native-maps');

const blocked = new Set(expo.android?.blockedPermissions ?? []);
for (const permission of ['CAMERA', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'SYSTEM_ALERT_WINDOW']) {
  assert.ok(blocked.has(`android.permission.${permission}`), `Unused Android permission ${permission} must be blocked`);
  assert.ok(!(expo.android?.permissions ?? []).includes(permission), `${permission} must not be requested`);
}

console.log('Native permission strings and Android permissions valid');
