import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

type ExpoConfig = { plugins: unknown[]; extra?: { eas?: { projectId?: string }; riderPrivateDiagnostics?: unknown } };
const { loadModuleSync } = createRequire(import.meta.url)('@expo/require-utils') as {
  loadModuleSync: (path: string) => (params: { config: ExpoConfig }) => ExpoConfig;
};
const evaluate = loadModuleSync(fileURLToPath(new URL('../app.config.js', import.meta.url)));
const config = () => evaluate({
  config: { plugins: ['react-native-maps', ['expo-notifications', { color: '#22A2C9' }], 'other'] },
});
const projectId = '2c70f472-3668-43f0-af92-dacfb4c48d68';
const otherProjectId = '352c70b9-202d-4a22-af35-740933837c18';

function withBuildEnvironment(
  env: Record<string, string>,
  check: () => void,
): void {
  const previous = process.env;
  try {
    process.env = { NODE_ENV: 'test', ...env };
    check();
  } finally {
    process.env = previous;
  }
}

const iosProduction = { EAS_BUILD_PLATFORM: 'ios', EAS_BUILD_PROFILE: 'production' };

test('iOS store build uses its Expo project even without CI overrides', () => {
  withBuildEnvironment({ ...iosProduction, EAS_BUILD_PROJECT_ID: projectId }, () => {
    const exp = config();
    assert.equal(exp.extra?.eas?.projectId, projectId);
    assert.deepEqual(
      exp.plugins?.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-notifications'),
      ['expo-notifications', { color: '#22A2C9', mode: 'production' }],
    );
  });
});

test('iOS store build accepts a matching configured project', () => {
  withBuildEnvironment({ ...iosProduction, EAS_BUILD_PROJECT_ID: projectId, EAS_PROJECT_ID: projectId }, () => {
    assert.equal(config().extra?.eas?.projectId, projectId);
  });
});

test('iOS store build fails for missing, malformed or mismatched push project IDs', () => {
  for (const [env, expected] of [
    [{}, /valid Expo project ID/],
    [{ EAS_PROJECT_ID: 'not-a-project' }, /valid Expo project ID/],
    [{ EAS_BUILD_PROJECT_ID: projectId, EAS_PROJECT_ID: otherProjectId }, /does not match/],
  ] as const) {
    withBuildEnvironment({ ...iosProduction, ...env }, () => {
      assert.throws(() => config(), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, expected);
        assert.ok(!error.message.includes(projectId) && !error.message.includes(otherProjectId));
        return true;
      });
    });
  }
});

test('preview and Android config are unaffected by the iOS guard', () => {
  withBuildEnvironment({ ...iosProduction, EAS_BUILD_PROFILE: 'preview' }, () => {
    assert.equal(config().extra?.eas?.projectId, undefined);
  });
  withBuildEnvironment({ ...iosProduction, EAS_BUILD_PLATFORM: 'android', GOOGLE_MAPS_ANDROID_API_KEY: 'fixture' }, () => {
    const exp = config();
    assert.equal(exp.extra?.eas?.projectId, undefined);
    assert.deepEqual(exp.plugins[0], ['react-native-maps', { androidGoogleMapsApiKey: 'fixture' }]);
    assert.deepEqual(exp.plugins[1], ['expo-notifications', { color: '#22A2C9' }]);
    assert.equal(exp.plugins[2], 'other');
  });
  withBuildEnvironment({ ...iosProduction, EAS_BUILD_PLATFORM: 'android' }, () => {
    assert.throws(() => config(), /GOOGLE_MAPS_ANDROID_API_KEY must be set/);
  });
});

test('private diagnostics config is only active for its explicitly selected iOS build profile', () => {
  const dsn = 'https://' + 'a'.repeat(32) + '@o1.ingest.sentry.io/4512588589826128';
  const commit = 'b'.repeat(40);
  const env = {
    EAS_BUILD: 'true', EAS_BUILD_PLATFORM: 'ios', EAS_BUILD_PROFILE: 'testflight-diagnostics',
    RIDER_IOS_PRIVATE_DIAGNOSTICS: '1', RIDER_IOS_DIAGNOSTICS_DSN: dsn,
    EAS_BUILD_GIT_COMMIT_HASH: commit, EAS_BUILD_PROJECT_ID: projectId,
  };
  withBuildEnvironment(env, () => {
    assert.deepEqual(config().extra?.riderPrivateDiagnostics, { profile: 'testflight-diagnostics', dsn, commit });
  });
  withBuildEnvironment({ ...env, RIDER_IOS_DIAGNOSTICS_PROBE: '0123abcd' }, () => {
    assert.deepEqual(config().extra?.riderPrivateDiagnostics, { profile: 'testflight-diagnostics', dsn, commit, probe: '0123abcd' });
  });
  for (const change of [
    { RIDER_IOS_PRIVATE_DIAGNOSTICS: '0' },
    { EAS_BUILD_PROFILE: 'production' },
    { EAS_BUILD: 'false' },
  ]) {
    withBuildEnvironment({ ...env, ...change }, () => assert.equal(config().extra?.riderPrivateDiagnostics, undefined));
  }
  const invalidChanges: Record<string, string>[] = [
    { RIDER_IOS_DIAGNOSTICS_DSN: '' },
    { EAS_BUILD_GIT_COMMIT_HASH: '' },
    { RIDER_IOS_DIAGNOSTICS_PROBE: 'not-a-probe' },
  ];
  for (const change of invalidChanges) {
    withBuildEnvironment({ ...env, ...change }, () => assert.throws(config, /Private TestFlight diagnostics need/));
  }
});
