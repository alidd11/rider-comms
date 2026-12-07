const BTS_ORIGIN = 'https://btslabs.co.uk';
const BTS_ORIGINS = new Set([BTS_ORIGIN]);
const ACCOUNT_POST_PATHS = new Set(['/auth/verify-email', '/auth/password-reset/confirm']);

export function accountActionOrigins(input: {
  enabled: boolean;
  origin: string | undefined;
  method: string | undefined;
  pathname: string;
  existing: ReadonlySet<string>;
}): ReadonlySet<string> {
  // Do not add the marketing site to the general authenticated API allowlist.
  return input.enabled && input.origin === BTS_ORIGIN
    && (input.method === 'POST' || input.method === 'OPTIONS')
    && ACCOUNT_POST_PATHS.has(input.pathname) ? BTS_ORIGINS : input.existing;
}

export function brandedAccountLink(kind: 'verify' | 'reset', token: string, env = process.env): string | null {
  // Enable the web origin for smoke tests before flipping email destinations.
  if (env.ACCOUNT_WEB_ACTIONS_ENABLED !== 'true' || env.ACCOUNT_EMAIL_BRANDED_LINKS !== 'true') return null;
  const verification = kind === 'verify';
  const url = new URL(verification ? '/account/verify/' : '/account/reset-password/', BTS_ORIGIN);
  url.hash = new URLSearchParams({ [verification ? 'verifyToken' : 'resetToken']: token }).toString();
  return url.toString();
}
