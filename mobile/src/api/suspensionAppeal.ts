const NOTICE_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const APPEAL_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const APPEAL_STATEMENT_LIMIT = 2000;

export interface SuspensionNotice {
  id: string;
  until: number | null;
  message: string;
  guideline: string | null;
  legalGround: string | null;
  source: 'report' | 'staff' | null;
  automatedDetection: boolean;
  appealBy: number;
  appealSubmittedAt: number | null;
  internalRedress: string | null;
  externalRedress: string | null;
}

export type AppealResult = 'submitted' | 'already_submitted' | 'expired' | 'invalid_statement' | 'rate_limited' | 'unavailable';
type Submit = (path: string, authorization: string, statement: string, signal: AbortSignal) => Promise<AppealResult>;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime());
}

function optionalText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length <= max ? value.trim() || null : null;
}

/** Whitelist only rider-facing fields. The credential is captured in a private
 * closure, never in the error message, enumerable data or a login session. */
export class SuspendedSignIn extends Error {
  #notice: SuspensionNotice;
  #submit: (statement: string, signal: AbortSignal) => Promise<AppealResult>;

  constructor(notice: SuspensionNotice, submit: (statement: string, signal: AbortSignal) => Promise<AppealResult>) {
    super('This account has been suspended.');
    this.#notice = notice;
    this.#submit = submit;
  }

  get notice(): SuspensionNotice { return this.#notice; }
  submit(statement: string, signal: AbortSignal): Promise<AppealResult> { return this.#submit(statement, signal); }
}

export function suspensionAppealFromResponse(status: number, payload: unknown, submit: Submit): SuspendedSignIn | null {
  const response = object(payload);
  if (status !== 403 || response?.error !== 'account_suspended') return null;
  const token = response.appealToken;
  const raw = object(response.notice);
  if (typeof token !== 'string' || !APPEAL_TOKEN.test(token) || raw?.kind !== 'account_suspended' || raw.scope !== 'account'
      || typeof raw.id !== 'string' || !NOTICE_ID.test(raw.id) || !timestamp(raw.appealBy)
      || (raw.until !== null && !timestamp(raw.until)) || (raw.appealSubmittedAt !== null && !timestamp(raw.appealSubmittedAt))) return null;
  const message = optionalText(raw.message, 2_000);
  if (!message) return null;
  const redress = object(raw.redress);
  const notice: SuspensionNotice = {
    id: raw.id, until: raw.until, message, appealBy: raw.appealBy, appealSubmittedAt: raw.appealSubmittedAt,
    guideline: optionalText(object(raw.guideline)?.heading, 120), legalGround: optionalText(raw.legalGround, 2_000),
    source: raw.source === 'report' || raw.source === 'staff' ? raw.source : null,
    automatedDetection: raw.automatedDetection === true,
    internalRedress: optionalText(redress?.internal, 2_000), externalRedress: optionalText(redress?.external, 2_000),
  };
  return new SuspendedSignIn(notice, (statement, signal) => {
    const trimmed = statement.trim();
    if (!trimmed || trimmed.length > APPEAL_STATEMENT_LIMIT) return Promise.resolve('invalid_statement');
    return submit(`/auth/appeals/${notice.id}/submit`, `Appeal ${token}`, trimmed, signal);
  });
}
