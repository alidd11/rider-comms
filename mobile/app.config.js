// Expo reads app.json first and passes it in here. Keep environment-only
// values and the iOS generated-widget override in this config.
//
// GOOGLE_MAPS_ANDROID_API_KEY: react-native-maps draws the map with Google
// Maps on Android, which needs an API key (Maps SDK for Android, restricted
// to com.ridercomms.app and the app's signing certificate). Without one the
// Android map can't load. iOS uses Apple Maps and needs no key. Set it as an
// EAS environment variable; LAUNCH_CHECKLIST.md has the steps.
//
// EAS_PROJECT_ID: the app's Expo project id (from `eas init`). Push
// notifications need it to get this phone's Expo push token. On the iOS
// production builder, verify it against the project Expo is actually building.
module.exports = ({ config }) => {
  const isDiagnosticsProfile = process.env.EAS_BUILD_PROFILE === 'testflight-diagnostics';
  const isIosProductionBuild = process.env.EAS_BUILD_PLATFORM === 'ios'
    && (process.env.EAS_BUILD_PROFILE === 'production' || isDiagnosticsProfile);
  let riderPrivateDiagnostics;
  if (process.env.EAS_BUILD === 'true' && isIosProductionBuild && isDiagnosticsProfile
      && process.env.RIDER_IOS_PRIVATE_DIAGNOSTICS === '1') {
    const dsn = process.env.RIDER_IOS_DIAGNOSTICS_DSN;
    const commit = process.env.EAS_BUILD_GIT_COMMIT_HASH;
    const probe = process.env.RIDER_IOS_DIAGNOSTICS_PROBE;
    if (!dsn || !/^https:\/\/[a-f0-9]{32}@o\d+\.ingest(?:\.[a-z0-9-]+)?\.sentry\.io\/4512588589826128$/.test(dsn)
        || !commit || !/^[a-f0-9]{40}$/.test(commit)
        || (probe && !/^[a-f0-9]{8,16}$/.test(probe))) {
      throw new Error('Private TestFlight diagnostics need the Rider Comms project DSN, exact commit and a valid optional probe.');
    }
    riderPrivateDiagnostics = { profile: 'testflight-diagnostics', dsn, commit, ...(probe ? { probe } : {}) };
  }
  const builderProjectId = process.env.EAS_BUILD_PROJECT_ID?.trim();
  const configuredProjectId = process.env.EAS_PROJECT_ID?.trim() || config.extra?.eas?.projectId;
  const easProjectId = configuredProjectId || (isIosProductionBuild ? builderProjectId : undefined);
  if (isIosProductionBuild) {
    const projectIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if (typeof easProjectId !== 'string' || !projectIdPattern.test(easProjectId)) {
      throw new Error('Production iOS builds need a valid Expo project ID for push registration.');
    }
    if (builderProjectId && easProjectId.toLowerCase() !== builderProjectId.toLowerCase()) {
      throw new Error('The iOS push project ID does not match the Expo build project.');
    }
  }
  const androidGoogleMapsApiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim() || undefined;
  if (
    !androidGoogleMapsApiKey &&
    process.env.EAS_BUILD_PLATFORM === 'android' &&
    process.env.EAS_BUILD_PROFILE === 'production'
  ) {
    throw new Error('GOOGLE_MAPS_ANDROID_API_KEY must be set for production Android builds, or the map will not load.');
  }
  const passkeyRP = process.env.RIDER_PASSKEYS_IOS_RP_ID;
  if (passkeyRP && (passkeyRP === 'staff.btslabs.co.uk' || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(passkeyRP))) {
    throw new Error('Rider passkeys require an explicit consumer hostname.');
  }
  return {
    ...config,
    ...(passkeyRP ? { ios: { ...config.ios, associatedDomains: [...new Set([...(config.ios?.associatedDomains ?? []), `webcredentials:${passkeyRP}`])] } } : {}),
    extra: { ...config.extra, riderPrivateDiagnostics, ...(passkeyRP ? { riderPasskeyRP: passkeyRP } : {}), ...(easProjectId ? { eas: { ...config.extra?.eas, projectId: easProjectId } } : {}) },
    plugins: [
      ...config.plugins.map((plugin) => {
        if (plugin === 'react-native-maps') return ['react-native-maps', { androidGoogleMapsApiKey }];
        if (passkeyRP && Array.isArray(plugin) && plugin[0] === 'expo-secure-store') {
          // Passkeys use Apple's system verification; keep the generated Face ID
          // purpose string truthful without changing ordinary SecureStore use.
          return [plugin[0], { ...plugin[1], faceIDPermission: 'Rider Comms uses Face ID to confirm your identity when you choose to sign in with a passkey.' }];
        }
        if (isIosProductionBuild && Array.isArray(plugin) && plugin[0] === 'expo-notifications') {
          return [plugin[0], { ...plugin[1], mode: 'production' }];
        }
        return plugin;
      }),
      './plugins/withCompactNavigationIsland.cjs',
      './plugins/withIosPlaceSelection.cjs',
    ],
  };
};
