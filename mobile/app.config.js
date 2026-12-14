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
  const isIosProductionBuild =
    process.env.EAS_BUILD_PLATFORM === 'ios' && process.env.EAS_BUILD_PROFILE === 'production';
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
    extra: { ...config.extra, ...(passkeyRP ? { riderPasskeyRP: passkeyRP } : {}), ...(easProjectId ? { eas: { ...config.extra?.eas, projectId: easProjectId } } : {}) },
    plugins: [
      ...config.plugins.map((plugin) => {
        if (plugin === 'react-native-maps') return ['react-native-maps', { androidGoogleMapsApiKey }];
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
