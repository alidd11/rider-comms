import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

type ExpoConfig = { plugins: unknown[]; extra?: { eas?: { projectId?: string } } };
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
