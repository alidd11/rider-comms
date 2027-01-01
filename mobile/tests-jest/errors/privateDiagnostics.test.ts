import type { ReactNativeOptions } from '@sentry/react-native';

const mockConfig = {
  executionEnvironment: 'bare',
  debugMode: false,
  expoConfig: { version: '1.0.0', extra: {} as Record<string, unknown> },
  platform: { ios: { buildNumber: '13' } },
};
const mockTransport = jest.fn();
const mockInit = jest.fn<void, [ReactNativeOptions]>();
const mockCaptureEvent = jest.fn();
const mockProbeRead = jest.fn<Promise<string | null>, [string]>();
const mockProbeWrite = jest.fn<Promise<void>, [string, string]>();
jest.mock('expo-constants', () => ({ __esModule: true, default: mockConfig }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: {
    getItem: (...args: [string]) => mockProbeRead(...args),
    setItem: (...args: [string, string]) => mockProbeWrite(...args),
  },
}));
jest.mock('@sentry/react-native', () => ({
  init: (options: ReactNativeOptions) => mockInit(options),
  captureEvent: (event: unknown) => mockCaptureEvent(event),
}));

const dsn = 'https://0123456789abcdef0123456789abcdef@o123.ingest.sentry.io/4512588589826128';
const commit = 'a'.repeat(40);
const config = { profile: 'testflight-diagnostics', dsn, commit, probe: '00112233' };

function reporter() {
  let module!: typeof import('../../src/errors/privateDiagnostics.ios');
  jest.isolateModules(() => {
    module = jest.requireActual<typeof module>('../../src/errors/privateDiagnostics.ios');
  });
  return module;
}

async function settle() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockConfig.debugMode = false;
  mockConfig.executionEnvironment = 'bare';
  mockConfig.expoConfig.extra = { riderPrivateDiagnostics: config };
  mockProbeRead.mockResolvedValue(null);
  mockProbeWrite.mockResolvedValue(undefined);
  mockCaptureEvent.mockImplementation(async (event) => {
    const options = mockInit.mock.calls[0][0];
    const filtered = await options.beforeSend?.({
      ...event, type: undefined, event_id: 'b'.repeat(32), timestamp: 1_760_000_000,
      user: { email: 'private@example.test' },
      request: { url: 'https://private.example.test/?token=discard' },
      breadcrumbs: [{ message: 'location discard' }],
      extra: { path: 'GPS data discard' },
      exception: { values: [{ value: 'raw microphone exception discard' }] },
      tags: { ...event.tags, route: 'discard' },
    }, {});
    if (filtered) mockTransport(filtered);
    return 'b'.repeat(32);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

test.each(['missing', 'production', 'wrong-project', 'expo-go', 'dev'])(
  'keeps reporting and the probe off in %s builds', async (variant) => {
    if (variant === 'missing') mockConfig.expoConfig.extra = {};
    if (variant === 'production') mockConfig.expoConfig.extra = { riderPrivateDiagnostics: { ...config, profile: 'production' } };
    if (variant === 'wrong-project') mockConfig.expoConfig.extra = { riderPrivateDiagnostics: { ...config, dsn: dsn.replace(/\d+$/, '123') } };
    if (variant === 'expo-go') mockConfig.executionEnvironment = 'storeClient';
    if (variant === 'dev') mockConfig.debugMode = true;
    const { reportPrivateDiagnostic, launchPrivateDiagnosticProbe } = reporter();
    reportPrivateDiagnostic('voice-disconnected', 'group');
    launchPrivateDiagnosticProbe();
    await settle();
    expect(mockInit).not.toHaveBeenCalled();
    expect(mockProbeRead).not.toHaveBeenCalled();
    expect(mockTransport).not.toHaveBeenCalled();
  },
);

test('uses only the allowlisted event data, with a time and session budget', async () => {
  const { reportPrivateDiagnostic } = reporter();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1_000);
  reportPrivateDiagnostic('voice-disconnected', 'group', 'same-identity');
  reportPrivateDiagnostic('voice-disconnected', 'group', 'arbitrary raw reason');
  reportPrivateDiagnostic('voice-disconnected', 'nearby', 'arbitrary raw reason');
  for (let i = 1; i < 25; i += 1) {
    clock.mockReturnValue(1_000 + i * 60_000);
    reportPrivateDiagnostic('app-error', 'app');
  }
  await settle();
  expect(mockInit).toHaveBeenCalledTimes(1);
  expect(mockInit).toHaveBeenCalledWith(expect.objectContaining({
    dsn, enableNative: false, sendDefaultPii: false, defaultIntegrations: false,
    enableAutoSessionTracking: false, sendClientReports: false, enableLogs: false,
    tracesSampleRate: 0, replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0,
  }));
  expect(mockTransport).toHaveBeenCalledTimes(16);
  expect(mockTransport.mock.calls[0][0]).toEqual({
    type: undefined, event_id: 'b'.repeat(32), timestamp: 1_760_000_000, platform: 'javascript',
    level: 'error', environment: 'private-testflight', release: 'com.ridercomms.app@1.0.0+13.aaaaaaaaaaaa',
    dist: '13', message: 'Rider Comms iOS diagnostic: voice-disconnected',
    fingerprint: ['com.ridercomms.app@1.0.0+13.aaaaaaaaaaaa', 'voice-disconnected', 'group'],
    user: { ip_address: '0.0.0.0' },
    tags: { category: 'voice-disconnected', mode: 'group', build: '13', synthetic: 'false', reason: 'same-identity' },
  });
  expect(mockTransport.mock.calls[1][0].tags).not.toHaveProperty('reason');
  expect(mockInit.mock.calls[0][0].beforeSend?.({ type: undefined, message: 'unsolicited SDK event' }, {})).toBeNull();
});

test('repeated launches dispatch one marked non-crash probe per build and installation', async () => {
  const { launchPrivateDiagnosticProbe } = reporter();
  launchPrivateDiagnosticProbe();
  launchPrivateDiagnosticProbe();
  await settle();
  expect(mockProbeWrite).toHaveBeenCalledTimes(1);
  expect(mockTransport).toHaveBeenCalledTimes(1);
  expect(mockTransport.mock.calls[0][0].tags).toEqual({
    category: 'synthetic-probe', mode: 'app', build: '13', probe: '00112233', synthetic: 'true',
  });
  mockProbeRead.mockResolvedValue('attempted');
  reporter().launchPrivateDiagnosticProbe();
  await settle();
  expect(mockTransport).toHaveBeenCalledTimes(1);
});

test('transport initialization failure cannot interrupt the calling flow', async () => {
  mockInit.mockImplementationOnce(() => { throw new Error('fixture transport unavailable'); });
  const { reportPrivateDiagnostic } = reporter();
  expect(() => reportPrivateDiagnostic('app-error', 'app')).not.toThrow();
  await settle();
  expect(mockTransport).not.toHaveBeenCalled();
});

test('diagnostics drop every breadcrumb before transmission', async () => {
  const { reportPrivateDiagnostic } = reporter();
  reportPrivateDiagnostic('app-error', 'app');
  await settle();
  expect(mockInit).toHaveBeenCalledTimes(1);
  const options = mockInit.mock.calls[0][0];
  expect(options.beforeBreadcrumb?.({ message: 'synthetic breadcrumb' }, {})).toBeNull();
});
