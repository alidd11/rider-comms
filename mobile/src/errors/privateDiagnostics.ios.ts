import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import type { PrivateDiagnosticCategory, PrivateDiagnosticMode } from './privateDiagnostics.ts';

type SDK = typeof import('@sentry/react-native');
type ErrorEvent = Parameters<NonNullable<import('@sentry/react-native').ReactNativeOptions['beforeSend']>>[0];

const CATEGORIES = new Set<PrivateDiagnosticCategory | 'synthetic-probe'>([
  'app-error', 'voice-reconnecting', 'voice-recovered', 'voice-disconnected',
  'voice-connect-error', 'voice-media-unavailable', 'voice-authorization-expired',
  'voice-microphone-unpublished', 'voice-input-unavailable', 'voice-playback-disabled', 'synthetic-probe',
]);
const MODES = new Set<PrivateDiagnosticMode>(['app', 'group', 'nearby']);
const DISCONNECT_REASONS = new Set([
  'client', 'same-identity', 'participant-removed', 'room-closed', 'server-shutdown',
  'state-mismatch', 'join-failure', 'unclassified',
]);
const MAX_PER_SESSION = 16;
const DEDUPLICATION_MS = 60_000;

type DiagnosticConfig = { dsn: string; release: string; build: string; probe?: string };

function diagnosticsConfig(): DiagnosticConfig | undefined {
  const config = Constants.expoConfig;
  const settings = config?.extra?.riderPrivateDiagnostics;
  const build = Constants.platform?.ios?.buildNumber;
  const version = config?.version;
  const execution = Constants.executionEnvironment;
  // Expo prebuild's iOS constants identify installed builds as bare.
  if (Constants.debugMode || (execution !== 'bare' && execution !== 'standalone')
      || settings?.profile !== 'testflight-diagnostics'
      || typeof settings.dsn !== 'string'
      || !/^https:\/\/[a-f0-9]{32}@o\d+\.ingest(?:\.[a-z0-9-]+)?\.sentry\.io\/4512588589826128$/.test(settings.dsn)
      || typeof settings.commit !== 'string' || !/^[a-f0-9]{40}$/.test(settings.commit)
      || !build || !/^\d{1,12}$/.test(build) || !version || !/^\d+\.\d+\.\d+$/.test(version)) return;
  const probe = typeof settings.probe === 'string' && /^[a-f0-9]{8,16}$/.test(settings.probe)
    ? settings.probe : undefined;
  return { dsn: settings.dsn, release: `com.ridercomms.app@${version}+${build}.${settings.commit.slice(0, 12)}`, build, probe };
}

function sanitizeEvent(event: ErrorEvent, config: DiagnosticConfig): ErrorEvent | null {
  const category = event.tags?.category as PrivateDiagnosticCategory | 'synthetic-probe';
  const mode = event.tags?.mode as PrivateDiagnosticMode;
  if (!CATEGORIES.has(category) || !MODES.has(mode)) return null;
  const synthetic = category === 'synthetic-probe';
  const probe = synthetic ? config.probe : undefined;
  if (synthetic && (mode !== 'app' || !probe)) return null;
  const reason = category === 'voice-disconnected' && typeof event.tags?.reason === 'string'
    && DISCONNECT_REASONS.has(event.tags.reason) ? event.tags.reason : undefined;
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: 'javascript',
    level: 'error',
    environment: 'private-testflight',
    release: config.release,
    dist: config.build,
    message: `Rider Comms iOS diagnostic: ${category}`,
    fingerprint: [config.release, category, mode, ...(probe ? [probe] : [])],
    user: { ip_address: '0.0.0.0' },
    tags: {
      category, mode, build: config.build, synthetic: synthetic ? 'true' : 'false',
      ...(probe ? { probe } : {}),
      ...(reason ? { reason } : {}),
    },
  };
}

let sdk: Promise<SDK> | undefined;
let count = 0;
const lastSent = new Map<string, number>();

function getSDK(config: DiagnosticConfig): Promise<SDK> {
  sdk ??= Promise.resolve().then(() => {
    // Keep SDK initialization out of bootstrap, including for default-off builds.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const client = require('@sentry/react-native') as SDK;
    client.init({
      dsn: config.dsn,
      release: config.release,
      dist: config.build,
      environment: 'private-testflight',
      enableNative: false,
      enableNativeCrashHandling: false,
      autoInitializeNativeSdk: false,
      enableNativeNagger: false,
      sendDefaultPii: false,
      defaultIntegrations: false,
      enableAutoSessionTracking: false,
      sendClientReports: false,
      maxBreadcrumbs: 0,
      beforeBreadcrumb: () => null,
      enableLogs: false,
      tracesSampleRate: 0,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      beforeSend: (event) => sanitizeEvent(event, config),
    });
    return client;
  });
  return sdk;
}

export function reportPrivateDiagnostic(category: PrivateDiagnosticCategory, mode: PrivateDiagnosticMode, reason?: string): void {
  const config = diagnosticsConfig();
  if (!config || !CATEGORIES.has(category) || !MODES.has(mode)) return;
  const key = `${category}:${mode}`;
  const now = Date.now();
  const previous = lastSent.get(key);
  if (count >= MAX_PER_SESSION || (previous !== undefined && now - previous < DEDUPLICATION_MS)) return;
  count += 1;
  lastSent.set(key, now);
  void getSDK(config).then((client) => client.captureEvent({ tags: { category, mode, reason } })).catch(() => {});
}

let probeStarted = false;

export function launchPrivateDiagnosticProbe(): void {
  const config = diagnosticsConfig();
  if (!config?.probe || probeStarted) return;
  probeStarted = true;
  const key = `private-diagnostic:${config.release}:${config.probe}`;
  void (async () => {
    if (await AsyncStorage.getItem(key)) return;
    const client = await getSDK(config);
    // Mark the attempt before enqueueing. A tester controls the probe through
    // the build, so retries cannot flood the alert rule on subsequent launches.
    await AsyncStorage.setItem(key, 'attempted');
    client.captureEvent({ tags: { category: 'synthetic-probe', mode: 'app' } });
  })().catch(() => {});
}
