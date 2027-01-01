import React from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RiderAccountClient, AccountApiError, AccountConnectionError, accountErrorMessage, RESET_SENT_TEXT, SOCIAL_TERMS_URL, SOCIAL_GUIDELINES_URL, SOCIAL_PRIVACY_URL, SOCIAL_SUPPORT_URL } from './authClient';
import type { AccountIdentity } from './authClient';
import { accountTokenStorage } from './authStorage';
import { forgetDeletedAccountData } from './textDraftStorage';
import { activateLocalAccount } from './socialLocalCache';
import { ukPlanningPolicy } from './policy';
import { SocialPilotGate } from './SocialPilotGate';
import { C, R } from './styles';
import { BrandMark } from './BrandMark';
import { BRAND, BRAND_COPY } from '../../../shared/src/brand.ts';
import { isNewAccountPassword, NEW_ACCOUNT_PASSWORD_MESSAGE } from '../../../shared/src/accountPassword.ts';
import authHero from '../assets/brand/auth-hero.jpg';

type Mode = 'login' | 'signup' | 'recover';
type SocialAccountContextValue = {
  identity: AccountIdentity;
  client: RiderAccountClient;
  logout(): Promise<void>;
  deleteAccount(): Promise<void>;
  resendVerification(): Promise<void>;
};
const Context = React.createContext<SocialAccountContextValue | null>(null);
export function useSocialAccount(): SocialAccountContextValue {
  const context = React.useContext(Context);
  if (!context) throw new Error('Social account required');
  return context;
}
const accent = C.accent;
const ink = C.ink;
const muted = C.muted;
const bg = C.bg;
const border = C.border;
const SESSION_CHECK_FAILED = 'Couldn’t check your account. Check your connection and try again.';
const AGE_ACK_KEY = 'rider_social_age_ack_v1';

function clearWebAgeAcknowledgement(): void {
  if (Platform.OS !== 'web') return;
  try { window.sessionStorage.removeItem(AGE_ACK_KEY); }
  catch { /* Session storage may be unavailable. */ }
}
function restoreWebAgeAcknowledgement(identity: AccountIdentity | null): boolean {
  if (Platform.OS !== 'web') return false;
  try {
    if (identity && window.sessionStorage.getItem(AGE_ACK_KEY) === identity.riderId) return true;
  } catch { /* Protected browser mode requires re-acknowledgement. */ }
  // A confirmed signed-out or different-account restore cannot retain the
  // previous session's acknowledgement. An outage never calls this helper.
  clearWebAgeAcknowledgement();
  return false;
}


function deviceName() {
  return Platform.OS === 'ios' ? 'Rider Social on iPhone'
    : Platform.OS === 'android' ? 'Rider Social on Android' : 'Rider Social on web';
}
function Action({ label, onPress, disabled = false, busy = false, busyLabel }: {
  label: string; onPress: () => void; disabled?: boolean; busy?: boolean; busyLabel?: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress} style={({ pressed }) => ({
      borderRadius: R.control, paddingVertical: 13, backgroundColor: disabled ? C.accentDark : accent,
      alignItems: 'center', justifyContent: 'center', minHeight: 52, flexDirection: 'row', gap: 9,
      opacity: disabled || busy ? 0.75 : pressed ? 0.85 : 1,
    })}>
    {busy ? <ActivityIndicator color={C.accentText} size="small"/> : null}
    <Text style={{ color: C.accentText, fontSize: 15, fontWeight: '800' }}>{busy ? busyLabel ?? 'Please wait…' : label}</Text>
  </Pressable>;
}
type AuthField = 'username' | 'email' | 'password' | 'terms';
type FieldErrors = Partial<Record<AuthField, string>>;
function fieldFor(error: unknown): AuthField | null {
  if (!(error instanceof AccountApiError)) return null;
  if (['invalid_username', 'username_taken'].includes(error.code)) return 'username';
  if (['invalid_email', 'email_taken'].includes(error.code)) return 'email';
  if (['weak_password', 'invalid_credentials'].includes(error.code)) return 'password';
  if (error.code === 'terms_not_accepted') return 'terms';
  return null;
}
function InlineMessage({ message, type = 'error', label }: {
  message: string; type?: 'error' | 'success'; label?: string;
}) {
  const danger = type === 'error';
  return <View testID={danger ? 'auth-error' : 'auth-notice'}
    accessibilityRole="alert"
    style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8,
      borderLeftWidth: 2, borderLeftColor: danger ? C.danger : accent,
      paddingVertical: 5, paddingLeft: 10, paddingRight: 3 }}>
    <Ionicons name={danger ? 'alert-circle-outline' : 'checkmark-circle-outline'}
      size={17} color={danger ? C.danger : accent}/>
    <View style={{ flex: 1, gap: 2 }}>
      {label ? <Text style={{ color: ink, fontSize: 12, fontWeight: '800' }}>{label}</Text> : null}
      <Text style={{ color: danger ? C.danger : C.ink, fontSize: 12, lineHeight: 18 }}>
        {message}
      </Text>
    </View>
  </View>;
}
function Field({ label, value, onChangeText, secureTextEntry = false, keyboardType,
  autoComplete, error, onSubmitEditing, inputRef, disabled, hint, finalField = false }: {
  label: string; value: string; onChangeText: (text: string) => void;
  secureTextEntry?: boolean; keyboardType?: 'email-address' | 'default';
  autoComplete?: 'email' | 'username' | 'password' | 'new-password';
  error?: string; onSubmitEditing?: () => void;
  inputRef?: React.Ref<React.ComponentRef<typeof TextInput>>; disabled?: boolean; hint?: string; finalField?: boolean;
}) {
  const [reveal, setReveal] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  return <View style={{ gap: 6 }} testID={'auth-field-' + label.toLowerCase()}>
    <Text style={{ color: ink, fontSize: 13, fontWeight: '700' }}>{label}</Text>
    <View style={{
      flexDirection: 'row', alignItems: 'center',
      // No filled/outlined input rectangles. A single accessible underline
      // gives focus feedback without the blue boxed-field appearance.
      borderBottomWidth: focused ? 2 : 1,
      borderBottomColor: error ? C.danger : focused ? accent : border,
      backgroundColor: 'transparent', minHeight: 50,
    }}>
      <TextInput ref={inputRef} accessibilityLabel={label} value={value} onChangeText={onChangeText}
        editable={!disabled} accessibilityState={{ disabled: Boolean(disabled) }}
        autoCapitalize="none" autoCorrect={false} autoComplete={autoComplete}
        keyboardType={keyboardType ?? 'default'} secureTextEntry={secureTextEntry && !reveal}
        returnKeyType={finalField || secureTextEntry ? 'go' : 'next'}
        submitBehavior={finalField || secureTextEntry ? 'blurAndSubmit' : 'submit'}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onSubmitEditing={onSubmitEditing}
        placeholder={label} placeholderTextColor="#758392"
        style={{ flex: 1, paddingHorizontal: 0, paddingVertical: 11,
          backgroundColor: 'transparent', color: ink, minHeight: 49, fontSize: 16 }}/>
      {secureTextEntry ? <Pressable accessibilityRole="button"
        accessibilityLabel={reveal ? 'Hide password' : 'Show password'}
        disabled={disabled} accessibilityState={{ disabled: Boolean(disabled) }} onPress={() => setReveal(v => !v)}
        style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={reveal ? 'eye-off-outline' : 'eye-outline'} size={20} color={muted}/>
      </Pressable> : null}
    </View>
    {!error && hint ? <Text style={{ color: muted, fontSize: 12, lineHeight: 18 }}>{hint}</Text> : null}
    {error ? <Text accessibilityRole="alert" testID={'auth-field-error-' + label.toLowerCase()}
      style={{ color: C.danger, fontSize: 12, lineHeight: 18, paddingHorizontal: 2 }}>
      {error}
    </Text> : null}
  </View>;
}
/** Shared identity, independent device session. No Social password database. */
export function SocialAuthGate({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const usernameRef = React.useRef<React.ComponentRef<typeof TextInput>>(null);
  const emailRef = React.useRef<React.ComponentRef<typeof TextInput>>(null);
  const passwordRef = React.useRef<React.ComponentRef<typeof TextInput>>(null);
  const pending = React.useRef(false);
  const client = React.useMemo(() => new RiderAccountClient(accountTokenStorage), []);
  const [identity, setIdentityState] = React.useState<AccountIdentity | null>(null);
  const mounted = React.useRef(false);
  const authEpoch = React.useRef(0);
  const setIdentity = React.useCallback((next: AccountIdentity | null) => {
    if (!mounted.current) return;
    activateLocalAccount(next?.riderId ?? null);
    setIdentityState(next);
  }, []);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; authEpoch.current++; activateLocalAccount(null); };
  }, []);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [mode, setMode] = React.useState<Mode>('login');
  const [username, setUsername] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [termsChecked, setTermsChecked] = React.useState(false);
  const [ageChecked, setAgeChecked] = React.useState(false);
  const [ageAcknowledged, setAgeAcknowledged] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [error, setError] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [policyFallback, setPolicyFallback] = React.useState<{ label: string; url: string } | null>(null);
  const openPolicy = async (label: string, url: string) => {
    try { await Linking.openURL(url); }
    catch { setPolicyFallback({ label, url }); }
  };
  const changeMode = (next: Mode) => {
    if (pending.current) return;
    setMode(next); setError(''); setNotice(''); setFieldErrors({}); setPassword(''); setTermsChecked(false);
  };
  React.useEffect(() => {
    let alive = true;
    const restoreEpoch = authEpoch.current;
    client.setSessionExpiredHandler(() => {
      if (alive) {
        authEpoch.current++;
        setIdentity(null);
        setAgeAcknowledged(false);
        setAgeChecked(false);
        clearWebAgeAcknowledgement();
      }
    });
    void client.restore().then(result => {
      if (!alive || authEpoch.current !== restoreEpoch) return;
      setIdentity(result);
      setAgeAcknowledged(restoreWebAgeAcknowledgement(result));
    }).catch(() => { if (alive && authEpoch.current === restoreEpoch) setError(SESSION_CHECK_FAILED); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; client.setSessionExpiredHandler(null); activateLocalAccount(null); };
  }, [client, setIdentity]);

  const leaveAccount = () => {
    authEpoch.current++;
    activateLocalAccount(null);
    setIdentity(null);
    setAgeAcknowledged(false);
    setAgeChecked(false);
    setPassword('');
    setMode('login');
    setNotice('');
    clearWebAgeAcknowledgement();
  };
  const signOut = async () => {
    if (pending.current || !mounted.current || (identity && !sessionClient?.bindAccountSession()())) return;
    pending.current = true;
    setBusy(true);
    setError('');
    // Hide account UI and revoke local cache authority before awaiting
    // network/session storage. Keep new login locked until cleanup settles.
    leaveAccount();
    try { await client.logout(); }
    catch {
      if (mounted.current) setError(
        'Signed out on this device. Server revocation or device credential cleanup could not be confirmed. Revoke the session from Rider Comms when connected.');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const deleteAccount = async () => {
    if (pending.current || !identity || !mounted.current || !sessionClient?.bindAccountSession()())
      throw new AccountApiError(401, 'not_signed_in');
    const riderId = identity.riderId;
    pending.current = true;
    setBusy(true);
    try {
      // A failed DELETE leaves local drafts untouched. A confirmed DELETE
      // cleans only the account captured above, even if credential removal
      // failed; never call logout against whatever session happens to be next.
      const result = await client.deleteAccount();
      if (mounted.current && !client.identity) leaveAccount();
      const cleared = await Promise.allSettled([forgetDeletedAccountData(riderId)]);
      const failedLocalClear = !result.localCredentialsCleared || cleared[0].status === 'rejected';
      if (mounted.current && !client.identity) setNotice(failedLocalClear
        ? 'Account deleted. Device-only Social data or credentials could not be fully cleared; clear this app’s local storage.'
        : 'Your Rider Comms account was deleted. You have been signed out.');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const submit = async () => {
    if (pending.current) return;
    setError(''); setNotice(''); setFieldErrors({});
    if (!username.trim() && mode !== 'recover') {
      setFieldErrors({ username: 'Enter your Rider Comms username.' }); usernameRef.current?.focus(); return;
    }
    if (mode === 'recover' && !email.trim()) {
      setFieldErrors({ email: 'Enter your email address.' }); emailRef.current?.focus(); return;
    }
    if (mode === 'signup' && !email.trim()) {
      setFieldErrors({ email: 'Enter your email address.' }); emailRef.current?.focus(); return;
    }
    if (mode !== 'recover' && !password) {
      setFieldErrors({ password: 'Enter your password.' }); passwordRef.current?.focus(); return;
    }
    if (mode === 'signup' && !isNewAccountPassword(password)) {
      setFieldErrors({ password: NEW_ACCOUNT_PASSWORD_MESSAGE }); passwordRef.current?.focus(); return;
    }
    if (mode === 'signup' && !termsChecked) {
      setFieldErrors({ terms: 'Accept the Terms and Community Guidelines to continue.' }); return;
    }
    pending.current = true;
    const submitEpoch = authEpoch.current;
    setBusy(true);
    try {
      if (mode === 'recover') {
        await client.requestPasswordReset(email);
        if (!mounted.current || authEpoch.current !== submitEpoch) return;
        setNotice(RESET_SENT_TEXT);
      } else {
        const account = mode === 'signup'
          ? await client.signup(username, email, password, deviceName(), termsChecked)
          : await client.login(username, password, deviceName());
        if (!mounted.current || authEpoch.current !== submitEpoch) return;
        clearWebAgeAcknowledgement();
        setIdentity(account);
        setAgeAcknowledged(false);
        setAgeChecked(false);
        setPassword('');
      }
    } catch (cause) {
      if (!mounted.current || authEpoch.current !== submitEpoch) return;
      // Browsers expose both CORS denials and offline errors as failed fetches.
      // Keep the message useful without blaming the password or claiming CORS
      // is definitely at fault.
      const message = cause instanceof AccountConnectionError && Platform.OS === 'web'
        ? 'Rider Comms is unreachable. Check your connection; this preview may also need web access enabled.'
        : accountErrorMessage(cause);
      const field = fieldFor(cause);
      if (field) setFieldErrors({ [field]: message });
      else setError(message);
    } finally { pending.current = false; if (mounted.current) setBusy(false); }
  };
  const acknowledgeAge = () => {
    if (!ageChecked || !identity || !sessionClient?.bindAccountSession()()) return;
    setAgeAcknowledged(true);
    if (Platform.OS === 'web') {
      try { window.sessionStorage.setItem(AGE_ACK_KEY, identity.riderId); }
      catch { /* Session-only acknowledgment; no age or DOB is persisted. */ }
    }
  };
  const acceptTerms = async () => {
    if (!identity || !termsChecked || pending.current) return;
    pending.current = true; setBusy(true); setError('');
    const termsEpoch = authEpoch.current;
    try {
      const result = await client.acceptTerms(identity.termsVersion);
      if (!mounted.current || termsEpoch !== authEpoch.current) return;
      setIdentity(result); setTermsChecked(false);
    }
    catch (cause) { if (mounted.current && termsEpoch === authEpoch.current) setError(accountErrorMessage(cause)); }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  };
  const retry = () => {
    if (pending.current || !mounted.current) return;
    pending.current = true;
    const retryEpoch = ++authEpoch.current;
    setLoading(true); setError('');
    void client.restore().then(result => {
      if (!mounted.current || retryEpoch !== authEpoch.current) return;
      setIdentity(result);
      // A transient connection error must not silently discard the prior
      // session's age acknowledgement. Re-check the account-scoped key, just
      // as the initial restoration path does.
      setAgeAcknowledged(restoreWebAgeAcknowledgement(result));
    }).catch(() => { if (mounted.current && retryEpoch === authEpoch.current) setError(SESSION_CHECK_FAILED); })
      .finally(() => { pending.current = false; if (mounted.current) setLoading(false); });
  };
  const sessionClient = React.useMemo(() =>
    identity && client.identity?.riderId === identity.riderId ? client.forCurrentAccount() : null,
  [client, identity]);
  const resendVerification = () => {
    if (!sessionClient) return Promise.reject(new AccountApiError(401, 'not_signed_in'));
    return sessionClient.resendVerification();
  };
  if (loading) return <View testID="account-loading" style={{
    flex: 1, backgroundColor: bg, alignItems: 'center', justifyContent: 'center',
  }}><ActivityIndicator color={accent} size="large"/></View>;

  if (identity && sessionClient && identity.termsAccepted && ageAcknowledged) {
    return <Context.Provider value={{ identity, client: sessionClient, logout: signOut, deleteAccount, resendVerification }}>
      <SocialPilotGate key={identity.riderId} identity={identity} client={sessionClient}
        onSignOut={signOut} onDeleteAccount={deleteAccount}>{children}</SocialPilotGate>
    </Context.Provider>;
  }

  const isTermsReview = Boolean(identity && !identity.termsAccepted);
  const isAgeReview = Boolean(identity && identity.termsAccepted && !ageAcknowledged);
  // Avoid vertically centering the entire form: iOS keyboard opening reduces the
  // visible viewport, which otherwise jerks every control upward by half its height.
  // Native iOS uses KeyboardAvoidingView; the PWA already resizes its viewport.
  return <KeyboardAvoidingView nativeID="social-account-gate" testID="social-account-gate"
    style={{ flex: 1, backgroundColor: bg }}
    behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView nativeID="social-auth-scroll" testID="social-auth-scroll"
      keyboardShouldPersistTaps="handled"
      // On web, the ScrollView treats even focus-driven scrolling as a drag.
      // Let the browser keep an invalid field focused when bringing it into view.
      keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-start',
        paddingHorizontal: 23,
        paddingTop: Platform.OS === 'web' ? 30 : Math.max(28, insets.top + 18),
        paddingBottom: Platform.OS === 'web' ? 28 : Math.max(28, insets.bottom + 18) }}
      showsVerticalScrollIndicator={false}>
      <View nativeID="social-auth-form" style={{ width: '100%', maxWidth: wide ? 1000 : 430,
        alignSelf: 'center', flexDirection: wide ? 'row' : 'column', alignItems: 'stretch', gap: wide ? 44 : 20 }}>
        {/* Reuse the bundled photograph without external asset requests. */}
        <View testID="social-auth-hero" style={{ height: wide ? 520 : 142, flex: wide ? 1 : undefined,
          borderRadius: R.card, overflow: 'hidden', backgroundColor: C.panel }}>
          <Image source={authHero} resizeMode="cover" accessibilityIgnoresInvertColors
            style={{ position: 'absolute', width: '100%', height: '100%' }}/>
          <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#00000066' }}/>
          <View style={{ position: 'absolute', left: 18, right: 18, top: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <BrandMark size={36}/>
            <Text testID="social-auth-wordmark" style={{ color: '#FFFFFF', fontSize: 19, fontWeight: '900' }}>Social<Text style={{ color: accent }}>.</Text></Text>
          </View>
          <View style={{ position: 'absolute', left: 18, right: 18, bottom: 16 }}>
            <Text style={{ color: '#FFFFFF', fontSize: wide ? 16 : 14, lineHeight: wide ? 23 : 20 }}>Share your ride photos and videos.</Text>
          </View>
        </View>
        <View testID="social-auth-controls" style={{ flex: wide ? 1 : undefined, minWidth: 0, gap: 17, paddingTop: wide ? 26 : 0 }}>
        <View style={{ gap: 6, paddingBottom: 3 }}>
          {!isTermsReview && !isAgeReview && mode !== 'login' ? <Pressable accessibilityRole="button" accessibilityLabel="Back to sign in"
            disabled={busy} onPress={() => changeMode('login')} style={{ minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="chevron-back" size={18} color={accent}/><Text style={{ color: accent, fontWeight: '700' }}>{BRAND_COPY.backToSignIn}</Text>
          </Pressable> : null}
          <Text accessibilityRole="header" style={{ fontSize: 29, letterSpacing: -0.7, color: ink, fontWeight: '900' }}>
            {isTermsReview ? 'Review the Terms'
              : isAgeReview ? 'One more thing'
                : mode === 'signup' ? BRAND_COPY.createAccount
                : mode === 'recover' ? 'Reset your password'
                : BRAND_COPY.signInHeading}
          </Text>
          <Text style={{ fontSize: 14, color: muted, lineHeight: 21 }}>
            {isTermsReview || isAgeReview ? `Your ${BRAND.name} account`
              : mode === 'recover' ? 'Enter the email linked to your Rider Comms account. We’ll send a password reset link if an account exists.'
              : mode === 'signup' ? 'Create one Rider Comms account for both apps. Your profile and friends travel with you.'
              : 'Sign in with your existing Rider Comms account. No separate account needed.'}
          </Text>
        </View>
        {isTermsReview || isAgeReview ? <>
          {error ? <InlineMessage message={error}/> : null}
          {notice ? <InlineMessage type="success" message={notice}/> : null}
        </> : null}

        {isTermsReview ? <>
          <Text style={{ color: ink, lineHeight: 23 }}>
            Your Rider Comms account needs to accept the current Terms before you use Social.
          </Text>
          <Pressable accessibilityRole="link" accessibilityLabel="Read Rider Comms Terms"
            onPress={() => void openPolicy('Terms of service', SOCIAL_TERMS_URL)}>
            <Text style={{ color: accent, fontWeight: '700' }}>Read the Rider Comms Terms</Text>
          </Pressable>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: termsChecked }}
            accessibilityLabel="I agree to the current Terms" disabled={busy}
            onPress={() => setTermsChecked(current => !current)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name={termsChecked ? 'checkbox' : 'square-outline'} size={24} color={accent}/>
            <Text style={{ color: ink, flex: 1 }}>I agree to the current Terms</Text>
          </Pressable>
          <Action label="Continue" disabled={!termsChecked} busy={busy} onPress={() => void acceptTerms()}/>
          <Pressable accessibilityRole="button" accessibilityLabel="Sign out" disabled={busy} onPress={() => void signOut()}>
            <Text style={{ color: muted, textAlign: 'center' }}>Sign out</Text>
          </Pressable>
        </> : isAgeReview ? <>
          <Text style={{ color: ink, lineHeight: 23 }}>
            Social is for riders aged {ukPlanningPolicy.minimumSocialAge} and over.
          </Text>
          <Text style={{ color: muted, lineHeight: 21, fontSize: 13 }}>
            Confirm your age before continuing. Some features will stay unavailable until your account is eligible.
            When you join Social, other members can find your profile by name or handle. You can hide it in Settings &amp; privacy.
          </Text>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: ageChecked }}
            accessibilityLabel="I confirm I am at least 16"
            onPress={() => setAgeChecked(v => !v)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name={ageChecked ? 'checkbox' : 'square-outline'} size={24} color={accent}/>
            <Text style={{ color: ink, flex: 1 }}>I am at least 16 years old</Text>
          </Pressable>
          <Action label="Continue to Social" disabled={!ageChecked} onPress={acknowledgeAge}/>
          <Pressable accessibilityRole="button" accessibilityLabel="Sign out" disabled={busy} onPress={() => void signOut()}>
            <Text style={{ color: muted, textAlign: 'center' }}>Sign out</Text>
          </Pressable>
        </> : <>
          {mode !== 'recover' ? <Field label="Username" value={username}
            onChangeText={value => { setUsername(value); setFieldErrors(e => ({ ...e, username: undefined })); }}
            error={fieldErrors.username} autoComplete="username" inputRef={usernameRef} disabled={busy}
            hint={mode === 'signup' ? '3–20 letters, numbers or underscores.' : undefined}
            onSubmitEditing={() => (mode === 'signup' ? emailRef : passwordRef).current?.focus()}/> : null}
          {mode === 'signup' || mode === 'recover' ? <Field label="Email" value={email}
            onChangeText={value => { setEmail(value); setFieldErrors(e => ({ ...e, email: undefined })); }}
            error={fieldErrors.email} keyboardType="email-address" autoComplete="email" inputRef={emailRef} disabled={busy}
            finalField={mode === 'recover'} onSubmitEditing={() => mode === 'recover' ? void submit() : passwordRef.current?.focus()}/> : null}
          {mode !== 'recover' ? <Field key={mode} label="Password" value={password}
            onChangeText={value => { setPassword(value); setFieldErrors(e => ({ ...e, password: undefined })); }}
            error={fieldErrors.password} onSubmitEditing={() => void submit()}
            autoComplete={mode === 'signup' ? 'new-password' : 'password'} secureTextEntry inputRef={passwordRef} disabled={busy}
            hint={mode === 'signup' ? NEW_ACCOUNT_PASSWORD_MESSAGE : undefined}/> : null}
          {mode === 'signup' ? <>
            {/* One sentence: the checkbox, with both documents linked inside it. */}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: termsChecked }}
                accessibilityLabel="Accept Terms and Guidelines" hitSlop={10} disabled={busy}
                onPress={() => { setTermsChecked(v => !v); setFieldErrors(e => ({ ...e, terms: undefined })); }}>
                <Ionicons name={termsChecked ? 'checkbox' : 'square-outline'} size={24} color={accent}/>
              </Pressable>
              <Text style={{ color: ink, flex: 1, lineHeight: 22, paddingTop: 1 }}>
                I agree to the Rider Comms{' '}
                <Text accessibilityRole="link" accessibilityLabel="Read Rider Comms Terms"
                  onPress={() => void openPolicy('Terms of service', SOCIAL_TERMS_URL)} style={{ color: accent }}>Terms of Service</Text>
                {' '}and{' '}
                <Text accessibilityRole="link" accessibilityLabel="Read Community Guidelines"
                  onPress={() => void openPolicy('Community guidelines', SOCIAL_GUIDELINES_URL)} style={{ color: accent }}>Community Guidelines</Text>
              </Text>
            </View>
            {fieldErrors.terms ? <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 12 }}>
              {fieldErrors.terms}
            </Text> : null}
          </> : null}
          {error ? <View style={{ gap: 7 }}>
            <InlineMessage message={error}
              label={error.startsWith('Signed out on this device') ? 'Session safety'
                : error.includes('unreachable') || error === SESSION_CHECK_FAILED
                  ? 'Connection unavailable' : 'Sign-in problem'}/>
            {mode === 'login' && error === SESSION_CHECK_FAILED ? <Pressable
              accessibilityRole="button" accessibilityLabel="Retry session check" onPress={retry}
              style={{ paddingVertical: 8 }}>
              <Text style={{ color: accent, fontSize: 13, fontWeight: '800' }}>Retry session check</Text>
            </Pressable> : null}
          </View> : null}
          {notice ? <InlineMessage type="success" message={notice}/> : null}
          <Action label={mode === 'signup' ? BRAND_COPY.createAccount
            : mode === 'recover' ? 'Send reset link' : BRAND_COPY.signIn}
            busy={busy} busyLabel={mode === 'recover' ? 'Sending link…' : mode === 'signup' ? 'Creating account…' : 'Signing in…'} onPress={() => void submit()}/>
          {mode === 'login' ? <>
            <Pressable accessibilityRole="button" accessibilityLabel="Forgot password" disabled={busy}
              onPress={() => changeMode('recover')} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: accent, fontWeight: '700' }}>{BRAND_COPY.forgotPassword}</Text>
            </Pressable>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ height: 1, backgroundColor: border, flex: 1 }}/><Text style={{ color: muted, fontSize: 12 }}>New here?</Text>
              <View style={{ height: 1, backgroundColor: border, flex: 1 }}/>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Create account" disabled={busy}
              onPress={() => changeMode('signup')} style={({ pressed }) => ({ borderWidth: 1, borderColor: border, borderRadius: R.control,
                minHeight: 50, justifyContent: 'center', alignItems: 'center', opacity: busy || pressed ? 0.7 : 1 })}>
              <Text style={{ color: ink, fontWeight: '800', fontSize: 15 }}>{BRAND_COPY.createAccount}</Text>
            </Pressable>
          </> : null}
        </>}
        <View style={{ borderTopWidth: 1, borderTopColor: border, paddingTop: 12, gap: 4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 20 }}>
            {[['Privacy policy', SOCIAL_PRIVACY_URL],
              ['Help & support', SOCIAL_SUPPORT_URL]].map(([label, url]) =>
              <Pressable key={label} accessibilityRole="link" accessibilityLabel={label} onPress={() => void openPolicy(label, url)}
                style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={{ color: muted, fontSize: 13, fontWeight: '600' }}>{label}</Text>
              </Pressable>)}
          </View>
          {policyFallback ? <View testID="auth-policy-fallback" style={{ gap: 6 }}>
            <Text accessibilityRole="alert" style={{ color: ink }}>Couldn't open {policyFallback.label}. Copy this address into your browser.</Text>
            <Text selectable accessibilityLabel="Policy website address" style={{ color: accent, fontSize: 12 }}>{policyFallback.url}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss policy link error" onPress={() => setPolicyFallback(null)}
              style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: muted }}>Dismiss</Text></Pressable>
          </View> : null}
          <Text style={{ color: muted, fontSize: 12, textAlign: 'center' }}>Part of the Rider Comms ecosystem</Text>
        </View>
        </View>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}
