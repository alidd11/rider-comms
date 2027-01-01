import { riderPrivateCache } from '../security/privateCache';
import { riderPeerTrust } from '../security/peerTrustNative';
import { forgetRideHistory } from '../ride/rideHistory';
import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  Image,
  ImageBackground,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { ACCOUNT_PASSWORD_MAX_LENGTH, BRAND_COPY, isNewAccountPassword, NEW_ACCOUNT_PASSWORD_MESSAGE } from '@rider-comms/shared';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { API_BASE_URL } from '../config';
import { STARTUP_STORAGE_DEADLINE_MS, StartupDeadlineError, withNativeDeadline } from '../navigation/startupDeadline';
import { LEGAL_LINKS } from '../legalLinks';
import { AUTH_ACCENT, AUTH_BUTTON_INK, AUTH_MUTED, styles } from './AuthContext.styles';
import { AUTH_HERO_IMAGE, BRAND_MARK_IMAGE } from '../brandAssets';
import { ApiError, RiderCommsClient } from '../api/client';
import { SuspendedSignIn } from '../api/suspensionAppeal';
import { SuspensionAppealScreen } from './SuspensionAppealScreen';
import { clearTemporaryAccountExports, pruneExpiredAccountExports } from '../security/accountExportFiles';
import type { LoginSession } from '../api/client';
import { getNativeMapKitPlaces } from '../api/nativeMapKitPlaces';
import { pressedFeedback } from '../theme';
import { AppleAuthButton } from './AppleAuthButton';
import { createAppleAuthorizationFlow } from './appleAuthorizationFlow';
import { nativeRiderPasskeys } from './nativeRiderPasskeys';
import { nativeAppleAuthorization } from './nativeAppleAuthorization';
import { socialRetryDelayMs } from '../friends/socialRetry';
import { createSignInReturnCheck } from './returnToSignIn';


// Expo SecureStore allows only letters, digits, periods, hyphens and underscores.
// The previous @rider-comms/auth-v2 key was rejected and has nothing to migrate.
const KEY = 'rider-comms.auth-v2';
const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const AUTH_COPY = {
  login: {
    eyebrow: '',
    title: BRAND_COPY.signInHeading,
    description: '',
  },
  signup: {
    eyebrow: 'NEW RIDER',
    title: 'Create your account',
    description: '',
  },
  recover: {
    eyebrow: 'ACCOUNT RECOVERY',
    title: 'Get back in',
    description: 'Enter your email and we’ll send you a link to reset your password.',
  },
  reset: {
    eyebrow: 'SECURE RESET',
    title: 'Choose a new password',
    description: 'Use the link in your email to choose a new password. If your email includes a reset code, you can enter it here instead.',
  },
} as const;

type StoredSession = LoginSession;
interface AuthValue {
  riderId: string;
  emailVerified: boolean;
  client: RiderCommsClient;
  logOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const AuthContext = React.createContext<AuthValue | null>(null);

function parse(raw: string | null): StoredSession | null {
  try {
    const value = JSON.parse(raw ?? '') as Partial<StoredSession>;
    return typeof value.riderId === 'string' && typeof value.token === 'string' && typeof value.emailVerified === 'boolean'
      ? value as StoredSession
      : null;
  } catch {
    return null;
  }
}

// Keep writes and deletes in order so a refresh already in progress cannot
// restore a credential after sign-out. Storage failures remain best-effort.
let sessionStorageQueue = Promise.resolve();
function savedSession(operation: () => Promise<unknown>): Promise<void> {
  sessionStorageQueue = sessionStorageQueue.then(async () => {
    try {
      await operation();
    } catch (error) {
      console.warn('[rider-comms] Saved session storage failed', error);
    }
  });
  return sessionStorageQueue;
}

function authErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return error instanceof Error && error.name === 'AbortError'
      ? 'The request timed out. Check your connection and try again.'
      : 'Couldn’t reach Rider Comms. Check your connection and try again.';
  }
  const code = (error.body as { error?: string } | null)?.error;
  const messages: Record<string, string> = {
    username_taken: 'That username is already taken.',
    email_taken: 'That email is already registered.',
    invalid_username: 'Use 3–20 letters, numbers, or underscores.',
    invalid_email: 'Enter a valid email address.',
    weak_password: NEW_ACCOUNT_PASSWORD_MESSAGE,
    invalid_credentials: 'The username or password is incorrect.',
    account_suspended: 'This account has been suspended for breaking the community rules. Contact support if you think this is a mistake.',
    invalid_token: 'That reset code is invalid or has already been used.',
    expired_token: 'That reset code has expired. Request a new one.',
    rate_limited: 'Too many attempts. Wait a moment and try again.',
    terms_not_accepted: 'Confirm you’re 16 or older and agree to the Terms of Service and Community Guidelines to create an account.',
    objectionable_username: 'That username isn’t allowed. Choose another.',
    signups_paused: 'New accounts are paused for a short while. Try again later.',
  };
  if (code && messages[code]) return messages[code]!;
  return error.status >= 500
    ? 'Rider Comms isn’t responding right now. Try again in a moment.'
    : 'That didn’t work. Try again.';
}

export const SESSION_ENDED_NOTICE = 'You’ve been signed out, perhaps from another device or after a password change. Sign in to carry on.';

function AuthScreen({ onAuthenticated, restoreError, onRetryRestore, signedOutNotice = null }: {
  onAuthenticated: (session: StoredSession, remember: boolean) => Promise<void>;
  restoreError: string | null;
  onRetryRestore: () => void;
  /** Why the rider is back here, when the server ended their session. */
  signedOutNotice?: string | null;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  const ios = Platform.OS === 'ios';
  const [mode, setMode] = React.useState<'login' | 'signup' | 'recover' | 'reset'>('login');
  const [username, setUsername] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [resetToken, setResetToken] = React.useState('');
  const [notice, setNotice] = React.useState<string | null>(signedOutNotice);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [appeal, setAppeal] = React.useState<SuspendedSignIn | null>(null);
  const closeAppeal = React.useCallback(() => setAppeal(null), []);
  const openAppeal = React.useCallback((proof: SuspendedSignIn) => {
    Keyboard.dismiss();
    setPassword('');
    setPasswordVisible(false);
    setAppeal(proof);
  }, []);
  const [passwordVisible, setPasswordVisible] = React.useState(false);
  // XCTest does not reliably expose focused on React Native text fields.
  // Keep the normal selector as the prefix and expose actual native focus
  // to the sign-in smoke test without altering the spoken label or layout.
  const [editingAuthField, setEditingAuthField] = React.useState<'username' | 'password' | null>(null);
  const endEditingAuthField = (field: 'username' | 'password') =>
    setEditingAuthField((editing) => editing === field ? null : editing);

  const [rememberMe, setRememberMe] = React.useState(true);
  const [agreedToTerms, setAgreedToTerms] = React.useState(false);
  const [passkeysEnabled, setPasskeysEnabled] = React.useState(false);
  const passkeyAttempt = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    if (!nativeRiderPasskeys.available()) return;
    const check = new AbortController();
    void new RiderCommsClient(API_BASE_URL).passkeyAvailability(check.signal).then(
      ({ enabled }) => { if (!check.signal.aborted) setPasskeysEnabled(enabled === true); }, () => undefined,
    );
    return () => { check.abort(); passkeyAttempt.current?.abort(); passkeyAttempt.current = null; };
  }, []);
  const [appleEnabled, setAppleEnabled] = React.useState(false);
  const appleActive = React.useRef<ReturnType<typeof createAppleAuthorizationFlow<StoredSession>> | null>(null);
  React.useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let active = true;
    let pending = false;
    let resolved = false;
    let retryScheduled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const client = new RiderCommsClient(API_BASE_URL);
    const check = async () => {
      if (!active || pending || resolved) return;
      pending = true;
      try {
        const response = await client.appleAvailability();
        resolved = true;
        if (active) setAppleEnabled(response.enabled === true);
      } catch (failure) {
        // Do not repeatedly call disabled or older servers. A timeout or a
        // brief loss of connectivity should not hide Apple login for the session.
        if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500
          && failure.status !== 408 && failure.status !== 429) resolved = true;
        if (active && !resolved && !retryScheduled) {
          retryScheduled = true;
          retry = setTimeout(() => { void check(); }, 1_500);
        }
      } finally {
        pending = false;
      }
    };
    void check();
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => {
      active = false;
      if (retry !== undefined) clearTimeout(retry);
      foreground.remove();
      appleActive.current?.cancel();
      appleActive.current = null;
    };
  }, []);


  React.useEffect(() => {
    Keyboard.dismiss();
  }, []);
  const isSignup = mode === 'signup';
  const isRecovery = mode === 'recover' || mode === 'reset';
  const copy = AUTH_COPY[mode];
  // Preserve the photograph on a tall phone without pushing the form below
  // the fold on smaller screens or at larger text sizes.
  const compactAuth = fontScale > 1.25;
  const heroSpace = !ios ? 170 : compactAuth ? 30 : isSignup
    ? Math.round(Math.max(40, Math.min(76, height * 0.1)))
    : Math.round(Math.max(54, Math.min(138, height * 0.17)));

  async function submit(): Promise<void> {
    const normalizedUsername = username.trim();
    const normalizedEmail = email.trim();
    setError(null);
    setNotice(null);
    if (!isRecovery && !USERNAME_PATTERN.test(normalizedUsername)) {
      setError('Use 3–20 letters, numbers, or underscores for your username.');
      return;
    }
    if ((isSignup || mode === 'recover') && !EMAIL_PATTERN.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if ((isSignup || mode === 'reset') && !isNewAccountPassword(password)) {
      setError(NEW_ACCOUNT_PASSWORD_MESSAGE);
      return;
    }
    if (mode === 'login' && (!password || password.length > ACCOUNT_PASSWORD_MAX_LENGTH)) {
      setError('Enter your password.');
      return;
    }
    if (mode === 'reset' && !resetToken.trim()) {
      setError('Enter the reset code from your email.');
      return;
    }
    if (isSignup && !agreedToTerms) {
      setError('Confirm you’re 16 or older and agree to the Terms of Service and Community Guidelines to create an account.');
      return;
    }

    setBusy(true);
    try {
      const publicClient = new RiderCommsClient(API_BASE_URL);
      if (mode === 'recover') {
        await publicClient.requestPasswordReset(normalizedEmail);
        setMode('reset');
        setNotice('If that address belongs to an account, we’ve sent a password reset link. It expires in one hour.');
      } else if (mode === 'reset') {
        await publicClient.resetPassword(resetToken.trim(), password);
        setMode('login');
        setPassword('');
        setResetToken('');
        setNotice('Password updated. Sign in again on each device.');
      } else if (isSignup) {
        const result = await publicClient.signUp(normalizedUsername, normalizedEmail, password);
        try {
          await new RiderCommsClient(API_BASE_URL, fetch, result.token).updateProfile(result.riderId, {
            displayName: normalizedUsername,
            handle: `@${normalizedUsername}`,
          });
        } catch {
          // Account creation succeeded; profile editing remains available in
          // Settings if this optional first-write could not be completed.
        }
        await onAuthenticated(result, true);
        Alert.alert(
          'Account created',
          result.emailVerificationSent
            ? 'Open the verification link we sent to your email to confirm your address.'
            : 'Account created, but the verification email couldn’t be sent. Resend it from Settings → Account and login → Email. Nearby Voice needs a verified email.'
        );
      } else {
        await onAuthenticated(await publicClient.logIn(normalizedUsername, password), rememberMe);
      }
    } catch (submitError) {
      if (mode === 'login' && submitError instanceof SuspendedSignIn) openAppeal(submitError);
      else setError(authErrorMessage(submitError));
    } finally {
      setBusy(false);
    }
  }

  async function submitPasskey(): Promise<void> {
    if (busy || mode !== 'login' || !passkeysEnabled || passkeyAttempt.current) return;
    const active = new AbortController();
    const client = new RiderCommsClient(API_BASE_URL);
    passkeyAttempt.current = active;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { options } = await client.beginPasskeySignIn(active.signal);
      if (active.signal.aborted) return;
      const credential = await nativeRiderPasskeys.authorize(options, 'sign-in');
      if (!credential || active.signal.aborted) return;
      const session = await client.completePasskeySignIn(options.challenge, credential, active.signal);
      if (!active.signal.aborted) await onAuthenticated(session, rememberMe);
    } catch {
      if (!active.signal.aborted) setError('Couldn’t sign in with a passkey. Try again or sign in with your password.');
    } finally {
      if (passkeyAttempt.current === active) {
        passkeyAttempt.current = null;
        setBusy(false);
      }
    }
  }

  async function submitApple(): Promise<void> {
    if (!appleEnabled || isRecovery || busy || appleActive.current) return;
    const normalizedUsername = username.trim();
    setError(null);
    setNotice(null);
    if (isSignup && !USERNAME_PATTERN.test(normalizedUsername)) {
      setError('Choose a username with 3–20 letters, numbers, or underscores.');
      return;
    }
    if (isSignup && !agreedToTerms) {
      setError('Confirm you’re 16 or older and agree to the Terms of Service and Community Guidelines to create an account.');
      return;
    }
    const client = new RiderCommsClient(API_BASE_URL);
    const denied: { appeal?: SuspendedSignIn } = {};
    const flow = createAppleAuthorizationFlow<StoredSession>({
      available: nativeAppleAuthorization.available,
      authorize: nativeAppleAuthorization.authorize,
      issue: (purpose, signal) => client.issueAppleChallenge(purpose, signal),
      redeem: async (proof, signal) => {
        try {
          return await client.completeAppleSignIn(proof, isSignup
            ? { username: normalizedUsername, acceptTerms: true, ageConfirmed: true }
            : null, signal);
        } catch (error) {
          if (error instanceof SuspendedSignIn) denied.appeal = error;
          throw error;
        }
      },
    });
    appleActive.current = flow;
    setBusy(true);
    try {
      const result = await flow.run(isSignup ? 'signup' : 'login');
      if (appleActive.current !== flow) return;
      if (result.status === 'authenticated') await onAuthenticated(result.session, isSignup || rememberMe);
      else if (result.status === 'failed' && denied.appeal) openAppeal(denied.appeal);
      else if (result.status !== 'cancelled') setError('Couldn’t sign in with Apple. Try again or use your Rider Comms login.');
    } finally {
      if (appleActive.current === flow) {
        appleActive.current = null;
        setBusy(false);
      }
    }
  }

  function switchMode(nextMode: 'login' | 'signup' | 'recover' | 'reset'): void {
    if (passkeyAttempt.current) {
      passkeyAttempt.current.abort();
      passkeyAttempt.current = null;
      setBusy(false);
    }
    if (appleActive.current) {
      appleActive.current.cancel();
      appleActive.current = null;
      setBusy(false);
    }
    setMode(nextMode);
    setError(null);
    setNotice(null);
    setPassword('');
    setPasswordVisible(false);
  }

  if (appeal) return <SuspensionAppealScreen appeal={appeal} onBack={closeAppeal} />;

  return (
    <ImageBackground
      source={AUTH_HERO_IMAGE}
      style={styles.screen}
      imageStyle={styles.backgroundImage}
      accessible={false}
    >
      <StatusBar barStyle="light-content" />
      <View style={styles.backgroundShade} />
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          alwaysBounceHorizontal={false}
          overScrollMode="auto"
          testID="auth-scroll"
          // Keep true overflow scrollable for the keyboard and Dynamic Type.
          // When the form fits, don't move the page just because it was dragged.
          alwaysBounceVertical={false}
          bounces={ios ? false : undefined}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={[styles.authScroll, { paddingTop: insets.top + heroSpace, paddingBottom: insets.bottom + 20 }]}
        >
          <View style={styles.intro}>
            <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
            {copy.description ? <Text style={styles.subtitle}>{copy.description}</Text> : null}
          </View>

          {restoreError ? (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>{restoreError}</Text>
              <Pressable accessibilityRole="button" onPress={onRetryRestore}><Text style={styles.noticeAction}>Retry</Text></Pressable>
            </View>
          ) : null}

          {notice ? (
            <View style={styles.infoNotice} accessibilityLiveRegion="polite" testID="auth-notice">
              <MaterialCommunityIcons name="information-outline" size={16} color={AUTH_ACCENT} style={styles.infoNoticeIcon} />
              <Text style={styles.infoNoticeText}>{notice}</Text>
            </View>
          ) : null}

          {!isRecovery ? (
            <View style={styles.form}>
              <View style={styles.fieldWrap}>
                <MaterialCommunityIcons name="account-outline" size={18} color={AUTH_MUTED} style={styles.fieldIcon} />
                <TextInput
                  testID={ios && editingAuthField === 'username' ? 'auth-username-editing' : 'auth-username'}
                  onFocus={ios ? () => setEditingAuthField('username') : undefined}
                  onBlur={ios ? () => endEditingAuthField('username') : undefined}
                  accessibilityLabel="Username"
                  autoFocus={false}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  textContentType="username"
                  maxLength={20}
                  returnKeyType="next"
                  value={username}
                  onChangeText={setUsername}
                  placeholder="Username"
                  placeholderTextColor={AUTH_MUTED}
                  style={styles.input}
                />
              </View>

              {isSignup ? (
                <View style={styles.fieldWrap}>
                  <MaterialCommunityIcons name="email-outline" size={18} color={AUTH_MUTED} style={styles.fieldIcon} />
                  <TextInput
                    accessibilityLabel="Email address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    keyboardType="email-address"
                    maxLength={254}
                    returnKeyType="next"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="Email address"
                    placeholderTextColor={AUTH_MUTED}
                    style={styles.input}
                  />
                </View>
              ) : null}

              <View style={styles.fieldWrap}>
                <MaterialCommunityIcons name="lock-outline" size={18} color={AUTH_MUTED} style={styles.fieldIcon} />
                <TextInput
                  testID={ios && editingAuthField === 'password' ? 'auth-password-editing' : 'auth-password'}
                  onFocus={ios ? () => setEditingAuthField('password') : undefined}
                  onBlur={ios ? () => endEditingAuthField('password') : undefined}
                  accessibilityLabel="Password"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  textContentType={isSignup ? 'newPassword' : 'password'}
                  secureTextEntry={!passwordVisible}
                  maxLength={ACCOUNT_PASSWORD_MAX_LENGTH}
                  returnKeyType="go"
                  onSubmitEditing={() => { if (!busy) void submit(); }}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Password"
                  placeholderTextColor={AUTH_MUTED}
                  style={styles.input}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                  accessibilityState={{ selected: passwordVisible }}
                  onPress={() => setPasswordVisible((visible) => !visible)}
                  style={({ pressed }) => [styles.passwordToggle, pressed && pressedFeedback]}
                >
                  <MaterialCommunityIcons name={passwordVisible ? 'eye-off-outline' : 'eye-outline'} size={18} color={AUTH_MUTED} />
                </Pressable>
              </View>

              {!isSignup ? (
                <View style={styles.loginMeta}>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: rememberMe }}
                    onPress={() => setRememberMe((value) => !value)}
                    style={({ pressed }) => [styles.rememberRow, pressed && pressedFeedback]}
                  >
                    <View style={[styles.checkbox, rememberMe && styles.checkboxChecked]}>
                      {rememberMe ? <View style={styles.checkboxInner} /> : null}
                    </View>
                    <Text style={styles.rememberText}>Remember me</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => switchMode('recover')} style={({ pressed }) => [styles.forgotButton, pressed && pressedFeedback]}>
                    <Text style={styles.authLinkText}>{BRAND_COPY.forgotPassword}</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <Text style={styles.requirements}>Username: 3–20 letters, numbers or underscores. {NEW_ACCOUNT_PASSWORD_MESSAGE}</Text>
                  <View style={styles.termsRow}>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: agreedToTerms }}
                      accessibilityLabel="I’m 16 or older and agree to the Terms of Service and Community Guidelines"
                      onPress={() => setAgreedToTerms((value) => !value)}
                      style={({ pressed }) => [styles.termsCheckbox, pressed && pressedFeedback]}
                    >
                      <View style={[styles.checkbox, agreedToTerms && styles.checkboxChecked]}>
                        {agreedToTerms ? <View style={styles.checkboxInner} /> : null}
                      </View>
                    </Pressable>
                    <Text style={styles.termsText}>
                      I’m 16 or older and agree to the{' '}
                      <Text accessibilityRole="link" style={styles.termsLink} onPress={() => void Linking.openURL(LEGAL_LINKS.terms)}>Terms of Service</Text>
                      {' '}and{' '}
                      <Text accessibilityRole="link" style={styles.termsLink} onPress={() => void Linking.openURL(LEGAL_LINKS.guidelines)}>Community Guidelines</Text>
                      . Abusive or objectionable content and behaviour aren’t tolerated. See how we use your data in the{' '}
                      <Text accessibilityRole="link" style={styles.termsLink} onPress={() => void Linking.openURL(LEGAL_LINKS.privacy)}>Privacy Policy</Text>.
                    </Text>
                  </View>
                </>
              )}

              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

              <Pressable
                testID="auth-submit"
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void submit()}
                style={({ pressed }) => [styles.primaryButton, pressed && !busy && styles.primaryButtonPressed, busy && styles.buttonDisabled]}
              >
                {busy ? <ActivityIndicator color={AUTH_BUTTON_INK} /> : <Text style={styles.primaryButtonText}>{isSignup ? BRAND_COPY.createAccount : BRAND_COPY.signIn}</Text>}
              </Pressable>

              {passkeysEnabled && mode === 'login' && <Pressable accessibilityRole="button" disabled={busy}
                accessibilityState={{ disabled: busy }} onPress={() => void submitPasskey()}
                style={({ pressed }) => [styles.createAccountButton, pressed && pressedFeedback]}>
                <Text style={styles.authLinkText}>Sign in with a passkey</Text>
              </Pressable>}
              <AppleAuthButton purpose={isSignup ? 'signup' : 'login'} enabled={appleEnabled} busy={busy} onPress={() => void submitApple()} />

              {isSignup ? (
                <Pressable accessibilityRole="button" onPress={() => switchMode('login')} style={({ pressed }) => [styles.createAccountButton, pressed && pressedFeedback]}>
                  <Text style={styles.authLinkText}>{BRAND_COPY.backToSignIn}</Text>
                </Pressable>
              ) : (
                <>
                  <Pressable accessibilityRole="button" onPress={() => switchMode('signup')} style={({ pressed }) => [styles.createAccountButton, pressed && pressedFeedback]}>
                    <Text style={styles.authLinkText}>{BRAND_COPY.createAccount}</Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : mode === 'recover' ? (
            <View style={styles.form}>
              <View style={styles.fieldWrap}>
                <MaterialCommunityIcons name="email-outline" size={18} color={AUTH_MUTED} style={styles.fieldIcon} />
                <TextInput
                  accessibilityLabel="Email address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="emailAddress"
                  keyboardType="email-address"
                  maxLength={254}
                  value={email}
                  onChangeText={setEmail}
                  placeholder="Account email"
                  placeholderTextColor={AUTH_MUTED}
                  style={styles.input}
                />
              </View>
              <Text style={styles.requirements}>For privacy, the response is the same whether or not an account exists.</Text>
              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={({ pressed }) => [styles.primaryButton, pressed && pressedFeedback]}>
                {busy ? <ActivityIndicator color={AUTH_BUTTON_INK} /> : <Text style={styles.primaryButtonText}>Send reset link</Text>}
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => switchMode('login')} style={({ pressed }) => [styles.createAccountButton, pressed && pressedFeedback]}><Text style={styles.authLinkText}>{BRAND_COPY.backToSignIn}</Text></Pressable>
            </View>
          ) : (
            <View style={styles.form}>
              <View style={styles.fieldWrap}>
                <MaterialCommunityIcons name="lock-outline" size={18} color={AUTH_MUTED} style={styles.fieldIcon} />
                <TextInput
                  accessibilityLabel="Password reset code"
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={resetToken}
                  onChangeText={setResetToken}
                  placeholder="Reset code"
                  placeholderTextColor={AUTH_MUTED}
                  style={styles.input}
                />
              </View>
              <View style={styles.fieldWrap}>
                <MaterialCommunityIcons name="lock-outline" size={18} color={AUTH_MUTED} style={styles.fieldIcon} />
                <TextInput
                  accessibilityLabel="New password"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  secureTextEntry={!passwordVisible}
                  maxLength={ACCOUNT_PASSWORD_MAX_LENGTH}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="New password"
                  placeholderTextColor={AUTH_MUTED}
                  style={styles.input}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                  onPress={() => setPasswordVisible((visible) => !visible)}
                  style={({ pressed }) => [styles.passwordToggle, pressed && pressedFeedback]}
                >
                  <MaterialCommunityIcons name={passwordVisible ? 'eye-off-outline' : 'eye-outline'} size={18} color={AUTH_MUTED} />
                </Pressable>
              </View>
              <Text style={styles.requirements}>{NEW_ACCOUNT_PASSWORD_MESSAGE}</Text>
              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={({ pressed }) => [styles.primaryButton, pressed && pressedFeedback]}>
                {busy ? <ActivityIndicator color={AUTH_BUTTON_INK} /> : <Text style={styles.primaryButtonText}>Reset password</Text>}
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => switchMode('login')} style={({ pressed }) => [styles.createAccountButton, pressed && pressedFeedback]}><Text style={styles.authLinkText}>{BRAND_COPY.backToSignIn}</Text></Pressable>
            </View>
          )}

        </ScrollView>
      </KeyboardAvoidingView>
    </ImageBackground>
  );
}

/** The branded start-up screen, also laid over the map until it is ready (LaunchCover). */
export function AuthSplash({ testID }: { testID?: string }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <ImageBackground source={AUTH_HERO_IMAGE} style={styles.splash} imageStyle={styles.backgroundImage} testID={testID}>
      <StatusBar barStyle="light-content" />
      <View style={styles.splashShade} />
      <View style={[styles.splashCenter, { paddingTop: insets.top + 70 }]}>
        <Image source={BRAND_MARK_IMAGE} style={styles.splashMark} accessibilityIgnoresInvertColors />
        <Text style={styles.splashName}>RIDER COMMS</Text>
      </View>
      <View style={[styles.splashProgress, { bottom: insets.bottom + 20 }]}><View style={styles.splashProgressFill} /></View>
    </ImageBackground>
  );
}

/** Shown once to accounts created before the current Terms, or after they
 * change: posting, chat and voice stay locked until the rider agrees. */
function TermsAgreementScreen({ client, knownVersion, onAccepted, onLogOut }: {
  client: RiderCommsClient;
  knownVersion: string | null;
  onAccepted: (isCurrent: () => boolean) => Promise<void>;
  onLogOut: () => void;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const visitRef = React.useRef({ retired: false, agreeing: false });
  React.useLayoutEffect(() => {
    const visit = { retired: false, agreeing: false };
    visitRef.current = visit;
    return () => { visit.retired = true; };
  }, []);
  const agree = async () => {
    const visit = visitRef.current;
    if (visit.retired || visit.agreeing) return;
    visit.agreeing = true;
    setBusy(true);
    setError(null);
    try {
      const version = knownVersion ?? (await client.getMe()).termsVersion;
      if (visit.retired) return;
      if (!version) throw new Error('missing terms version');
      await client.acceptTerms(version);
      if (!visit.retired) await onAccepted(() => !visit.retired);
    } catch {
      if (!visit.retired) setError('Couldn’t save your agreement. Check your connection and try again.');
    } finally {
      if (!visit.retired) {
        visit.agreeing = false;
        setBusy(false);
      }
    }
  };
  const signOut = () => {
    if (visitRef.current.retired) return;
    // Retire this agreement before starting the network logout; an already
    // submitted agreement may succeed later, but cannot reopen the session.
    visitRef.current.retired = true;
    setSigningOut(true);
    onLogOut();
  };
  return (
    <View style={[styles.termsGate, { paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24 }]}>
      <StatusBar barStyle="light-content" />
      <Text style={styles.title}>Updated terms</Text>
      <Text style={styles.subtitle}>
        To keep riding with others on Rider Comms, read and agree to our Terms of Service and Community Guidelines.
        Abusive or objectionable content and behaviour aren’t tolerated, and anyone can report or block another rider.
      </Text>
      <View style={styles.termsGateLinks}>
        <Text accessibilityRole="link" style={styles.termsLink} onPress={() => void Linking.openURL(LEGAL_LINKS.terms)}>Terms of Service</Text>
        <Text accessibilityRole="link" style={styles.termsLink} onPress={() => void Linking.openURL(LEGAL_LINKS.guidelines)}>Community Guidelines</Text>
        <Text accessibilityRole="link" style={styles.termsLink} onPress={() => void Linking.openURL(LEGAL_LINKS.privacy)}>Privacy Policy</Text>
      </View>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Pressable accessibilityRole="button" disabled={busy || signingOut} onPress={() => void agree()} style={[styles.primaryButton, (busy || signingOut) && styles.buttonDisabled]}>
        {busy ? <ActivityIndicator color={AUTH_BUTTON_INK} /> : <Text style={styles.primaryButtonText}>I agree</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" disabled={signingOut} onPress={signOut} style={({ pressed }) => [styles.createAccountButton, pressed && pressedFeedback]}>
        <Text style={styles.authLinkText}>{signingOut ? 'Signing out…' : 'Sign out'}</Text>
      </Pressable>
    </View>
  );
}

/** A deleted account leaves nothing of its rider on this phone: Home and
 * Work, recent rides, reports waiting for signal (every key that ends in
 * the rider's ID). */
export async function forgetRiderOnDevice(riderId: string): Promise<void> {
  // Invalidate all already queued operations before the first awaited cleanup.
  const forgettingPeerTrust = riderPeerTrust.forgetDeletedAccount(riderId).catch(() => {});
  const forgetting = riderPrivateCache.forget(riderId, [
    `riderComms.rideHistory.${riderId}`, `@rider-comms/saved-places/${riderId}`,
    `@rider-comms/search-recents/${riderId}`, `@rider-comms/search-queries/${riderId}`,
    `riderComms.queuedHazardReports.${riderId}`,
    `@rider-comms/settings/profile/${riderId}`,
  ]).catch(() => {});
  try { await forgetRideHistory(riderId); } catch { /* still clear the other account keys */ }
  await Promise.all([forgetting, forgettingPeerTrust]);
  try {
    const keys = await AsyncStorage.getAllKeys();
    const mine = keys.filter((key) => [`.${riderId}`, `:${riderId}`, `/${riderId}`].some((end) => key.endsWith(end)));
    if (mine.length) await AsyncStorage.multiRemove(mine);
  } catch {
    // The account is already gone; leftovers are only ever read for it.
  }
}

/** True when a saved session couldn't be checked only because the phone
 * has no signal or the server is down, so it still stands. A definite
 * answer from the server (401, another 4xx) is not this. */
export function sessionCheckUnreachable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status >= 500 || error.status === 408 || error.status === 429;
}

export function AuthProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [session, setSession] = React.useState<StoredSession | null>(null);
  const sessionToken = session?.token;
  const cacheAccount = session?.riderId;
  const activeSessionToken = React.useRef<string | undefined>(undefined);
  const activeMessageAccount = React.useRef<string | undefined>(undefined);
  const activeCacheLease = React.useRef<ReturnType<typeof riderPrivateCache.activate> | null>(null);
  React.useLayoutEffect(() => {
    activeSessionToken.current = sessionToken;
    activeMessageAccount.current = cacheAccount;
    let lease: ReturnType<typeof riderPrivateCache.activate> | null = null;
    try { lease = cacheAccount ? riderPrivateCache.activate(cacheAccount) : null; } catch { /* A denied cache never prevents authentication. */ }
    activeCacheLease.current = lease;
    return () => { activeSessionToken.current = undefined; activeMessageAccount.current = undefined; riderPrivateCache.deactivate(lease); activeCacheLease.current = null; };
  }, [sessionToken, cacheAccount]);
  const [loading, setLoading] = React.useState(true);
  const [restoreError, setRestoreError] = React.useState<string | null>(null);
  const [signedOutNotice, setSignedOutNotice] = React.useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = React.useState(0);
  const [termsVersion, setTermsVersion] = React.useState<string | null>(null);
  // Restored sessions were already saved; fresh sign-ins supply their own choice.
  const rememberSession = React.useRef(true);
  // Opened from the saved session without reaching the server (no signal at
  // launch). Checked again in the background until the server answers.
  const [unverified, setUnverified] = React.useState(false);

  React.useEffect(() => {
    // A file preview resolves on handoff, before the OS viewer closes. Old
    // private export copies are pruned on app launch, not immediately on handoff.
    try { pruneExpiredAccountExports(); } catch { /* Cache cleanup must not block sign-in. */ }
    let cancelled = false;
    void (async () => {
      const splashStartedAt = Date.now();
      setLoading(true);
      setRestoreError(null);
      setUnverified(false);
      let cached: StoredSession | null = null;
      let identityMismatch = false;
      try {
        let stored: string | null;
        try {
          stored = await withNativeDeadline(SecureStore.getItemAsync(KEY), STARTUP_STORAGE_DEADLINE_MS);
        } catch (error) {
          if (error instanceof StartupDeadlineError) {
            // A slow bridge is not an unreadable or expired credential.
            if (!cancelled) setRestoreError('We couldn’t load your saved session. Retry or sign in again.');
            return;
          }
          // Unreadable, not unreachable: on Android, clearing app data can
          // leave a value the keystore can no longer decrypt. There is no
          // session to restore, so start signed out without an error.
          // Unreadable credentials mean the previous account cannot be
          // recovered. Do not leave its exported JSON for the next rider.
          try { clearTemporaryAccountExports(); } catch { /* Non-blocking. */ }
          await savedSession(() => SecureStore.deleteItemAsync(KEY));
          return;
        }
        cached = parse(stored);
        if (!cached) {
          // A missing or malformed signed-in session is also an account exit.
          // Only managed private export files qualify for removal.
          try { clearTemporaryAccountExports(); } catch { /* Non-blocking. */ }
          return;
        }
        const client = new RiderCommsClient(API_BASE_URL, fetch, cached.token);
        const me = await client.getMe();
        if (me.riderId !== cached.riderId) {
          identityMismatch = true;
          throw new Error('Stored account identity didn’t match the server.');
        }
        const refreshed = { ...cached, emailVerified: me.emailVerified, termsAccepted: me.termsAccepted ?? true };
        if (cancelled) return;
        if (me.termsVersion) setTermsVersion(me.termsVersion);
        if (refreshed.emailVerified !== cached.emailVerified || refreshed.termsAccepted !== cached.termsAccepted) {
          // Only refresh changed flags. The server already validated this
          // session; native storage should not delay the map again.
          void savedSession(() => SecureStore.setItemAsync(KEY, JSON.stringify(refreshed)));
        }
        setSession(refreshed);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          // A definite server-side revocation expires this device's account,
          // even if the rider never tapped Log out on the previous launch.
          try { clearTemporaryAccountExports(); } catch { /* Non-blocking. */ }
          await savedSession(() => SecureStore.deleteItemAsync(KEY));
        } else if (cached && !identityMismatch && sessionCheckUnreachable(error)) {
          // No signal at launch (a lay-by, a car park) mustn't lock a signed-in
          // rider out of the map and navigation. Open with the saved session;
          // the server still checks its token on every request, and a revoked
          // one signs out through the client's 401 handler.
          if (!cancelled) {
            setSession(cached);
            setUnverified(true);
          }
        } else if (!cancelled) {
          setRestoreError('We couldn’t check your saved session. Retry or sign in again.');
        }
      } finally {
        const remainingSplashMs = Math.max(0, 900 - (Date.now() - splashStartedAt));
        if (remainingSplashMs > 0) await new Promise((resolve) => setTimeout(resolve, remainingSplashMs));
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [restoreAttempt]);

  const onAuthenticated = React.useCallback(async (nextSession: StoredSession, remember: boolean, canCommit?: () => boolean) => {
    if (canCommit && !canCommit()) return;
    rememberSession.current = remember;
    await savedSession(() => canCommit && !canCommit() ? Promise.resolve() :
      (remember ? SecureStore.setItemAsync(KEY, JSON.stringify(nextSession)) : SecureStore.deleteItemAsync(KEY)));
    // The Terms screen may have been retired while SecureStore was writing.
    // The existing storage queue still orders that write before logout deletion.
    if (canCommit && !canCommit()) return;
    setSession(nextSession);
    setRestoreError(null);
    setSignedOutNotice(null);
  }, []);

  const clearLocalSession = React.useCallback(async (expectedToken: string) => {
    // A pending request from before logout must not clear a replacement session.
    if (activeSessionToken.current !== expectedToken) return;
    activeSessionToken.current = undefined;
    activeMessageAccount.current = undefined;
    riderPrivateCache.deactivate(activeCacheLease.current);
    // Export JSON is private to the rider. Clear locally retained copies
    // whenever this session exits, even when server logout is offline.
    // A locked OS viewer must never prevent local sign-out.
    try { clearTemporaryAccountExports(); } catch { /* Best-effort cleanup. */ }
    await savedSession(() => SecureStore.deleteItemAsync(KEY));
    setSession(null);
    setUnverified(false);
  }, []);

  const value = React.useMemo<AuthValue | null>(() => {
    if (!session) return null;
    let expired = false;
    // The server no longer accepts this session: it was revoked on another
    // device, by a password reset or by deleting the account. Return to sign
    // in instead of retrying requests that can't succeed.
    const client = new RiderCommsClient(API_BASE_URL, fetch, session.token, () => {
      if (expired || activeSessionToken.current !== session.token) return;
      expired = true;
      setSignedOutNotice(SESSION_ENDED_NOTICE);
      void clearLocalSession(session.token);
    }, Platform.OS === 'ios' ? getNativeMapKitPlaces() : undefined, {
      riderId: session.riderId, mode: 'legacy', isCurrent: () => activeSessionToken.current === session.token && activeMessageAccount.current === session.riderId,
    });
    return {
      riderId: session.riderId,
      emailVerified: session.emailVerified,
      client,
      logOut: async () => {
        try { await client.logOut(); } finally { await clearLocalSession(session.token); }
      },
      deleteAccount: async () => {
        await client.deleteAccount();
        await forgetRiderOnDevice(session.riderId);
        await clearLocalSession(session.token);
      },
    };
  }, [session, clearLocalSession]);

  // Cold launches validate saved credentials above. A password reset can also
  // return to an app that is still running; explicitly check that same session.
  React.useEffect(() => {
    if (!value) return;
    const checkReturnLink = createSignInReturnCheck(() => value.client.getMe());
    const subscription = Linking.addEventListener('url', ({ url }) => void checkReturnLink(url));
    return () => subscription.remove();
  }, [value]);

  // After an offline launch, keep asking the server about the saved session,
  // backing off like the friends feed, until it answers. A 401 signs out via
  // the client's handler; anything else definite stops asking.
  React.useEffect(() => {
    if (!value || !session || !unverified) return;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const me = await value.client.getMe();
        if (stopped || activeSessionToken.current !== session.token) return;
        stopped = true;
        if (me.riderId !== session.riderId) {
          setRestoreError('We couldn’t check your saved session. Retry or sign in again.');
          await clearLocalSession(session.token);
          return;
        }
        setUnverified(false);
        if (me.termsVersion) setTermsVersion(me.termsVersion);
        const termsAccepted = me.termsAccepted ?? true;
        if (me.emailVerified !== session.emailVerified || termsAccepted !== session.termsAccepted) {
          const refreshed = { ...session, emailVerified: me.emailVerified, termsAccepted };
          setSession(refreshed);
          await savedSession(() => SecureStore.setItemAsync(KEY, JSON.stringify(refreshed)));
        }
      } catch (error) {
        if (stopped) return;
        if (!sessionCheckUnreachable(error)) { setUnverified(false); return; }
        timer = setTimeout(() => void check(), socialRetryDelayMs(failures));
        failures += 1;
      }
    };
    timer = setTimeout(() => void check(), socialRetryDelayMs(0));
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [value, session, unverified, clearLocalSession]);

  if (loading) return <AuthSplash testID="startup-auth-splash" />;
  if (value && session?.termsAccepted === false) {
    return (
      <TermsAgreementScreen
        client={value.client}
        knownVersion={termsVersion}
        onAccepted={(isCurrent) => onAuthenticated({ ...session, termsAccepted: true }, rememberSession.current,
          () => isCurrent() && activeSessionToken.current === session.token)}
        onLogOut={() => { void value.logOut().catch(() => undefined); }}
      />
    );
  }
  if (!value) return <AuthScreen onAuthenticated={onAuthenticated} restoreError={restoreError} signedOutNotice={signedOutNotice} onRetryRestore={() => setRestoreAttempt((attempt) => attempt + 1)} />;
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = React.useContext(AuthContext);
  if (!value) throw new Error('useAuth() must be called within AuthProvider');
  return value;
}
