import * as React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Linking, StatusBar, Text } from 'react-native';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthProvider, forgetRiderOnDevice, SESSION_ENDED_NOTICE, useAuth } from '../../src/auth/AuthContext';
import { STARTUP_STORAGE_DEADLINE_MS } from '../../src/navigation/startupDeadline';
import { RiderCommsClient } from '../../src/api/client';

const SAFE_AREA_METRICS = {
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
  frame: { x: 0, y: 0, width: 320, height: 640 },
};

const KEY = 'rider-comms.auth-v2';

const mockGetItemAsync = jest.fn();
const mockSetItemAsync = jest.fn();
const mockDeleteItemAsync = jest.fn();
const mockClearTemporaryExports = jest.fn();

jest.mock('../../src/security/accountExportFiles', () => ({
  pruneExpiredAccountExports: jest.fn(),
  clearTemporaryAccountExports: (...args: unknown[]) => mockClearTemporaryExports(...args),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockGetItemAsync(...args),
  setItemAsync: (...args: unknown[]) => mockSetItemAsync(...args),
  deleteItemAsync: (...args: unknown[]) => mockDeleteItemAsync(...args),
}));

interface MockClient {
  logIn: jest.Mock;
  getMe: jest.Mock;
  acceptTerms?: jest.Mock;
  logOut: jest.Mock;
  deleteAccount: jest.Mock;
}

let mockClientImpl: MockClient;

jest.mock('../../src/api/client', () => {
  const actual = jest.requireActual('../../src/api/client');
  return {
    ...actual,
    RiderCommsClient: jest.fn().mockImplementation(() => mockClientImpl),
  };
});

function cachedSession(overrides: Partial<{ riderId: string; token: string; emailVerified: boolean }> = {}): string {
  return JSON.stringify({ riderId: 'me', token: 'tok', emailVerified: false, ...overrides });
}

async function renderAuth() {
  return renderHook(() => useAuth(), {
    wrapper: ({ children }) => (
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <AuthProvider>{children}</AuthProvider>
      </SafeAreaProvider>
    ),
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Linking, 'addEventListener').mockReturnValue({ remove: jest.fn() } as ReturnType<typeof Linking.addEventListener>);
  mockGetItemAsync.mockReset().mockResolvedValue(null);
  mockSetItemAsync.mockReset().mockResolvedValue(undefined);
  mockDeleteItemAsync.mockReset().mockResolvedValue(undefined);
  mockClearTemporaryExports.mockReset();
  mockClientImpl = {
    logIn: jest.fn(async () => JSON.parse(cachedSession())),
    getMe: jest.fn(async () => ({ riderId: 'me', username: 'me', emailVerified: true })),
    logOut: jest.fn(async () => undefined),
    deleteAccount: jest.fn(async () => ({})),
  };
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function flushSplashDelay(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(1_000);
  });
}

test.each([
  { remember: true, needsTerms: false },
  { remember: false, needsTerms: false },
  { remember: true, needsTerms: true },
  { remember: false, needsTerms: true },
  { remember: true, needsTerms: false, offline: true },
])('Remember me $remember controls durable login across a new launch (terms gate: $needsTerms, offline: $offline)', async ({ remember, needsTerms, offline }) => {
  const keychain = new Map<string, string>();
  function validateKey(key: string): void {
    // Expo SecureStore rejects keys outside this alphabet before reaching iOS.
    if (!/^[a-zA-Z0-9._-]+$/.test(key)) throw new Error('Invalid SecureStore key');
  }
  mockGetItemAsync.mockImplementation(async (key: string) => {
    validateKey(key);
    return keychain.get(key) ?? null;
  });
  mockSetItemAsync.mockImplementation(async (key: string, value: string) => {
    validateKey(key);
    keychain.set(key, value);
  });
  mockDeleteItemAsync.mockImplementation(async (key: string) => {
    validateKey(key);
    keychain.delete(key);
  });

  if (needsTerms) {
    const currentTerms = '2026-10-01';
    let accepted = false;
    mockClientImpl.logIn.mockResolvedValue({ ...JSON.parse(cachedSession()), termsAccepted: false });
    mockClientImpl.getMe.mockImplementation(async () => ({
      riderId: 'me', username: 'me', emailVerified: true, termsAccepted: accepted, termsVersion: currentTerms,
    }));
    mockClientImpl.acceptTerms = jest.fn(async () => { accepted = true; return { accepted }; });
  }

  const mount = () => render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  const first = await mount();
  await flushSplashDelay();
  await fireEvent.changeText(await screen.findByLabelText('Username'), 'rider_one');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'fixture_password');
  expect(screen.getByRole('checkbox', { checked: true })).toBeTruthy();
  if (!remember) await fireEvent.press(screen.getByRole('checkbox'));
  const statusBar = jest.spyOn(StatusBar, 'pushStackEntry');
  await fireEvent.press(screen.getByTestId('auth-submit'));
  if (needsTerms) {
    expect(await screen.findByText('Updated terms')).toBeTruthy();
    expect(statusBar).toHaveBeenCalledWith(expect.objectContaining({ barStyle: 'light-content' }));
    expect(keychain.has(KEY)).toBe(remember);
    await fireEvent.press(screen.getByText('I agree'));
    expect(mockClientImpl.acceptTerms).toHaveBeenCalledWith('2026-10-01');
  }
  statusBar.mockRestore();
  mockClientImpl.getMe.mockClear();
  expect(await screen.findByText('Signed in content')).toBeTruthy();
  expect(keychain.has(KEY)).toBe(remember);
  // Remount the full provider with only SecureStore carrying state forward.
  await first.unmount();
  if (offline) mockClientImpl.getMe.mockRejectedValueOnce(new Error('offline'));

  await mount();
  await flushSplashDelay();
  if (remember) {
    expect(await screen.findByText('Signed in content')).toBeTruthy();
    expect(mockClientImpl.getMe).toHaveBeenCalledTimes(1);
  } else {
    expect(await screen.findByLabelText('Username')).toBeTruthy();
    expect(mockClientImpl.getMe).not.toHaveBeenCalled();
  }
});

test('restores a cached session and re-persists it with a fresh emailVerified flag', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession({ emailVerified: false }) : null));
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'me', username: 'me', emailVerified: true });
  const { result } = await renderAuth();

  await flushSplashDelay();

  await waitFor(() => expect(result.current.riderId).toBe('me'));
  expect(result.current.emailVerified).toBe(true);
  expect(mockSetItemAsync).toHaveBeenCalledWith(KEY, expect.stringContaining('"emailVerified":true'));
  expect(mockClearTemporaryExports).not.toHaveBeenCalled();
});

test('opens a validated remembered session without rewriting unchanged credentials', async () => {
  const saved = { ...JSON.parse(cachedSession({ emailVerified: true })), termsAccepted: true };
  mockGetItemAsync.mockResolvedValue(JSON.stringify(saved));
  const { result } = await renderAuth();
  await flushSplashDelay();
  expect(result.current.riderId).toBe('me');
  expect(mockSetItemAsync).not.toHaveBeenCalled();
});

test('skips restoring when there is no cached session', async () => {
  const { result } = await renderAuth();
  await flushSplashDelay();

  expect(mockClientImpl.getMe).not.toHaveBeenCalled();
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
  // AuthProvider renders AuthScreen (not children) while unauthenticated, so
  // the hook container this test's renderHook() wraps around useAuth()
  // never mounts at all -- result.current stays at its ref default.
  expect(result.current).toBeNull();
});

test('malformed stored sessions cannot leave a former rider\'s exported JSON behind', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? '{"unusable":true}' : null));
  await renderAuth();
  await flushSplashDelay();

  expect(mockClientImpl.getMe).not.toHaveBeenCalled();
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
});

test('private export cleanup failure does not block signed-out startup', async () => {
  mockClearTemporaryExports.mockImplementation(() => { throw new Error('filesystem busy'); });
  await renderAuth();
  await flushSplashDelay();

  expect(mockClientImpl.getMe).not.toHaveBeenCalled();
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith(KEY);
});

test('clears the stored session on a 401 without surfacing a restore error', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  const { ApiError } = jest.requireActual('../../src/api/client');
  mockClientImpl.getMe.mockRejectedValue(new ApiError(401, { error: 'unauthorized' }));
  await renderAuth();

  await flushSplashDelay();

  await waitFor(() => expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY));
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
});

test('keeps the stored session and reports a retryable error on a non-auth restore failure', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  mockClientImpl.getMe.mockRejectedValue(new Error('network down'));
  await renderAuth();

  await flushSplashDelay();

  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith(KEY);
  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith('privatePeerTrust.v1.me', expect.any(Object));
  expect(mockClearTemporaryExports).not.toHaveBeenCalled();
});

test('treats a riderId mismatch between the cache and the server as a restore failure', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession({ riderId: 'me' }) : null));
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'someone-else', username: 'x', emailVerified: true });
  const { result } = await renderAuth();

  await flushSplashDelay();

  expect(result.current).toBeNull();
  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith(KEY);
});

test('logOut calls the server, then always clears the local session even if that call fails', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  mockClientImpl.logOut.mockRejectedValue(new Error('network down'));
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current.riderId).toBe('me'));

  await act(async () => {
    // Catch the expected network rejection inside act so local cleanup settles.
    await expect(result.current.logOut()).rejects.toThrow('network down');
  });

  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
  expect(screen.getByLabelText('Username')).toBeTruthy();
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
});

test('sign-out clears the saved credential after an in-flight offline refresh writes it', async () => {
  let stored: string | null = cachedSession();
  mockGetItemAsync.mockImplementation(async () => stored);
  mockDeleteItemAsync.mockImplementation(async () => { stored = null; });
  mockClientImpl.getMe.mockRejectedValueOnce(new Error('offline'));

  let finishWrite!: () => void;
  mockSetItemAsync.mockImplementation((_key: string, value: string) => new Promise<void>((resolve) => {
    finishWrite = () => { stored = value; resolve(); };
  }));
  const first = await renderAuth();
  await flushSplashDelay();
  const signedIn = first.result.current;
  expect(signedIn.riderId).toBe('me');

  await act(async () => { jest.advanceTimersByTime(2_000); });
  expect(mockSetItemAsync).toHaveBeenCalledWith(KEY, expect.stringContaining('"emailVerified":true'));

  let signOut!: Promise<void>;
  await act(async () => { signOut = signedIn.logOut(); });
  expect(mockDeleteItemAsync).not.toHaveBeenCalled();
  await act(async () => { finishWrite(); await signOut; });
  expect(stored).toBeNull();

  await first.unmount();
  await renderAuth();
  await flushSplashDelay();
  expect(screen.getByLabelText('Username')).toBeTruthy();
});

test('signs out when the server rejects the session mid-use, once', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current.riderId).toBe('me'));
  mockDeleteItemAsync.mockClear();

  const calls = (RiderCommsClient as unknown as jest.Mock).mock.calls;
  const onUnauthorized = calls[calls.length - 1][3] as () => void;
  await act(async () => {
    onUnauthorized();
    onUnauthorized();
  });

  expect(mockDeleteItemAsync).toHaveBeenCalledTimes(1);
  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);  // The sign-in screen says why, so it doesn't look like a crash or a bug.
  expect(await screen.findByText(SESSION_ENDED_NOTICE)).toBeTruthy();
});

test('local sign-out continues when the private export cache cannot be cleared', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  mockClearTemporaryExports.mockImplementationOnce(() => { throw new Error('locked external viewer'); });
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current.riderId).toBe('me'));

  await act(async () => { await result.current.logOut(); });

  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith('privatePeerTrust.v1.me', expect.any(Object));
});

test('deleteAccount clears the local session only after the server call succeeds', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current.riderId).toBe('me'));

  await act(async () => {
    await result.current.deleteAccount();
  });

  expect(mockClientImpl.deleteAccount).toHaveBeenCalled();
  expect(mockDeleteItemAsync).toHaveBeenCalledWith('privatePeerTrust.v1.me', expect.any(Object));
  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith('privatePeerTrust.v1.someone', expect.any(Object));
  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
});

test('deleting an account forgets that rider\'s data on the phone, and nobody else\'s', async () => {
  await AsyncStorage.multiSet([
    ['riderComms.rideHistory.me', '[]'],
    ['riderComms.queuedHazardReports.me', '[]'],
    ['@rider-comms/saved-places/me', '{}'],
    ['riderComms.rideHistory.someone', '[]'],
    ['riderComms.onboarded', '1'],
  ]);
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current.riderId).toBe('me'));
  await act(async () => { await result.current.deleteAccount(); });
  expect([...await AsyncStorage.getAllKeys()].sort()).toEqual(['privateCache.install.rider', 'riderComms.onboarded', 'riderComms.rideHistory.someone']);
});

test('forgetting a rider on the phone never throws', async () => {
  jest.spyOn(AsyncStorage, 'getAllKeys').mockRejectedValueOnce(new Error('disk'));
  await expect(forgetRiderOnDevice('me')).resolves.toBeUndefined();
});

test('deleteAccount leaves the local session intact when the server call fails', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  mockClientImpl.deleteAccount.mockRejectedValue(new Error('network down'));
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current.riderId).toBe('me'));

  await expect(act(async () => {
    await result.current.deleteAccount();
  })).rejects.toThrow('network down');

  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith(KEY);
  expect(mockDeleteItemAsync).not.toHaveBeenCalledWith('privatePeerTrust.v1.me', expect.any(Object));
  expect(mockClearTemporaryExports).not.toHaveBeenCalled();
  expect(result.current.riderId).toBe('me');
});

test('asks an existing account to agree to the current Terms before showing the app', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession({ emailVerified: true }) : null));
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'me', username: 'me', emailVerified: true, termsAccepted: false, termsVersion: '2026-10-01' });
  mockClientImpl.acceptTerms = jest.fn(async () => ({ accepted: true }));
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await flushSplashDelay();

  expect(await screen.findByText('Updated terms')).toBeTruthy();
  expect(screen.queryByText('Signed in content')).toBeNull();
  await fireEvent.press(screen.getByText('I agree'));
  expect(mockClientImpl.acceptTerms).toHaveBeenCalledWith('2026-10-01');
  expect(await screen.findByText('Signed in content')).toBeTruthy();
});

test('keeps the Terms gate up with an error when saving the agreement fails, and offers the legal pages and sign-out', async () => {
  const { Linking } = jest.requireActual('react-native') as typeof import('react-native');
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession({ emailVerified: true }) : null));
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'me', username: 'me', emailVerified: true, termsAccepted: false, termsVersion: '2026-10-01' });
  mockClientImpl.acceptTerms = jest.fn(async () => { throw new Error('offline'); });
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await flushSplashDelay();
  await screen.findByText('Updated terms');

  await act(async () => { await fireEvent.press(screen.getByText('I agree')); });
  expect(await screen.findByText('Couldn’t save your agreement. Check your connection and try again.')).toBeTruthy();
  expect(screen.queryByText('Signed in content')).toBeNull();

  await fireEvent.press(screen.getByText('Terms of Service'));
  await fireEvent.press(screen.getByText('Community Guidelines'));
  await fireEvent.press(screen.getByText('Privacy Policy'));
  expect(openURL).toHaveBeenCalledTimes(3);

  await act(async () => { await fireEvent.press(screen.getByText('Sign out')); });
  expect(mockClientImpl.logOut).toHaveBeenCalled();
  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
  openURL.mockRestore();
});

test.each([false, true])('a late terms agreement never reopens a departing session (logout still pending: %s)', async (logoutPending) => {
  const cached = { ...JSON.parse(cachedSession({ emailVerified: true })), termsAccepted: false };
  mockGetItemAsync.mockResolvedValue(JSON.stringify(cached));
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'me', username: 'me', emailVerified: true, termsAccepted: false, termsVersion: '2026-10-01' });
  let finishAgreement!: (result: { accepted: boolean }) => void;
  mockClientImpl.acceptTerms = jest.fn(() => new Promise(resolve => { finishAgreement = resolve; }));
  let finishLogout!: () => void;
  if (logoutPending) mockClientImpl.logOut.mockImplementationOnce(() => new Promise<void>(resolve => { finishLogout = resolve; }));
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await flushSplashDelay();
  await screen.findByText('Updated terms');
  mockSetItemAsync.mockClear();
  await fireEvent.press(screen.getByText('I agree'));
  expect(mockClientImpl.acceptTerms).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Sign out'));
  expect(mockClientImpl.logOut).toHaveBeenCalledTimes(1);
  if (!logoutPending) expect(await screen.findByLabelText('Username')).toBeTruthy();
  await act(async () => { finishAgreement({ accepted: true }); });
  expect(screen.queryByText('Signed in content')).toBeNull();
  expect(mockSetItemAsync).not.toHaveBeenCalled();
  if (logoutPending) await act(async () => { finishLogout(); });
  expect(await screen.findByLabelText('Username')).toBeTruthy();
  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
});

test('a previous account agreement cannot replace a later signed-in account', async () => {
  const cached = { ...JSON.parse(cachedSession({ emailVerified: true })), termsAccepted: false };
  mockGetItemAsync.mockResolvedValue(JSON.stringify(cached));
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'me', username: 'me', emailVerified: true, termsAccepted: false, termsVersion: '2026-10-01' });
  let finishAgreement!: (result: { accepted: boolean }) => void;
  mockClientImpl.acceptTerms = jest.fn(() => new Promise(resolve => { finishAgreement = resolve; }));
  function Identity() { return <Text>{useAuth().riderId}</Text>; }
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Identity /></AuthProvider>
    </SafeAreaProvider>,
  );
  await flushSplashDelay();
  await fireEvent.press(await screen.findByText('I agree'));
  await fireEvent.press(screen.getByText('Sign out'));
  await screen.findByLabelText('Username');
  const replacement = { riderId: 'replacement', token: 'replacement_fixture', emailVerified: true, termsAccepted: true };
  mockClientImpl.logIn.mockResolvedValue(replacement);
  await fireEvent.changeText(screen.getByLabelText('Username'), 'replacement');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'fixture_password');
  await fireEvent.press(screen.getByTestId('auth-submit'));
  expect(await screen.findByText('replacement')).toBeTruthy();
  expect(mockSetItemAsync).toHaveBeenLastCalledWith(KEY, JSON.stringify(replacement));
  mockSetItemAsync.mockClear();
  await act(async () => { finishAgreement({ accepted: true }); });
  expect(screen.getByText('replacement')).toBeTruthy();
  expect(mockSetItemAsync).not.toHaveBeenCalled();
});

test('sign-out still wins if a confirmed agreement is waiting for the ordered native write', async () => {
  const cached = { ...JSON.parse(cachedSession({ emailVerified: true })), termsAccepted: false };
  let stored: string | null = JSON.stringify(cached);
  mockGetItemAsync.mockImplementation(async () => stored);
  mockDeleteItemAsync.mockImplementation(async () => { stored = null; });
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'me', username: 'me', emailVerified: true, termsAccepted: false, termsVersion: '2026-10-01' });
  mockClientImpl.acceptTerms = jest.fn(async () => ({ accepted: true }));
  let finishWrite!: () => void;
  mockSetItemAsync.mockImplementation((_key: string, value: string) => new Promise<void>(resolve => {
    finishWrite = () => { stored = value; resolve(); };
  }));
  let finishLogout!: () => void;
  mockClientImpl.logOut.mockImplementationOnce(() => new Promise<void>(resolve => { finishLogout = resolve; }));
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await flushSplashDelay();
  await fireEvent.press(await screen.findByText('I agree'));
  expect(mockSetItemAsync).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Sign out'));
  await act(async () => { finishWrite(); });
  expect(screen.queryByText('Signed in content')).toBeNull();
  await act(async () => { finishLogout(); });
  expect(await screen.findByLabelText('Username')).toBeTruthy();
  expect(stored).toBeNull();
});

test.each([
  { storageFails: true, networkFails: false },
  { storageFails: false, networkFails: true },
  { storageFails: true, networkFails: true },
])('Terms sign-out remains locally signed out after storage=$storageFails network=$networkFails failures', async ({ storageFails, networkFails }) => {
  const cached = { ...JSON.parse(cachedSession({ emailVerified: true })), termsAccepted: false };
  let stored: string | null = JSON.stringify(cached);
  mockGetItemAsync.mockImplementation(async () => stored);
  mockDeleteItemAsync.mockImplementation(async () => {
    if (storageFails) throw new Error('fixture native deletion failure');
    stored = null;
  });
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'me', username: 'me', emailVerified: true, termsAccepted: false, termsVersion: '2026-10-01' });
  if (networkFails) mockClientImpl.logOut.mockRejectedValueOnce(new Error('fixture transport failure'));
  let finishAgreement!: (result: { accepted: boolean }) => void;
  mockClientImpl.acceptTerms = jest.fn(() => new Promise(resolve => { finishAgreement = resolve; }));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await render(<SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>);
    await flushSplashDelay();
    await fireEvent.press(await screen.findByText('I agree'));
    await fireEvent.press(screen.getByText('Sign out'));
    expect(await screen.findByLabelText('Username')).toBeTruthy();
    expect(screen.queryByText('Signing out…')).toBeNull();
    expect(mockClientImpl.logOut).toHaveBeenCalledTimes(1);
    expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
    await act(async () => { finishAgreement({ accepted: true }); });
    expect(screen.queryByText('Signed in content')).toBeNull();
    expect(screen.getByLabelText('Username')).toBeTruthy();
    expect(mockSetItemAsync).not.toHaveBeenCalled();
    // A failed native deletion is not a successful persistent deletion.
    expect(stored).toBe(storageFails ? JSON.stringify(cached) : null);
    if (storageFails) expect(warn).toHaveBeenCalledWith('[rider-comms] Saved session storage failed', expect.any(Error));
  } finally { warn.mockRestore(); }
});

test('treats an unreadable saved session as signed out, without a restore error', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => {
    if (key === KEY) throw new Error('Couldn’t decrypt the value');
    return null;
  });
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await flushSplashDelay();

  expect(await screen.findByLabelText('Username')).toBeTruthy();
  expect(screen.queryByText('We couldn’t check your saved session. Retry or sign in again.')).toBeNull();
  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
  expect(mockClientImpl.getMe).not.toHaveBeenCalled();
  expect(mockClearTemporaryExports).toHaveBeenCalledTimes(1);
});

test('logs out even when the saved session can’t be deleted', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  mockDeleteItemAsync.mockRejectedValue(new Error('keychain unavailable'));
  mockSetItemAsync.mockRejectedValue(new Error('keychain unavailable'));
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current?.riderId).toBe('me'));

  await act(async () => { await result.current?.logOut(); });

  expect(mockClientImpl.logOut).toHaveBeenCalled();
  await waitFor(() => expect(screen.getByLabelText('Username')).toBeTruthy());
  warn.mockRestore();
});

test('a late session-ended response from before logout leaves the newly signed-in rider alone', async () => {
  mockGetItemAsync.mockImplementation(async (key: string) => (key === KEY ? cachedSession() : null));
  const { result } = await renderAuth();
  await flushSplashDelay();
  await waitFor(() => expect(result.current.riderId).toBe('me'));

  const calls = (RiderCommsClient as unknown as jest.Mock).mock.calls;
  const staleUnauthorized = calls[calls.length - 1][3] as () => void;
  const messageOwner = calls[calls.length - 1][5] as { riderId: string; mode: string; isCurrent: () => boolean };
  expect(messageOwner).toMatchObject({ riderId: 'me', mode: 'legacy' });
  expect(messageOwner.isCurrent()).toBe(true);
  await act(async () => { await result.current.logOut(); });
  expect(messageOwner.isCurrent()).toBe(false);

  mockClientImpl.logIn.mockResolvedValue(JSON.parse(cachedSession({ riderId: 'other_rider', token: 'replacement-session', emailVerified: true })));
  mockClientImpl.getMe.mockResolvedValue({ riderId: 'other_rider', username: 'other_rider', emailVerified: true });
  await fireEvent.changeText(await screen.findByLabelText('Username'), 'other_rider');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'fixture_password');
  await fireEvent.press(screen.getByTestId('auth-submit'));
  await waitFor(() => expect(result.current.riderId).toBe('other_rider'));
  mockDeleteItemAsync.mockClear();

  await act(async () => { staleUnauthorized(); });

  expect(result.current?.riderId).toBe('other_rider');
  expect(mockDeleteItemAsync).not.toHaveBeenCalled();
  expect(screen.queryByText(SESSION_ENDED_NOTICE)).toBeNull();
});

test('opening the reset return link checks a running session and shows sign-in only after 401', async () => {
  let onUrl: ((event: { url: string }) => void) | undefined;
  const remove = jest.fn();
  const listener = jest.spyOn(Linking, 'addEventListener').mockImplementation((_event, handler) => {
    onUrl = handler;
    return { remove } as ReturnType<typeof Linking.addEventListener>;
  });
  try {
    mockGetItemAsync.mockResolvedValue(cachedSession());
    const { result } = await renderAuth();
    await flushSplashDelay();
    await waitFor(() => expect(result.current.riderId).toBe('me'));
    mockClientImpl.getMe.mockClear();
    mockDeleteItemAsync.mockClear();
    const calls = (RiderCommsClient as unknown as jest.Mock).mock.calls;
    const onUnauthorized = calls[calls.length - 1][3] as () => void;
    await act(async () => { onUrl?.({ url: 'ridercomms://join?code=ABC234' }); });
    expect(mockClientImpl.getMe).not.toHaveBeenCalled();
    await act(async () => { onUrl?.({ url: 'ridercomms://signin' }); });
    expect(mockClientImpl.getMe).toHaveBeenCalledTimes(1);
    expect(mockDeleteItemAsync).not.toHaveBeenCalled();
    mockClientImpl.getMe.mockImplementationOnce(async () => {
      onUnauthorized();
      throw new Error('Server rejected expired session');
    });
    await act(async () => { onUrl?.({ url: 'ridercomms://signin' }); });
    expect(mockDeleteItemAsync).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(SESSION_ENDED_NOTICE)).toBeTruthy();
    expect(remove).toHaveBeenCalled();
  } finally {
    listener.mockRestore();
  }
});

test('a stalled keychain read offers retry without deleting the remembered session', async () => {
  let late: (value: string | null) => void = () => {};
  mockGetItemAsync.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce(cachedSession());
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Restored map</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await act(async () => { await jest.advanceTimersByTimeAsync(STARTUP_STORAGE_DEADLINE_MS); });
  expect(mockDeleteItemAsync).not.toHaveBeenCalled();
  expect(mockClientImpl.getMe).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: /^Retry$/ }));
  await flushSplashDelay();
  await act(async () => { late(null); });
  expect(screen.getByText('Restored map')).toBeTruthy();
  expect(mockDeleteItemAsync).not.toHaveBeenCalled();
});
