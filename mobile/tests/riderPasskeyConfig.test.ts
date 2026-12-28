import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const raw = JSON.parse(await readFile(new URL('../app.json', import.meta.url), 'utf8')).expo;
const eas = JSON.parse(await readFile(new URL('../eas.json', import.meta.url), 'utf8'));
const { loadModuleSync } = createRequire(import.meta.url)('@expo/require-utils') as {
  loadModuleSync: (path: string) => (input: { config: typeof raw }) => typeof raw;
};
const evaluate = loadModuleSync(fileURLToPath(new URL('../app.config.js', import.meta.url)));

function resolveConfig(env: Record<string, string> = {}) {
  const previous = process.env;
  try {
    process.env = { NODE_ENV: 'test', ...env };
    return JSON.parse(JSON.stringify(evaluate({ config: raw })));
  } finally {
    process.env = previous;
  }
}
function faceID(config: typeof raw): string {
  return config.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-secure-store')[1].faceIDPermission;
}

test('production iOS config signs only the approved rider relying party, with accurate permission copy', () => {
  const rp = eas.build.production.ios.env.RIDER_PASSKEYS_IOS_RP_ID;
  assert.equal(rp, 'btslabs.co.uk');
  assert.equal(eas.build.production.env.RIDER_PASSKEYS_IOS_RP_ID, undefined);
  assert.equal(eas.build.preview.env.RIDER_PASSKEYS_IOS_RP_ID, undefined);
  const config = resolveConfig({
    EAS_BUILD_PLATFORM: 'ios', EAS_BUILD_PROFILE: 'production',
    EAS_BUILD_PROJECT_ID: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    ...eas.build.production.ios.env,
  });
  assert.deepEqual(config.ios.associatedDomains, ['webcredentials:btslabs.co.uk']);
  assert.equal(config.extra.riderPasskeyRP, rp);
  assert.equal(config.ios.bundleIdentifier, raw.ios.bundleIdentifier);
  assert.equal(config.ios.usesAppleSignIn, true);
  assert.match(faceID(config), /Face ID.*choose to sign in with a passkey/);
  assert.deepEqual(config.ios.infoPlist, raw.ios.infoPlist);
});

test('an unconfigured build retains the existing hidden passkey path and purpose string', () => {
  const config = resolveConfig();
  assert.equal(config.extra.riderPasskeyRP, undefined);
  assert.equal(config.ios.associatedDomains, undefined);
  assert.equal(faceID(config), faceID(raw));
  assert.deepEqual(config.ios.infoPlist, raw.ios.infoPlist);
});

test('staff, wildcard and URL values cannot become a rider passkey association', () => {
  for (const host of ['staff.btslabs.co.uk', '*.btslabs.co.uk', 'https://btslabs.co.uk', 'btslabs.co.uk/path']) {
    assert.throws(() => resolveConfig({ RIDER_PASSKEYS_IOS_RP_ID: host }), /explicit consumer hostname/);
  }
});
