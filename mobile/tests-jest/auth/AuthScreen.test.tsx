import * as React from 'react';
import { Alert, AppState, Dimensions, Platform, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AuthProvider } from '../../src/auth/AuthContext';
import { SuspendedSignIn, type AppealResult, type SuspensionNotice } from '../../src/api/suspensionAppeal';
import { styles as authStyles } from '../../src/auth/AuthContext.styles';

// The sign-in screen AuthProvider shows when there is no saved session:
// validation, login, signup, password recovery and server error messages.

const SAFE_AREA_METRICS = {
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
  frame: { x: 0, y: 0, width: 320, height: 640 },
};
const KEY = 'rider-comms.auth-v2';

const mockGetItemAsync = jest.fn();
const mockSetItemAsync = jest.fn();
const mockDeleteItemAsync = jest.fn();
const mockPasskeyAvailable = jest.fn();
const mockPasskeyAuthorize = jest.fn();
jest.mock('../../src/auth/nativeRiderPasskeys', () => ({
  nativeRiderPasskeys: { available: () => mockPasskeyAvailable(), authorize: (...args: unknown[]) => mockPasskeyAuthorize(...args) },
}));
const mockAppleAuthorize = jest.fn();
jest.mock('../../src/auth/nativeAppleAuthorization', () => ({
  nativeAppleAuthorization: { available: async () => true, authorize: (...args: unknown[]) => mockAppleAuthorize(...args) },
}));
jest.mock('../../src/auth/AppleAuthButton', () => ({
  AppleAuthButton: ({ enabled, busy, purpose, onPress }: {
    enabled: boolean; busy: boolean; purpose: string; onPress: () => void;
  }) => {
    const { Pressable, Text } = jest.requireActual('react-native');
    return enabled ? <Pressable testID="auth-apple" disabled={busy} onPress={onPress}><Text>{purpose === 'signup' ? 'Sign up with Apple' : 'Sign in with Apple'}</Text></Pressable> : null;
  },
}));


jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockGetItemAsync(...args),
  setItemAsync: (...args: unknown[]) => mockSetItemAsync(...args),
  deleteItemAsync: (...args: unknown[]) => mockDeleteItemAsync(...args),
}));

interface MockClient {
  getMe: jest.Mock;
  logIn: jest.Mock;
  signUp: jest.Mock;
  updateProfile: jest.Mock;
  requestPasswordReset: jest.Mock;
  resetPassword: jest.Mock;
  appleAvailability: jest.Mock;
  passkeyAvailability: jest.Mock;
  beginPasskeySignIn: jest.Mock;
  completePasskeySignIn: jest.Mock;
  issueAppleChallenge: jest.Mock;
  completeAppleSignIn: jest.Mock;
}

let mockClientImpl: MockClient;

jest.mock('../../src/api/client', () => {
  const actual = jest.requireActual('../../src/api/client');
  return {
    ...actual,
    RiderCommsClient: jest.fn().mockImplementation(() => mockClientImpl),
  };
});

// Imported after jest.mock so tests build the real error class.
const { ApiError } = jest.requireActual('../../src/api/client') as typeof import('../../src/api/client');

async function renderSignedOut() {
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {
    jest.advanceTimersByTime(1_000);
  });
  await screen.findByLabelText('Username');
}

async function fillLogin(username: string, password: string): Promise<void> {
  await fireEvent.changeText(screen.getByLabelText('Username'), username);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
}

async function press(label: string): Promise<void> {
  await act(async () => {
    await fireEvent.press(screen.getByText(label));
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockGetItemAsync.mockReset().mockResolvedValue(null);
  mockSetItemAsync.mockReset().mockResolvedValue(undefined);
  mockDeleteItemAsync.mockReset().mockResolvedValue(undefined);
  mockPasskeyAvailable.mockReset().mockReturnValue(false);
  mockPasskeyAuthorize.mockReset();
  mockAppleAuthorize.mockReset().mockResolvedValue({ state: 'a'.repeat(43), identityToken: 'fixture-identity', authorizationCode: 'fixture-code' });
  mockClientImpl = {
    passkeyAvailability: jest.fn(async () => ({ enabled: true })),
    beginPasskeySignIn: jest.fn(async () => ({ options: { challenge: 'x'.repeat(43), rpId: 'riders.example.test' } })),
    completePasskeySignIn: jest.fn(async () => ({ riderId: 'passkey-rider', token: 'test-session', emailVerified: true })),
    getMe: jest.fn(),
    logIn: jest.fn(async () => ({ riderId: 'rider_me', token: 'tok', emailVerified: true })),
    signUp: jest.fn(async () => ({ riderId: 'rider_new', token: 'new-tok', emailVerified: false, emailVerificationSent: true })),
    updateProfile: jest.fn(async () => ({})),
    requestPasswordReset: jest.fn(async () => ({ accepted: true })),
    resetPassword: jest.fn(async () => ({ reset: true })),
    appleAvailability: jest.fn(async () => ({ enabled: false })),
    issueAppleChallenge: jest.fn(async () => ({ challengeId: 'a'.repeat(43), nonce: 'n'.repeat(43) })),
    completeAppleSignIn: jest.fn(async () => ({ riderId: 'rider_apple', token: 'fixture-session', emailVerified: true, termsAccepted: true })),
  };
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('iOS smoke selectors track actual login focus without changing accessibility labels', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await renderSignedOut();
  await fireEvent(screen.getByLabelText('Username'), 'focus');
  expect(screen.getByTestId('auth-username-editing')).toBe(screen.getByLabelText('Username'));
  expect(screen.getByTestId('auth-password')).toBe(screen.getByLabelText('Password'));
  await fireEvent(screen.getByLabelText('Password'), 'focus');
  await fireEvent(screen.getByLabelText('Username'), 'blur');
  expect(screen.getByTestId('auth-password-editing')).toBe(screen.getByLabelText('Password'));
  expect(screen.getByTestId('auth-username')).toBe(screen.getByLabelText('Username'));
  await fireEvent(screen.getByLabelText('Password'), 'blur');
  expect(screen.getByTestId('auth-password')).toBe(screen.getByLabelText('Password'));
  expect(screen.queryByTestId('auth-password-editing')).toBeNull();
});

test('iOS login and signup avoid idle bounce without disabling overflow scrolling', async () => {
  const originalGetDimensions = Dimensions.get.bind(Dimensions);
  jest.spyOn(Dimensions, 'get').mockImplementation((key) => key === 'window'
    ? { width: 320, height: 640, scale: 2, fontScale: 1 } : originalGetDimensions(key));
  await renderSignedOut();
  const loginScroll = screen.getByTestId('auth-scroll');
  expect(loginScroll.props.alwaysBounceVertical).toBe(false);
  expect(loginScroll.props.bounces).toBe(false);
  expect(loginScroll.props.scrollEnabled).not.toBe(false);
  const loginPadding = StyleSheet.flatten(loginScroll.props.contentContainerStyle).paddingTop as number;

  await fireEvent.press(screen.getByText('Create account'));
  const signupScroll = screen.getByTestId('auth-scroll');
  expect(signupScroll.props.scrollEnabled).not.toBe(false);
  expect(StyleSheet.flatten(signupScroll.props.contentContainerStyle).paddingTop).toBeLessThan(loginPadding);
  expect(screen.getByLabelText('Email address')).toBeTruthy();
});

test('sign-in actions keep a 44pt target and high-contrast primary copy', async () => {
  await renderSignedOut();
  const signIn = StyleSheet.flatten(screen.getByTestId('auth-submit').props.style);
  const label = StyleSheet.flatten(screen.getByText('Sign in').props.style);
  expect(signIn.minHeight).toBeGreaterThanOrEqual(44);
  expect(authStyles.passwordToggle).toMatchObject({ width: 44, height: 44 });
  expect(authStyles.forgotButton.minHeight).toBeGreaterThanOrEqual(44);
  expect(authStyles.createAccountButton.minHeight).toBeGreaterThanOrEqual(44);
  const luminance = (hex: string) => {
    const [r, g, b] = hex.slice(1).match(/../g)!.map((part) => parseInt(part, 16) / 255)
      .map((x) => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
  };
  const [dark, light] = [luminance(label.color), luminance(signIn.backgroundColor)].sort((a, b) => a - b);
  expect((light! + 0.05) / (dark! + 0.05)).toBeGreaterThanOrEqual(4.5);
});

test('validates the username and password before calling the server', async () => {
  await renderSignedOut();

  await fillLogin('a', 'correct-horse');
  await press('Sign in');
  expect(screen.getByRole('alert')).toHaveTextContent('Use 3–20 letters, numbers, or underscores for your username.');

  await fillLogin('rider_one', '');
  await press('Sign in');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter your password.');
  expect(mockClientImpl.logIn).not.toHaveBeenCalled();
});

test('logs in with an existing short password, remembers the session and shows the app', async () => {
  await renderSignedOut();
  await fillLogin('  rider_one  ', 'old-pass');
  await press('Sign in');

  expect(mockClientImpl.logIn).toHaveBeenCalledWith('rider_one', 'old-pass');
  await screen.findByText('Signed in content');
  expect(mockSetItemAsync).toHaveBeenCalledWith(KEY, JSON.stringify({ riderId: 'rider_me', token: 'tok', emailVerified: true }));
});

test('doesn’t store the session when Remember me is turned off', async () => {
  await renderSignedOut();
  await fireEvent.press(screen.getByText('Remember me'));
  await fillLogin('rider_one', 'correct-horse');
  await press('Sign in');

  await screen.findByText('Signed in content');
  expect(mockSetItemAsync).not.toHaveBeenCalledWith(KEY, expect.anything());
  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
});

test.each([
  [new ApiError(401, { error: 'invalid_credentials' }), 'The username or password is incorrect.'],
  [new ApiError(403, { error: 'account_suspended' }), 'This account has been suspended for breaking the community rules. Contact support if you think this is a mistake.'],
  [new ApiError(429, { error: 'rate_limited' }), 'Too many attempts. Wait a moment and try again.'],
  [new ApiError(500, { error: 'something_new' }), 'Rider Comms isn’t responding right now. Try again in a moment.'],
  [new ApiError(400, {}), 'That didn’t work. Try again.'],
  [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'The request timed out. Check your connection and try again.'],
  [new TypeError('Network request failed'), 'Couldn’t reach Rider Comms. Check your connection and try again.'],
])('explains a failed login (%s)', async (error, message) => {
  mockClientImpl.logIn.mockRejectedValueOnce(error);
  await renderSignedOut();
  await fillLogin('rider_one', 'correct-horse');
  await press('Sign in');

  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByText('Signed in content')).toBeNull();
});

test('creates an account, seeds the profile name and asks the rider to verify their email', async () => {
  await renderSignedOut();
  await fireEvent.press(screen.getByText('Create account'));
  await fireEvent.changeText(screen.getByLabelText('Username'), 'new_rider');
  await fireEvent.changeText(screen.getByLabelText('Email address'), 'bad-email');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'correct-horse-1');
  await press('Create account');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address.');
  expect(mockClientImpl.signUp).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('Email address'), 'new@example.com');
  for (const invalidPassword of ['abc123!', 'abcdefgh']) {
    await fireEvent.changeText(screen.getByLabelText('Password'), invalidPassword);
    await press('Create account');
    expect(screen.getByRole('alert')).toHaveTextContent('Use a password between 8 and 128 characters, including at least one special character (for example, ! or #).');
    expect(mockClientImpl.signUp).not.toHaveBeenCalled();
  }

  await fireEvent.changeText(screen.getByLabelText('Password'), '1234567!');
  await press('Create account');
  expect(screen.getByRole('alert')).toHaveTextContent('Confirm you’re 16 or older and agree to the Terms of Service and Community Guidelines to create an account.');
  expect(mockClientImpl.signUp).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByLabelText('I’m 16 or older and agree to the Terms of Service and Community Guidelines'));
  await press('Create account');

  expect(mockClientImpl.signUp).toHaveBeenCalledWith('new_rider', 'new@example.com', '1234567!');
  expect(mockClientImpl.updateProfile).toHaveBeenCalledWith('rider_new', { displayName: 'new_rider', handle: '@new_rider' });
  await screen.findByText('Signed in content');
  expect(Alert.alert).toHaveBeenCalledWith('Account created', expect.stringContaining('Open the verification link'));
});

test('still signs the rider in when the optional first profile write fails', async () => {
  mockClientImpl.updateProfile.mockRejectedValueOnce(new Error('offline'));
  mockClientImpl.signUp.mockResolvedValueOnce({ riderId: 'rider_new', token: 'new-tok', emailVerified: false, emailVerificationSent: false });
  await renderSignedOut();
  await fireEvent.press(screen.getByText('Create account'));
  await fireEvent.changeText(screen.getByLabelText('Username'), 'new_rider');
  await fireEvent.changeText(screen.getByLabelText('Email address'), 'new@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'correct-horse-1');
  await fireEvent.press(screen.getByLabelText('I’m 16 or older and agree to the Terms of Service and Community Guidelines'));
  await press('Create account');

  await screen.findByText('Signed in content');
  expect(Alert.alert).toHaveBeenCalledWith('Account created', expect.stringContaining('verification email couldn’t be sent'));
});

test('explains a signup conflict', async () => {
  mockClientImpl.signUp.mockRejectedValueOnce(new ApiError(409, { error: 'username_taken' }));
  await renderSignedOut();
  await fireEvent.press(screen.getByText('Create account'));
  await fireEvent.changeText(screen.getByLabelText('Username'), 'taken_name');
  await fireEvent.changeText(screen.getByLabelText('Email address'), 'new@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'correct-horse-1');
  await fireEvent.press(screen.getByLabelText('I’m 16 or older and agree to the Terms of Service and Community Guidelines'));
  await press('Create account');

  expect(await screen.findByRole('alert')).toHaveTextContent('That username is already taken.');
});

test('recovers a password: request a code, then reset and return to login', async () => {
  await renderSignedOut();
  await fireEvent.press(screen.getByText('Forgot password?'));

  await fireEvent.changeText(screen.getByLabelText('Email address'), 'me@example.com');
  await press('Send reset link');
  expect(mockClientImpl.requestPasswordReset).toHaveBeenCalledWith('me@example.com');
  expect(await screen.findByText('If that address belongs to an account, we’ve sent a password reset link. It expires in one hour.')).toBeTruthy();

  await fireEvent.changeText(screen.getByLabelText('New password'), 'new-password-12');
  await press('Reset password');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the reset code from your email.');
  expect(mockClientImpl.resetPassword).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('Password reset code'), '  code-123  ');
  for (const invalidPassword of ['abc123!', 'abcdefgh']) {
    await fireEvent.changeText(screen.getByLabelText('New password'), invalidPassword);
    await press('Reset password');
    expect(screen.getByRole('alert')).toHaveTextContent('Use a password between 8 and 128 characters, including at least one special character (for example, ! or #).');
    expect(mockClientImpl.resetPassword).not.toHaveBeenCalled();
  }
  await fireEvent.changeText(screen.getByLabelText('New password'), 'reset23!');
  await press('Reset password');
  expect(mockClientImpl.resetPassword).toHaveBeenCalledWith('code-123', 'reset23!');
  expect(await screen.findByText('Password updated. Sign in again on each device.')).toBeTruthy();
  expect(screen.getByText('Sign in')).toBeTruthy();
});

test('explains an expired reset code', async () => {
  mockClientImpl.resetPassword.mockRejectedValueOnce(new ApiError(410, { error: 'expired_token' }));
  await renderSignedOut();
  await fireEvent.press(screen.getByText('Forgot password?'));
  await fireEvent.changeText(screen.getByLabelText('Email address'), 'me@example.com');
  await press('Send reset link');
  await fireEvent.changeText(screen.getByLabelText('Password reset code'), 'old-code');
  await fireEvent.changeText(screen.getByLabelText('New password'), 'new-password-12');
  await press('Reset password');

  expect(await screen.findByRole('alert')).toHaveTextContent('That reset code has expired. Request a new one.');
});

test('offers a retry when the server gives a definite answer about a saved session', async () => {
  mockGetItemAsync.mockResolvedValue(JSON.stringify({ riderId: 'rider_me', token: 'tok', emailVerified: true }));
  mockClientImpl.getMe
    .mockRejectedValueOnce(new ApiError(403, { error: 'forbidden' }))
    .mockResolvedValueOnce({ riderId: 'rider_me', username: 'me', emailVerified: true });
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {
    jest.advanceTimersByTime(1_000);
  });
  expect(await screen.findByText('We couldn’t check your saved session. Retry or sign in again.')).toBeTruthy();

  await press('Retry');
  await act(async () => {
    jest.advanceTimersByTime(1_000);
  });
  await screen.findByText('Signed in content');
});

async function renderSaved(): Promise<void> {
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <AuthProvider><Text>Signed in content</Text></AuthProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {
    jest.advanceTimersByTime(1_000);
  });
}

async function waitForRecheck(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(31_000);
  });
}

test('opens with the saved session when there is no signal at launch, then checks it again', async () => {
  // The production retry jitter can place two checks inside a large fake-time
  // advance. Fix the jitter here so each step observes one retry, not a race.
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
  const advanceOneRetry = async () => {
    await act(async () => { await jest.advanceTimersByTimeAsync(1_500); });
  };
  mockGetItemAsync.mockResolvedValue(JSON.stringify({ riderId: 'rider_me', token: 'tok', emailVerified: false, termsAccepted: true }));
  mockClientImpl.getMe
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockRejectedValueOnce(new ApiError(503, { error: 'unavailable' }))
    .mockResolvedValueOnce({ riderId: 'rider_me', username: 'me', emailVerified: true, termsAccepted: true });
  await renderSaved();
  expect(await screen.findByText('Signed in content')).toBeTruthy();
  expect(screen.queryByText('We couldn’t check your saved session. Retry or sign in again.')).toBeNull();

  expect(mockClientImpl.getMe).toHaveBeenCalledTimes(1);
  await advanceOneRetry();
  expect(mockClientImpl.getMe).toHaveBeenCalledTimes(2);
  await advanceOneRetry();
  expect(mockClientImpl.getMe).toHaveBeenCalledTimes(3);
  // The server's newer answer is saved for the next launch.
  expect(mockSetItemAsync).toHaveBeenLastCalledWith(KEY, expect.stringContaining('"emailVerified":true'));

  await waitForRecheck();
  expect(mockClientImpl.getMe).toHaveBeenCalledTimes(3);
  expect(screen.getByText('Signed in content')).toBeTruthy();
});

test('stops checking quietly when the server answers and nothing changed', async () => {
  mockGetItemAsync.mockResolvedValue(JSON.stringify({ riderId: 'rider_me', token: 'tok', emailVerified: true, termsAccepted: true }));
  mockClientImpl.getMe
    .mockRejectedValueOnce(new ApiError(502, { error: 'bad_gateway' }))
    .mockResolvedValueOnce({ riderId: 'rider_me', username: 'me', emailVerified: true, termsAccepted: true });
  await renderSaved();
  await waitForRecheck();
  expect(mockClientImpl.getMe).toHaveBeenCalledTimes(2);
  expect(mockSetItemAsync).not.toHaveBeenCalled();
  await waitForRecheck();
  expect(mockClientImpl.getMe).toHaveBeenCalledTimes(2);
});

test('signs out when the background check finds a different account', async () => {
  mockGetItemAsync.mockResolvedValue(JSON.stringify({ riderId: 'rider_me', token: 'tok', emailVerified: true, termsAccepted: true }));
  mockClientImpl.getMe
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce({ riderId: 'rider_other', username: 'other', emailVerified: true });
  await renderSaved();
  expect(await screen.findByText('Signed in content')).toBeTruthy();
  await waitForRecheck();
  expect(await screen.findByText('We couldn’t check your saved session. Retry or sign in again.')).toBeTruthy();
  expect(mockDeleteItemAsync).toHaveBeenCalledWith(KEY);
});

test('stops the background check on a definite answer other than success', async () => {
  mockGetItemAsync.mockResolvedValue(JSON.stringify({ riderId: 'rider_me', token: 'tok', emailVerified: true, termsAccepted: true }));
  mockClientImpl.getMe
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockRejectedValueOnce(new ApiError(403, { error: 'forbidden' }));
  await renderSaved();
  await waitForRecheck();
  await waitForRecheck();
  expect(mockClientImpl.getMe).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Signed in content')).toBeTruthy();
});

test('a mismatched account at launch still asks to sign in again', async () => {
  mockGetItemAsync.mockResolvedValue(JSON.stringify({ riderId: 'rider_me', token: 'tok', emailVerified: true }));
  mockClientImpl.getMe.mockResolvedValueOnce({ riderId: 'rider_other', username: 'other', emailVerified: true });
  await renderSaved();
  expect(await screen.findByText('We couldn’t check your saved session. Retry or sign in again.')).toBeTruthy();
});

test('submits from the keyboard and toggles password visibility on the login form', async () => {
  await renderSignedOut();
  await fillLogin('rider_one', 'correct-horse');
  await fireEvent.press(screen.getByLabelText('Show password'));
  expect(screen.getByLabelText('Hide password')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Hide password'));
  await act(async () => {
    await fireEvent(screen.getByLabelText('Password'), 'submitEditing');
  });
  expect(mockClientImpl.logIn).toHaveBeenCalledWith('rider_one', 'correct-horse');
});

test('opens the legal pages from signup and returns to sign in from every form', async () => {
  const { Linking } = jest.requireActual('react-native') as typeof import('react-native');
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await renderSignedOut();

  await fireEvent.press(screen.getByText('Create account'));
  await fireEvent.press(screen.getByText('Terms of Service'));
  await fireEvent.press(screen.getByText('Community Guidelines'));
  await fireEvent.press(screen.getByText('Privacy Policy'));
  expect(openURL).toHaveBeenCalledTimes(3);
  await fireEvent.press(screen.getByText('Back to sign in'));
  expect(screen.getByText('Forgot password?')).toBeTruthy();

  await fireEvent.press(screen.getByText('Forgot password?'));
  await fireEvent.press(screen.getByText('Back to sign in'));
  expect(screen.getByText('Forgot password?')).toBeTruthy();

  await fireEvent.press(screen.getByText('Forgot password?'));
  await fireEvent.changeText(screen.getByLabelText('Email address'), 'me@example.com');
  await press('Send reset link');
  await fireEvent.press(screen.getByLabelText('Show password'));
  expect(screen.getByLabelText('Hide password')).toBeTruthy();
  await fireEvent.press(screen.getByText('Back to sign in'));
  expect(screen.getByText('Forgot password?')).toBeTruthy();
});

test('signs in and out even when the device can’t save the session', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockGetItemAsync.mockRejectedValue(new Error('keychain unavailable'));
  mockSetItemAsync.mockRejectedValue(new Error('keychain unavailable'));
  mockDeleteItemAsync.mockRejectedValue(new Error('keychain unavailable'));
  await renderSignedOut();
  expect(screen.queryByText('We couldn’t check your saved session. Retry or sign in again.')).toBeNull();

  await fillLogin('rider_one', 'correct-horse');
  await press('Sign in');

  expect(await screen.findByText('Signed in content')).toBeTruthy();
  expect(screen.queryByText(/could not reach the account service/i)).toBeNull();
  expect(warn).toHaveBeenCalled();
});

test('returning iOS Apple login uses the shared persisted session without touching password login', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockClientImpl.appleAvailability.mockResolvedValue({ enabled: true });
  await renderSignedOut();
  await press('Sign in with Apple');
  expect(mockAppleAuthorize).toHaveBeenCalledWith({ state: 'a'.repeat(43), nonce: 'n'.repeat(43), requestEmail: false });
  expect(mockClientImpl.completeAppleSignIn).toHaveBeenCalledWith(
    expect.objectContaining({ purpose: 'login' }), null, expect.anything(),
  );
  expect(mockSetItemAsync.mock.calls.some(([key, value]) => key === KEY && String(value).includes('fixture-session'))).toBe(true);
  expect(mockClientImpl.logIn).not.toHaveBeenCalled();
});

test('Apple signup keeps the age and policy gate without requiring a manual email or password', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockClientImpl.appleAvailability.mockResolvedValue({ enabled: true });
  await renderSignedOut();
  await press('Create account');
  await press('Sign up with Apple');
  expect(screen.getByRole('alert')).toHaveTextContent(/Choose a username/);
  await fireEvent.changeText(screen.getByLabelText('Username'), 'new_apple_rider');
  await press('Sign up with Apple');
  expect(screen.getByRole('alert')).toHaveTextContent(/Confirm you’re 16 or older/);
  await fireEvent.press(screen.getByRole('checkbox'));
  await press('Sign up with Apple');
  expect(mockClientImpl.completeAppleSignIn).toHaveBeenCalledWith(
    expect.objectContaining({ purpose: 'signup' }),
    { username: 'new_apple_rider', acceptTerms: true, ageConfirmed: true },
    expect.anything(),
  );
  expect(mockAppleAuthorize).toHaveBeenCalledWith(expect.objectContaining({ requestEmail: true }));
  expect(mockClientImpl.signUp).not.toHaveBeenCalled();
});

test('Apple cancellation does not change the current session or show an error', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockClientImpl.appleAvailability.mockResolvedValue({ enabled: true });
  mockAppleAuthorize.mockRejectedValue({ code: 'ERR_REQUEST_CANCELED' });
  await renderSignedOut();
  await press('Sign in with Apple');
  expect(mockClientImpl.completeAppleSignIn).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTestId('auth-submit')).toBeTruthy();
});

test('switching auth modes ignores a late native Apple result', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockClientImpl.appleAvailability.mockResolvedValue({ enabled: true });
  let resolveNative!: (proof: { state: string; identityToken: string; authorizationCode: string }) => void;
  mockAppleAuthorize.mockReturnValue(new Promise((resolve) => { resolveNative = resolve; }));
  await renderSignedOut();
  await press('Sign in with Apple');
  await press('Create account');
  await act(async () => {
    resolveNative({ state: 'a'.repeat(43), identityToken: 'late-fixture', authorizationCode: 'late-code' });
  });
  expect(mockClientImpl.completeAppleSignIn).not.toHaveBeenCalled();
  expect(screen.getByText('Sign up with Apple')).toBeTruthy();
});

test('Apple availability retries a temporary outage without changing password sign-in', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockClientImpl.appleAvailability.mockRejectedValueOnce(new ApiError(503, {})).mockResolvedValueOnce({ enabled: true });
  await renderSignedOut();
  expect(screen.queryByText('Sign in with Apple')).toBeNull();
  expect(screen.getByTestId('auth-submit')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(1_500); });
  expect(screen.getByText('Sign in with Apple')).toBeTruthy();
  expect(mockClientImpl.appleAvailability).toHaveBeenCalledTimes(2);
});

test('Apple availability can recover on foreground after the automatic retry failed', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let change: ((state: 'active' | 'background') => void) | undefined;
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    change = handler;
    return { remove };
  });
  mockClientImpl.appleAvailability
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ enabled: true });
  await renderSignedOut();
  await act(async () => { jest.advanceTimersByTime(1_500); });
  await act(async () => { change?.('background'); });
  expect(mockClientImpl.appleAvailability).toHaveBeenCalledTimes(2);
  await act(async () => { change?.('active'); });
  expect(screen.getByText('Sign in with Apple')).toBeTruthy();
  await act(async () => { change?.('active'); });
  expect(mockClientImpl.appleAvailability).toHaveBeenCalledTimes(3);
});

test('Apple availability does not retry an older server that has no endpoint', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockClientImpl.appleAvailability.mockRejectedValue(new ApiError(404, {}));
  await renderSignedOut();
  await act(async () => { jest.advanceTimersByTime(3_000); });
  expect(mockClientImpl.appleAvailability).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Sign in with Apple')).toBeNull();
});

function suspendedSignIn(submit: ConstructorParameters<typeof SuspendedSignIn>[1], overrides: Partial<SuspensionNotice> = {}) {
  return new SuspendedSignIn({
    id: '00000000-0000-4000-8000-000000000001',
    until: Date.now() + 86400000,
    appealBy: Date.now() + 172800000,
    appealSubmittedAt: null,
    message: 'This is the rider-visible decision.',
    guideline: 'Ride safely',
    legalGround: 'Rider-facing legal grounds.',
    source: 'report',
    automatedDetection: true,
    internalRedress: 'You can ask for a review.',
    externalRedress: 'Other options may be available.',
    ...overrides,
  }, submit);
}

test('proved suspension can submit an appeal without persisting a login', async () => {
  const send = jest.fn(async () => 'submitted' as const);
  mockClientImpl.logIn.mockRejectedValueOnce(suspendedSignIn(send));
  await renderSignedOut();
  await fillLogin('fixture', 'fixture-password');
  await press('Sign in');
  expect(screen.getByRole('header', { name: 'Account suspended' })).toBeTruthy();
  expect(screen.getByText('This is the rider-visible decision.')).toBeTruthy();
  expect(screen.getByText(/Suspended until /)).toBeTruthy();
  expect(screen.getByText('Community Guidelines: Ride safely')).toBeTruthy();
  expect(screen.getByText('This decision followed a report.')).toBeTruthy();
  expect(screen.getByText('Automated tools helped detect the issue.')).toBeTruthy();
  expect(screen.queryByText('Signed in content')).toBeNull();
  expect(screen.getByRole('button', { name: 'Submit appeal', disabled: true })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Appeal statement'), 'Review this decision please.');
  await press('Submit appeal');
  expect(send).toHaveBeenCalledWith('Review this decision please.', expect.anything());
  expect(screen.getByRole('alert')).toHaveTextContent('Appeal submitted.');
  expect(screen.queryByLabelText('Appeal statement')).toBeNull();
  expect(mockSetItemAsync).not.toHaveBeenCalled();
  await press('Back to sign in');
  expect(screen.getByLabelText('Password').props.value).toBe('');
  expect(screen.queryByText('This is the rider-visible decision.')).toBeNull();
});

test('Apple proof exposes the same appeal but a rejected request remains retryable', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockClientImpl.appleAvailability.mockResolvedValue({ enabled: true });
  const send = jest.fn<Promise<AppealResult>, Parameters<SuspendedSignIn['submit']>>()
    .mockResolvedValueOnce('rate_limited').mockResolvedValueOnce('expired');
  mockClientImpl.completeAppleSignIn.mockRejectedValueOnce(suspendedSignIn(send, {
    source: 'staff', automatedDetection: false, until: null,
  }));
  await renderSignedOut();
  await press('Sign in with Apple');
  expect(screen.getByText('No end date is set.')).toBeTruthy();
  expect(screen.getByText('Staff initiated this decision.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Appeal statement'), 'Review this decision please.');
  await press('Submit appeal');
  expect(screen.getByRole('alert')).toHaveTextContent(/Too many attempts\./);
  expect(screen.getByLabelText('Appeal statement').props.value).toBe('Review this decision please.');
  await press('Submit appeal');
  expect(screen.getByRole('alert')).toHaveTextContent(/This appeal link is no longer available\./);
  expect(screen.queryByLabelText('Appeal statement')).toBeNull();
  expect(mockSetItemAsync).not.toHaveBeenCalled();
});

test.each([
  [{ appealSubmittedAt: 1 }, 'You’ve already appealed this decision.'],
  [{ appealBy: 1 }, 'The deadline to appeal has passed.'],
])('does not collect a second or late appeal (%j)', async (overrides, message) => {
  const send = jest.fn();
  mockClientImpl.logIn.mockRejectedValueOnce(suspendedSignIn(send, overrides));
  await renderSignedOut();
  await fillLogin('fixture', 'fixture-password');
  await press('Sign in');
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByLabelText('Appeal statement')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

test('backgrounding closes a suspension notice and aborts a pending appeal', async () => {
  let changeState: ((value: 'background') => void) | undefined;
  const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    changeState = handler;
    return { remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>;
  });
  let finish!: (result: AppealResult) => void;
  const send = jest.fn<Promise<AppealResult>, Parameters<SuspendedSignIn['submit']>>()
    .mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  mockClientImpl.logIn.mockRejectedValueOnce(suspendedSignIn(send));
  await renderSignedOut();
  await fillLogin('fixture', 'fixture-password');
  await press('Sign in');
  expect(listener).toHaveBeenCalledWith('change', expect.any(Function));
  await fireEvent.changeText(screen.getByLabelText('Appeal statement'), 'Review this decision please.');
  await press('Submit appeal');
  const signal = send.mock.calls[0]?.[1];
  expect(signal?.aborted).toBe(false);
  expect(screen.getByText('Sending appeal…')).toBeTruthy();
  await act(async () => { changeState?.('background'); });
  expect(signal?.aborted).toBe(true);
  await act(async () => { finish('submitted'); });
  expect(screen.queryByText('Appeal submitted.')).toBeNull();
  expect(screen.getByLabelText('Password').props.value).toBe('');
  expect(mockSetItemAsync).not.toHaveBeenCalled();
});

test('passkey keeps password as a fallback and signs in through its own native proof', async () => {
  mockPasskeyAvailable.mockReturnValue(true);
  const credential = { id: 'test', type: 'public-key' };
  mockPasskeyAuthorize.mockResolvedValue(credential);
  await renderSignedOut();
  expect(screen.getByLabelText('Password')).toBeTruthy();
  await press('Sign in with a passkey');
  expect(mockPasskeyAuthorize).toHaveBeenCalledWith(expect.objectContaining({ rpId: 'riders.example.test' }), 'sign-in');
  expect(mockClientImpl.completePasskeySignIn).toHaveBeenCalledWith('x'.repeat(43), credential, expect.anything());
  expect(await screen.findByText('Signed in content')).toBeTruthy();
});

test('cancelling the system prompt never submits proof; rejected sign-in keeps password visible', async () => {
  mockPasskeyAvailable.mockReturnValue(true);
  mockPasskeyAuthorize.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'test' });
  mockClientImpl.completePasskeySignIn.mockRejectedValueOnce(new Error('fixture rejection'));
  await renderSignedOut();
  await press('Sign in with a passkey');
  expect(mockClientImpl.completePasskeySignIn).not.toHaveBeenCalled();
  await press('Sign in with a passkey');
  expect(await screen.findByText('Couldn’t sign in with a passkey. Try again or sign in with your password.')).toBeTruthy();
  expect(screen.getByLabelText('Password')).toBeTruthy();
});

test('does not expose passkey sign-in when the server is disabled', async () => {
  mockPasskeyAvailable.mockReturnValue(true);
  mockClientImpl.passkeyAvailability.mockResolvedValueOnce({ enabled: false });
  await renderSignedOut();
  expect(screen.queryByText('Sign in with a passkey')).toBeNull();
});

test('changing authentication mode while a passkey prompt is pending discards any late credential', async () => {
  mockPasskeyAvailable.mockReturnValue(true);
  let finish: (value: object) => void = () => undefined;
  mockPasskeyAuthorize.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await renderSignedOut();
  await press('Sign in with a passkey');
  expect(mockPasskeyAuthorize).toHaveBeenCalledTimes(1);
  await press('Create account');
  await act(async () => { finish({ id: 'late-fixture' }); });
  expect(mockClientImpl.completePasskeySignIn).not.toHaveBeenCalled();
});
