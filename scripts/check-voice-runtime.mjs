import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { readNativeMapScreenSource } from './native-map-screen-source.mjs';

const [appConfigSource, mobilePackageSource, appSource, rideBarSource, proximitySource, proximityStateSource, proximityAuthorizationSource, voiceActivitySource, audioSessionSource, foregroundServiceSource, foregroundPluginSource, activeSpeakerSource, mapScreenOwnSource, presenceHookSource, mobileClientSource, settingsScreenSource, pwaSource, serverSource] = await Promise.all([
  readFile(new URL('../mobile/app.json', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/package.json', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/ride/RideBar.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/voice/ProximityVoice.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/voice/proximityVoiceState.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/voice/useNearbyVoiceAuthorization.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/audio/useVoiceActivity.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/audio/audioSession.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/audio/voiceForegroundService.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/plugins/withAndroidVoiceForegroundService.js', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/voice/ActiveSpeakerBridge.tsx', import.meta.url), 'utf8'),
  readNativeMapScreenSource(),
  readFile(new URL('../mobile/src/screens/usePresence.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/api/client.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/screens/SettingsScreen.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../docs/app.js', import.meta.url), 'utf8'),
  // The backend's request handling spans server.ts and its route modules.
  Promise.all([
    readFile(new URL('../backend/src/server.ts', import.meta.url), 'utf8'),
    ...(await readdir(new URL('../backend/src/routes/', import.meta.url)))
      .filter((name) => name.endsWith('.ts'))
      .sort()
      .map((name) => readFile(new URL(`../backend/src/routes/${name}`, import.meta.url), 'utf8')),
  ]).then((sources) => sources.join('\n')),
]);
// MapScreen.tsx delegates Nearby Voice presence (Go Live state, the
// presence poll, mutual exclusion with private rides) to usePresence.ts --
// checked together since assertions below don't care which file a given
// literal lives in.
const mapScreenSource = mapScreenOwnSource + presenceHookSource;

const appConfig = JSON.parse(appConfigSource);
const mobilePackage = JSON.parse(mobilePackageSource);
// Plugins are either a name or a [name, options] pair.
const plugins = new Set((appConfig?.expo?.plugins ?? []).map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin)));
for (const plugin of ['@livekit/react-native-expo-plugin', '@config-plugins/react-native-webrtc']) {
  assert.ok(plugins.has(plugin), `Native voice requires Expo config plugin: ${plugin}`);
}
assert.equal(
  mobilePackage?.dependencies?.['@supersami/rn-foreground-service'],
  '2.2.5',
  'Android background voice must pin the LiveKit example foreground-service bridge',
);
assert.ok(
  plugins.has('./plugins/withAndroidVoiceForegroundService'),
  'Android background voice requires the local foreground-service manifest plugin',
);
const androidPermissions = new Set(appConfig?.expo?.android?.permissions ?? []);
for (const permission of ['RECORD_AUDIO', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MICROPHONE', 'WAKE_LOCK']) {
  assert.ok(androidPermissions.has(permission), `Android background voice requires permission: ${permission}`);
}
assert.match(
  foregroundPluginSource,
  /ForegroundService'[\s\S]*ForegroundServiceTask'[\s\S]*'android:foregroundServiceType': 'microphone'/,
  'Expo prebuild must declare both native foreground-service components as microphone services',
);
assert.match(
  foregroundServiceSource,
  /PermissionsAndroid\.PERMISSIONS\.RECORD_AUDIO[\s\S]*PermissionsAndroid\.request[\s\S]*startService\([\s\S]*ServiceType: 'microphone'/,
  'Android background voice must grant microphone access before starting a microphone-typed foreground service',
);
assert.match(
  foregroundServiceSource,
  /startService\([\s\S]*service\.isRunning\(\)[\s\S]*stopServiceAll\(\)[\s\S]*Android background voice service couldn’t start/,
  'Native voice must confirm Android actually entered foreground-service state before LiveKit becomes ready',
);

assert.match(
  appSource,
  /registerGlobals\(\{\s*autoConfigureAudioSession:\s*false\s*\}\)/,
  'Rider Comms must disable LiveKit automatic iOS audio management because audioSession.ts owns AVAudioSession',
);

for (const [label, source] of [['private ride', rideBarSource], ['proximity', proximitySource]]) {
  assert.doesNotMatch(
    source,
    /<LiveKitRoom[^>]*\baudio(?:\s|=|>)/s,
    `${label} voice must not auto-publish an open microphone from LiveKitRoom`,
  );
}

const muteIndex = voiceActivitySource.indexOf('await createdTrack.mute();');
const publishIndex = voiceActivitySource.indexOf('await localParticipant.publishTrack(createdTrack);');
assert.ok(muteIndex >= 0 && publishIndex > muteIndex, 'Native microphone track must be muted before publication');

// Both clients decide when to transmit with the same adaptive gate:
// shared/src/voiceActivity.ts natively, its browser port in the PWA
// (behavioural parity is checked by scripts/check-voice-activity.mjs).
assert.match(
  voiceActivitySource,
  /new VoiceActivityGate\(\)[\s\S]*if \(stale\) gate\.current\?\.reset\(\);[\s\S]*gate\.current\?\.update\(latestVolume\.current, now\)/,
  'Native VOX must use the shared adaptive VoiceActivityGate',
);
assert.match(
  pwaSource,
  /new globalThis\.RiderVoiceActivity\.VoiceActivityGate\(\)[\s\S]*voiceActivityGate\.update\(rms, voiceLastLevelAt\)/,
  'PWA VOX must use the shared adaptive VoiceActivityGate port',
);
assert.match(
  pwaSource,
  /voiceIsSpeaking && performance\.now\(\) - voiceLastLevelAt > VOICE_LEVEL_STALE_MS/,
  'PWA VOX must close the mic when the level meter stops',
);
assert.match(
  audioSessionSource,
  /audioCategory:\s*'playAndRecord'[\s\S]*audioCategoryOptions:\s*\[[^\]]*'mixWithOthers'[^\]]*'allowBluetoothA2DP'/,
  'iOS voice must preserve external music mixing and A2DP output where the selected route supports it',
);
assert.match(
  audioSessionSource,
  /manageAudioFocus:\s*true[\s\S]*audioFocusMode:\s*'gainTransientMayDuck'/,
  'Android voice must request ducking focus instead of stopping external music',
);
const foregroundStartIndex = audioSessionSource.indexOf('await startAndroidVoiceForegroundService();');
const nativeAudioStartIndex = audioSessionSource.indexOf('await AudioSession.startAudioSession();');
assert.ok(
  foregroundStartIndex >= 0 && nativeAudioStartIndex > foregroundStartIndex,
  'Android foreground protection must be established before the native LiveKit audio session becomes ready',
);
assert.match(
  audioSessionSource,
  /AudioSession\.stopAudioSession\(\)[\s\S]*stopAndroidVoiceForegroundService\(\)/,
  'The last native voice owner must tear down both audio routing and the Android foreground service',
);

assert.match(
  rideBarSource,
  /voice\.token\s*&&\s*voice\.url\s*&&\s*audioSession\.ready/,
  'Private ride voice must wait for native audio-session readiness before connecting',
);
assert.match(
  proximitySource,
  /connect=\{audioSessionReady\}/,
  'Proximity voice must wait for native audio-session readiness before connecting',
);
assert.match(
  proximitySource,
  /const \{ muted: manuallyMuted, setMuted: setManuallyMuted[^}]*\} = useVoiceMute\(\)[\s\S]*<Pressable[\s\S]*onPress=\{handleVoiceControlPress\}/,
  'Native public proximity voice must expose a rider-operated mute/recovery control instead of a status-only surface',
);
assert.match(
  proximitySource,
  /<VoiceActivityBridge[\s\S]*enabled=\{!manuallyMuted\}/,
  'Native public proximity mute must fail closed by disabling VOX transmission in every authorised pair room',
);
assert.match(
  proximitySource,
  /audioSessionRetryVersion[\s\S]*setAudioSessionRetryVersion[\s\S]*setRefreshVersion/,
  'Native public proximity voice must support rider-initiated audio-session and authorization recovery without disabling Nearby presence',
);
assert.match(
  proximitySource,
  /error && connectedPeers\.size > 0[\s\S]*setRefreshVersion[\s\S]*return;/,
  'Native proximity retry must preserve healthy pair rooms when only one authorised peer connection fails',
);
assert.match(
  proximitySource,
  /consecutiveRefreshFailures[\s\S]*resolveProximityVoiceRetryDelay[\s\S]*setTimeout\(\(\) => void refresh\(\), nextRefreshMs\)/,
  'Native proximity authorization must retry transient failures sooner before backing off to the normal refresh cadence',
);
assert.match(
  proximitySource,
  /cause instanceof ApiError[\s\S]*cause\.status === 408[\s\S]*cause\.status >= 500[\s\S]*normalRefreshMs/,
  'Native proximity authorization must not aggressively retry permanent or rate-limited API responses',
);
assert.match(
  proximitySource,
  /onError=\{\(message\) => setAudioSessionError/,
  'Native VOX microphone failures must use the audio recovery path instead of masquerading as a peer-room transport failure',
);
assert.match(
  pwaSource,
  /voiceManuallyMuted[\s\S]*async function toggleVoiceMute\(\)/,
  'PWA public proximity voice must retain the equivalent mute/recovery control',
);
assert.match(
  rideBarSource,
  /voice\.error[\s\S]*voice\.retryable[\s\S]*scheduleVoiceRetry\(\)/,
  'Private ride voice must retry transient token failures that happen before LiveKitRoom exists',
);
assert.match(
  rideBarSource,
  /function useVoiceAudioSession\(active: boolean, retryKey: number\)[\s\S]*\[active, retryKey\]/,
  'Native private-ride audio routing must support an explicit rider-initiated retry without requiring the ride to change',
);
assert.match(
  rideBarSource,
  /const retryVoiceManually = React\.useCallback[\s\S]*if \(audioSessionError\) setAudioSessionRetryVersion[\s\S]*setVoiceRetryVersion/,
  'Native voice manual retry must re-acquire failed audio routing without churning a healthy session, and refresh voice credentials',
);
assert.match(
  rideBarSource,
  /voiceFailure\)[\s\S]*retryVoiceManually\(\)[\s\S]*Retry voice/,
  'Native voice failure UI must expose a rider-initiated retry action',
);
assert.match(
  pwaSource,
  /shouldRetryVoiceConnection\(error\)[\s\S]*scheduleVoiceReconnect\(requestedTarget\)/,
  'PWA voice must retry transient token/connect failures that happen before a room exists',
);
assert.match(
  pwaSource,
  /shouldRetryVoiceConnection\(error\)[\s\S]*NotAllowedError[\s\S]*SecurityError[\s\S]*NotFoundError[\s\S]*return false/,
  'PWA voice must not timer-retry microphone permission/security/no-device failures',
);
assert.match(
  pwaSource,
  /async function resumeVoiceMeterContext\(\)[\s\S]*context\.resume\(\)[\s\S]*context\.state === 'running'/,
  'PWA voice must explicitly resume a suspended Web Audio VOX context',
);
assert.match(
  pwaSource,
  /context\.onstatechange = \(\) => \{[\s\S]*context\.state !== 'running'\) setVoiceSpeaking\(false\)[\s\S]*renderVoiceStatus\(\)/,
  'PWA voice must fail closed when Web Audio stops running instead of leaving transmission latched on',
);
assert.match(
  pwaSource,
  /meterNeedsResume[\s\S]*Resume voice[\s\S]*resumeVoiceMeterContext\(\)/,
  'PWA voice must expose rider-initiated recovery when its VOX analyser is suspended',
);
assert.match(
  activeSpeakerSource,
  /RoomEvent\.ActiveSpeakersChanged/,
  'Native voice must use LiveKit active-speaker events rather than infer remote speaking from mute state',
);
assert.match(
  proximitySource,
  /<ActiveSpeakerBridge[\s\S]*speakerIds\.includes\(connection\.peerId\)/,
  'Native proximity voice must surface which authorised nearby peer is actively speaking',
);
assert.match(
  serverSource,
  /PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS[\s\S]*authorizationLeaseMs:\s*PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS/,
  'Backend public voice must publish an explicit renewable authorization lease',
);
assert.match(
  proximitySource,
  /const expireAuthorizationLease[\s\S]*setConnections\(\[\]\)[\s\S]*setAuthorizationExpired\(true\)/,
  'Native public voice must fail closed when its proximity authorization lease expires',
);
assert.match(
  proximitySource,
  /useNearbyVoiceAuthorization\(active, expireAuthorizationLease\)/,
  'Native public voice must wire authorization expiry to room teardown',
);
assert.match(
  proximitySource,
  /const request = startRequest\(\);[\s\S]*?await client\.getChannelVoiceToken\(\)[\s\S]*?if \(!cancelled && acceptResponse\(request, timing\.authorizationLeaseMs\)\) \{[\s\S]*?setConnections\(/,
  'Native public voice must install connections only for a current, authorised server response',
);
assert.match(
  proximityAuthorizationSource,
  /request\.generation !== generation\.current\) return false;[\s\S]*?const nextDeadline = request\.startedAt \+ leaseMs;[\s\S]*?if \(now >= nextDeadline\) return false;[\s\S]*?deadline\.current = nextDeadline/,
  'Native public voice must reject superseded or expired responses before renewing the lease',
);
assert.match(
  proximityAuthorizationSource,
  /AppState\.addEventListener\('change'[\s\S]*?state !== 'active'[\s\S]*?Date\.now\(\) < deadline\.current\) return;[\s\S]*?expire\(\);[\s\S]*?generation\.current \+= 1;/,
  'Native public voice must expire stale rooms on resume and fence in-flight replies',
);
assert.match(
  proximitySource,
  /setConnectedPeers\(\(current\) => prunePeerSet[\s\S]*setSpeakingPeers\(\(current\) => prunePeerSet[\s\S]*setLocalSpeakingPeers\(\(current\) => prunePeerSet/,
  'Native public voice must immediately prune stale connected, remote-speaking and local-speaking peer state',
);
assert.match(
  proximityStateSource,
  /localSpeaking[\s\S]*Nearby Voice · You speaking/,
  'Native Nearby Voice status must expose when the local rider is transmitting',
);
assert.match(
  pwaSource,
  /function expirePublicVoiceAuthorizationLease\(\)[\s\S]*setVoiceSpeaking\(false\)[\s\S]*proximityVoiceRooms\.clear\(\)[\s\S]*scheduleVoiceReconnect\('channel'\)/,
  'PWA public voice must mute and disconnect stale pair rooms when authorization cannot be renewed',
);
assert.match(
  pwaSource,
  /renewPublicVoiceAuthorizationLease\(response\.authorizationLeaseMs\)/,
  'PWA public voice must renew its authorization lease only after a successful server response',
);
assert.match(
  pwaSource,
  /publicVoiceConnectInFlight[\s\S]*publicVoiceRefreshPending[\s\S]*queueMicrotask\(\(\) => syncVoiceConnection\(\)\)/,
  'PWA public voice must serialize overlapping authorization/connect refreshes and replay one pending refresh',
);
assert.match(
  rideBarSource,
  /<ActiveSpeakerBridge[\s\S]*activeSpeakerLabel/,
  'Native private rides must surface the active speaker in persistent ride UI',
);

const profileWrite = mapScreenSource.indexOf("await client.updateProfile(riderId, { shareLocation: true });");
const localGoLive = mapScreenSource.indexOf('setPublicLive(true);');
assert.ok(
  profileWrite >= 0 && localGoLive > profileWrite,
  'Nearby Voice must confirm backend location-sharing consent before enabling local presence',
);
assert.match(
  mapScreenSource,
  /requestCurrentLocation\(false, Location\.Accuracy\.High, false\)/,
  'Nearby Voice presence must request a high-accuracy fix compatible with backend presence validation',
);
assert.match(
  mapScreenSource,
  /<ProximityVoice\s+enabled=\{publicLive\}\s+peerIds=\{ridersInZone\}[\s>]/,
  'Nearby Voice transport must be controlled by session-scoped live state, not durable profile consent',
);
assert.match(
  mapScreenSource,
  /const \[publicLive, setPublicLive\] = React\.useState\(false\)/,
  'Native Nearby must require a fresh opt-in for each mounted app session',
);
assert.match(
  mapScreenSource,
  /if \(publicLive && \(!shareLocation \|\| activeRide\)\) setPublicLive\(false\)/,
  'Native Nearby must stop public presence when consent is disabled or a private ride becomes active',
);
assert.match(
  mapScreenSource,
  /await client\.getMe\(\)[\s\S]*identity\.emailVerified/,
  'Native Nearby must explain the verified-account prerequisite before opening voice',
);
assert.match(
  pwaSource,
  /const PRESENCE_REFRESH_MS = 8_000[\s\S]*presenceRefreshInFlight/,
  'PWA presence must refresh inside the 5–10s product cadence without overlapping GPS/network work',
);
assert.match(
  pwaSource,
  /schedulePublicVoiceRefresh\(response\.refreshAfterMs\)/,
  'PWA public voice must renew authorization on the server-advertised cadence instead of every presence ping',
);
assert.match(
  pwaSource,
  /session\?\.emailVerified === false[\s\S]*Verify your email before joining Nearby Voice/,
  'PWA Nearby must explain the verified-account prerequisite before requesting microphone/location access',
);
assert.match(
  mobileClientSource,
  /resendVerification\(\): Promise<\{ sent: boolean \}>[\s\S]*\/auth\/resend-verification/,
  'Native account client must expose verification resend so Nearby eligibility can recover',
);
assert.match(
  settingsScreenSource,
  /client\.resendVerification\(\)/,
  'Native Settings must call the verification resend endpoint for Nearby Voice recovery',
);
assert.match(
  settingsScreenSource,
  /Resend verification email/,
  'Native Settings must expose a verification resend action for Nearby Voice',
);
assert.match(
  pwaSource,
  /async function resendVerificationEmail\(\)[\s\S]*\/auth\/resend-verification/,
  'PWA Settings must expose a verification resend action for Nearby Voice',
);
// The public web app is retired (docs/app/20-startup.js): its entry point
// only runs one of a few narrow, purpose-built screens (verify, reset, a
// ride-invite/notification native handoff) or redirects away, and none of
// those boot the full app. That removes the auto-rejoin risk structurally —
// there is no reachable path left that could resume a persisted
// public-live session on a cold launch, because there is no reachable path
// that starts the app at all.
assert.doesNotMatch(
  pwaSource.slice(pwaSource.indexOf('async function init()')),
  /startApp\(\)/,
  'The retired PWA entry point must never boot the full app, or a persisted public-live session could auto-rejoin Nearby Voice on cold launch again',
);
assert.match(
  pwaSource,
  /events\.TrackSubscribed[\s\S]*track\.attach\(\)/,
  'PWA voice must attach subscribed remote audio tracks for playback',
);
assert.match(
  pwaSource,
  /events\.TrackUnsubscribed[\s\S]*track\.detach\(\)/,
  'PWA voice must detach remote audio tracks during teardown',
);
assert.match(
  pwaSource,
  /events\.ActiveSpeakersChanged[\s\S]*voiceRemoteSpeakersByRoom/,
  'PWA voice must track LiveKit remote active speakers',
);
assert.match(
  pwaSource,
  /voiceSpeakerChip[\s\S]*remoteSpeakerSummary/,
  'PWA public voice must render a visible active-speaker indicator',
);
assert.match(
  pwaSource,
  /ridePillVoiceLabel[\s\S]*remoteSpeakerSummary[\s\S]*You speaking/,
  'PWA private-ride speaker identity must remain visible in the global ride pill across tabs',
);

console.log('Native/PWA LiveKit bootstrap, safe microphone, and active-speaker invariants valid');
