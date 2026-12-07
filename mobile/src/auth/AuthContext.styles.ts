import { Platform, StyleSheet } from 'react-native';

const nativeForm = Platform.OS === 'ios';

export const AUTH_ACCENT = '#5CC6EC';
export const AUTH_ACCENT_DEEP = '#1A7EA6';
export const AUTH_TEXT = '#F2F7F7';
export const AUTH_BUTTON_INK = '#0A1F28';
export const AUTH_MUTED = '#9DAAAD';
const AUTH_SURFACE = 'rgba(7,15,18,0.58)';
const AUTH_BORDER = 'rgba(214,236,238,0.22)';

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#03090B' },
  keyboard: { flex: 1 },
  backgroundImage: { resizeMode: 'cover' },
  backgroundShade: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(2,8,10,0.55)' },
  authScroll: { flexGrow: 1, width: '100%', maxWidth: 440, alignSelf: 'center', paddingHorizontal: 24 },
  intro: { marginBottom: 18 },
  title: { color: AUTH_TEXT, fontSize: nativeForm ? 30 : 28, lineHeight: nativeForm ? 36 : 30, fontWeight: '700', letterSpacing: -0.8 },
  subtitle: { color: AUTH_MUTED, fontSize: nativeForm ? 14 : 12, lineHeight: nativeForm ? 20 : 17, fontWeight: '500', marginTop: 5 },
  form: { gap: 10 },
  fieldWrap: {
    minHeight: 45,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: AUTH_BORDER,
    borderRadius: nativeForm ? 11 : 7,
    backgroundColor: AUTH_SURFACE,
    overflow: 'hidden',
  },
  fieldIcon: { marginLeft: 12, marginRight: 3 },
  input: { minHeight: 43, flex: 1, color: AUTH_TEXT, fontSize: nativeForm ? 16 : 13, paddingHorizontal: 8 },
  passwordInput: { minHeight: 43, flex: 1, color: AUTH_TEXT, fontSize: nativeForm ? 16 : 13, paddingHorizontal: 8 },
  passwordToggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  loginMeta: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rememberRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkbox: { width: 17, height: 17, borderRadius: 4, borderWidth: 1, borderColor: 'rgba(215,231,233,0.36)', backgroundColor: 'rgba(4,11,13,0.45)', alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { borderColor: AUTH_ACCENT, backgroundColor: AUTH_ACCENT_DEEP },
  checkboxInner: { width: 7, height: 7, borderRadius: 2, backgroundColor: AUTH_ACCENT },
  rememberText: { color: '#D7E0E1', fontSize: 12, fontWeight: '500' },
  forgotButton: { minHeight: 44, justifyContent: 'center' },
  forgotText: { color: AUTH_ACCENT, fontSize: 12, fontWeight: '600' },
  primaryButton: { minHeight: 46, marginTop: 5, borderRadius: nativeForm ? 11 : 8, borderWidth: 1, borderColor: 'rgba(92,198,236,0.38)', backgroundColor: AUTH_ACCENT, alignItems: 'center', justifyContent: 'center', shadowColor: AUTH_ACCENT, shadowOpacity: 0.12, shadowRadius: 10 },
  primaryButtonPressed: { opacity: 0.7 },
  primaryButtonText: { color: AUTH_BUTTON_INK, fontSize: nativeForm ? 16 : 13, fontWeight: '700' },
  buttonDisabled: { opacity: 0.62 },
  requirements: { color: '#95A2A5', fontSize: nativeForm ? 13 : 12, lineHeight: nativeForm ? 18 : 15 },
  termsRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 10 },
  termsCheckbox: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -12, marginTop: -12 },
  termsText: { flex: 1, color: '#D7E0E1', fontSize: 12, lineHeight: 16 },
  termsLink: { color: AUTH_ACCENT, fontWeight: '700', textDecorationLine: 'underline' },
  termsGate: { flex: 1, backgroundColor: '#080D10', paddingHorizontal: 24, gap: 16 },
  termsGateLinks: { gap: 12 },
  error: { color: '#FF9DA2', fontSize: 12, lineHeight: 15, paddingHorizontal: 2 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: 'rgba(255,98,104,0.28)', borderRadius: 7, padding: 9, backgroundColor: 'rgba(70,16,20,0.35)', marginBottom: 10 },
  noticeText: { color: '#FFC0C3', fontSize: 12, lineHeight: 15, flex: 1 },
  noticeAction: { color: AUTH_ACCENT, fontSize: 12, fontWeight: '700' },
  // Information (a reset link sent, signed out elsewhere) reads calm, not as
  // an error: the red notice above stays for things that went wrong.
  infoNotice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderWidth: 1, borderColor: 'rgba(92,198,236,0.32)', borderRadius: 7, padding: 10, backgroundColor: 'rgba(14,52,66,0.55)', marginBottom: 10 },
  infoNoticeIcon: { marginTop: 1 },
  infoNoticeText: { color: AUTH_TEXT, fontSize: 12, lineHeight: 16, flex: 1 },
  createAccountButton: { minHeight: 44, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 8, marginTop: 1 },
  createAccountText: { color: AUTH_ACCENT, fontSize: 12, fontWeight: '600' },
  splash: { flex: 1, backgroundColor: '#03090B' },
  splashShade: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(2,8,10,0.62)' },
  splashCenter: { alignItems: 'center' },
  splashMark: { width: 72, height: 72, marginBottom: 14 },
  splashName: { color: AUTH_TEXT, fontSize: 13, fontWeight: '500', letterSpacing: 6, marginTop: 10, marginLeft: 6 },
  splashProgress: { position: 'absolute', left: '50%', width: 72, height: 3, marginLeft: -36, borderRadius: 999, overflow: 'hidden', backgroundColor: 'rgba(217,236,238,0.22)' },
  splashProgressFill: { width: '62%', height: '100%', borderRadius: 999, backgroundColor: AUTH_ACCENT },
});
