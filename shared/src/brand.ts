/**
 * The one look shared by Rider Comms and Rider Social.
 * Change a name, a sign-in word or a radius here, or a colour in
 * brandPalette.json, and every app follows:
 * - native: mobile/src/theme.ts (and its Android colour resources);
 * - Social: social/mobile/src/styles.ts;
 * - Staff Hub: docs/admin.css, checked by scripts/sync-staff-brand-colours.mjs.
 */
export const BRAND = {
  name: 'Rider Comms',
  socialName: 'Rider Social',
} as const;

/** Account wording, the same on every sign-in screen. */
export const BRAND_COPY = {
  signIn: 'Sign in',
  signInHeading: 'Welcome back',
  createAccount: 'Create account',
  forgotPassword: 'Forgot password?',
  backToSignIn: 'Back to sign in',
} as const;

/** Corner radii: controls (buttons, fields), cards and sheets, and pills. */
export const BRAND_RADII = {
  control: 12,
  card: 16,
  pill: 999,
} as const;

/**
 * The Rider Comms mark (a headset with a voice waveform), on a 512 grid with
 * the mark inside 66–446: the same artwork as the app icon
 * (mobile/assets/brand/icon.svg) for apps that draw it themselves.
 */
export const BRAND_MARK = {
  viewBox: '66 66 380 380',
  strokes: [
    { d: 'M118 238 A138 138 0 0 1 394 238', width: 36 },
    { d: 'M128 350 C138 404 186 420 232 420', width: 22 },
    { d: 'M226 252 V300 M256 228 V324 M286 252 V300', width: 22 },
  ],
  blocks: [
    { x: 84, y: 212, width: 86, height: 146, rx: 38 },
    { x: 342, y: 212, width: 86, height: 146, rx: 38 },
    { x: 226, y: 400, width: 54, height: 40, rx: 20 },
  ],
} as const;
