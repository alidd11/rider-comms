// Public diagnostic ingress: reports are unverified, including the claimed
// platform. Retain only fixed diagnostic categories before any log, email
// or Staff Hub grouping; no arbitrary message or stack text is stored.

export const CLIENT_ERROR_PLATFORMS = ['ios', 'android', 'web'] as const;
export type ClientErrorPlatform = (typeof CLIENT_ERROR_PLATFORMS)[number];

const MAX_MESSAGE_LENGTH = 500;
const MAX_SHORT_FIELD_LENGTH = 64;

export interface ClientErrorReport {
  platform: ClientErrorPlatform;
  message: string;
  stack: string;
  fatal: boolean;
  appVersion: string;
  context: string;
}

// Reports are logged through JSON.stringify, which already escapes control
// characters; stripping them as well keeps single-line fields single-line.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;
function boundedString(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARACTERS, ' ').slice(0, max);
}

/** Returns a sanitised report, or null if the body isn't a valid report. */
export function parseClientErrorReport(body: Record<string, unknown>): ClientErrorReport | null {
  if (typeof body.platform !== 'string' || !CLIENT_ERROR_PLATFORMS.includes(body.platform as ClientErrorPlatform)) return null;
  const message = boundedString(body.message, MAX_MESSAGE_LENGTH).trim();
  if (!message) return null;
  const platform = body.platform as ClientErrorPlatform;
  const context = boundedString(body.context, MAX_SHORT_FIELD_LENGTH).trim();
  const appVersion = boundedString(body.appVersion, MAX_SHORT_FIELD_LENGTH).trim();
  const family = /^(TypeError|ReferenceError|RangeError|SyntaxError|URIError|EvalError|AggregateError|AbortError|Error)(?=:|$)/.exec(message)?.[1];
  // Preserve only fixed legacy warning categories, never the supplied module
  // name or stack. Other platforms cannot bypass diagnostic minimization.
  const legacyWarning = platform === 'web' && message === 'Script error.' && !body.stack
    ? 'Script error.'
    : platform === 'web' && isGoogleMapsModuleLoadFailure(message) ? 'Could not load "module".' : undefined;
  return {
    platform,
    fatal: body.fatal === true,
    message: legacyWarning ?? family ?? (platform === 'ios' ? 'Unclassified iOS error' : 'Unclassified client error'),
    stack: '',
    appVersion: /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(appVersion) ? appVersion : '',
    context: DIAGNOSTIC_CONTEXTS.has(context) || (platform === 'web' && LEGACY_WEB_CONTEXTS.has(context)) ? context : 'other',
  };
}

const DIAGNOSTIC_CONTEXTS = new Set([
  'global', 'unhandledrejection', 'render', 'render:routes', 'render:settings',
  'render:settings-page', 'render:menu', 'render:billing', 'render:legal',
  'render:friends', 'render:friend-chat', 'render:create-ride',
]);

const LEGACY_WEB_CONTEXTS = new Set(['boot', 'window.error']);

/** Google Maps JS's lazy module loader failing, e.g. `Error: Could not load "webgl".` */
export function isGoogleMapsModuleLoadFailure(message: string): boolean {
  return /^(?:Error: )?Could not load "[a-z0-9_-]+"\.?$/i.test(message.trim());
}
