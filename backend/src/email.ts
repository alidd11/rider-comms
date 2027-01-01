import { PUBLIC_MAILBOX_TEMPLATES, type PublicMailboxTransport } from './publicSupportMailboxPolicy.ts';
import { SUPPORT_INBOX_NOTICE_SUBJECT, supportInboxNoticeText } from '@rider-comms/shared';
/**
 * Sends the "verify your email" message via Resend (https://resend.com).
 *
 * RESEND_API_KEY is read from process.env lazily, at call time — same
 * lazy-init contract as DATABASE_URL in db.ts — so importing this module
 * never throws and a backend without the key configured still boots and
 * completes signup end-to-end; it just skips the actual send and logs
 * loudly about why, the same graceful-degrade contract searchPlaces() uses
 * in mobile/src/api/places.ts for a missing Google Places key.
 */

import { createHash } from 'node:crypto';
import { errorFields, log } from './log.ts';
import { accountEmail, passwordChangedEmail } from './accountEmail.ts';
import { takeSupportReplyDispatchGrant, type SupportReplyDispatchGrant } from './supportReplyDispatchGrant.ts';
import { brandedAccountLink } from './accountWebLinks.ts';

const RESEND_API_URL = 'https://api.resend.com/emails';
// Signup, resend and password reset wait for the send. A hung Resend request
// must give up well inside the apps' own 10 s request timeout, or signup
// would succeed on the server while the app reports a failure (OUTAGES.md).
export const RESEND_TIMEOUT_MS = 5_000;
export const DEFAULT_PUBLIC_APP_URL = 'https://btslabs.co.uk/apps/rider-comms/';


export interface SendVerificationEmailOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// Provider errors may reflect secret values and message data. Keep only
// known diagnostic categories, not arbitrary provider-supplied text.
async function resendErrorReason(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { name?: unknown; message?: unknown };
    if (response.status === 403 && typeof body?.message === 'string' && /verify a domain/i.test(body.message)) {
      return 'Please verify a domain';
    }
    const known = ['validation_error', 'missing_api_key', 'invalid_api_key', 'restricted_api_key', 'rate_limit_exceeded'];
    return typeof body?.name === 'string' && known.includes(body.name) ? body.name : '';
  } catch {
    return '';
  }
}

function recipientId(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 12);
}

/**
 * What the staff dashboard shows about email: whether Resend is configured,
 * when an email last went out, and the last time Resend refused to send at
 * all (403: for example a sending domain that isn't verified yet). A refused
 * single address (422) says nothing about delivery as a whole.
 */
export interface EmailDeliveryStatus {
  configured: boolean;
  lastSentAt: number | null;
  lastRefusedAt: number | null;
  lastRefusal: string | null;
}
const delivery: Omit<EmailDeliveryStatus, 'configured'> = { lastSentAt: null, lastRefusedAt: null, lastRefusal: null };

export function emailDeliveryStatus(): EmailDeliveryStatus {
  return { configured: Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL), ...delivery };
}

/** Tests only: forget what earlier sends recorded. */
export function resetEmailDeliveryStatus(): void {
  delivery.lastSentAt = null;
  delivery.lastRefusedAt = null;
  delivery.lastRefusal = null;
}

/** Domains reserved for examples and tests (RFC 2606, RFC 6761): no mail can
 *  ever be delivered there, so asking Resend only produces a refusal. */
const RESERVED_DOMAIN = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$/i;
export function isUndeliverableAddress(email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).trim();
  return RESERVED_DOMAIN.test(domain);
}

async function sendEmail(
  email: string,
  subject: string,
  text: string,
  html: string,
  fetchImpl: typeof fetch,
  purpose: 'account' | 'operational',
  timeoutMs = RESEND_TIMEOUT_MS
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const defaultSender = process.env.RESEND_FROM_EMAIL;
  const from = purpose === 'account'
    ? process.env.RESEND_USER_FROM_EMAIL?.trim() || defaultSender
    : defaultSender;
  const recipient = recipientId(email);
  // CI test accounts (native builds) use reserved test domains: skip, quietly.
  if (isUndeliverableAddress(email)) {
    log('info', 'email_skipped_test_domain', { recipient, message: `Skipped recipient ${recipient}: a reserved test domain.` });
    return false;
  }
  if (!apiKey || !from) {
    log('warn', 'email_not_configured', { recipient, message: `Email delivery is not configured; skipped recipient ${recipient}.` });
    return false;
  }
  try {
    const response = await fetchImpl(RESEND_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ from, to: email, subject, text, html }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const reason = await resendErrorReason(response);
      log('error', 'email_refused', { recipient, status: response.status, message: `Resend returned HTTP ${response.status} for recipient ${recipient}${reason ? ` (${reason})` : ''}.` });
      if (response.status === 401 || response.status === 403) {
        delivery.lastRefusedAt = Date.now();
        delivery.lastRefusal = reason || `HTTP ${response.status}`;
      }
      return false;
    }
    delivery.lastSentAt = Date.now();
    return true;
  } catch (error) {
    log('error', 'email_failed', { recipient, ...errorFields(error) });
    return false;
  }
}

/**
 * Never throws — returns whether the email was actually sent. Callers
 * (authStore.ts) treat a `false` the same as `true` for the purposes of
 * signup succeeding: a missing key or a Resend outage must never block
 * account creation.
 */
export async function sendVerificationEmail(
  email: string,
  token: string,
  { fetchImpl = fetch, timeoutMs = RESEND_TIMEOUT_MS }: SendVerificationEmailOptions = {}
): Promise<boolean> {
  const url = brandedAccountLink('verify', token);
  if (!url) {
    log('error', 'account_email_destination_unavailable', { kind: 'verification' });
    return false;
  }
  const { subject, text, html } = accountEmail('verify', url);
  return sendEmail(email, subject, text, html, fetchImpl, 'account', timeoutMs);
}

export async function sendPasswordResetEmail(
  email: string,
  token: string,
  { fetchImpl = fetch }: SendVerificationEmailOptions = {}
): Promise<boolean> {
  const url = brandedAccountLink('reset', token);
  if (!url) {
    log('error', 'account_email_destination_unavailable', { kind: 'password_reset' });
    return false;
  }
  const { subject, text, html } = accountEmail('reset', url);
  return sendEmail(email, subject, text, html, fetchImpl, 'account');
}

export async function sendPasswordChangedEmail(
  email: string,
  { fetchImpl = fetch, timeoutMs = RESEND_TIMEOUT_MS }: SendVerificationEmailOptions = {}
): Promise<boolean> {
  const { subject, text, html } = passwordChangedEmail();
  return sendEmail(email, subject, text, html, fetchImpl, 'account', timeoutMs);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Staff-only operational email (error alerts). Never throws. */
export async function sendOperationalEmail(
  to: string,
  subject: string,
  text: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  return sendEmail(to, subject, text, `<pre style="white-space:pre-wrap;font-family:monospace">${escapeHtml(text)}</pre>`, fetchImpl, 'operational');
}

export function supportReplySubject(caseReference: string): string {
  return `BTS Labs support · ${caseReference}`;
}

export type SupportReplyTransportResult =
  | { state: 'not_attempted'; reason: 'review_grant_missing' | 'disabled' | 'not_configured' }
  | { state: 'provider_accepted'; providerId: string }
  | { state: 'provider_refused' }
  | { state: 'unknown' };

const SUPPORT_PROVIDER_REFUSAL_STATUSES = new Set([400, 401, 403, 422]);
const SUPPORT_PROVIDER_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Support-specific provider adapter, deliberately separate from signup and
 * reset health. The only accepted input is the ephemeral durable-claim
 * grant; there is no runtime call site and no automatic provider retry. */
export async function sendSupportReplyEmail(
  grant: SupportReplyDispatchGrant,
  { fetchImpl = fetch, timeoutMs = RESEND_TIMEOUT_MS }: SendVerificationEmailOptions = {},
): Promise<SupportReplyTransportResult> {
  const payload = takeSupportReplyDispatchGrant(grant, Date.now());
  if (!payload) return { state: 'not_attempted', reason: 'review_grant_missing' };
  if (process.env.BTS_SUPPORT_REPLY_DELIVERY_ENABLED !== 'true') {
    return { state: 'not_attempted', reason: 'disabled' };
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  const replyTo = process.env.BTS_SUPPORT_REPLY_TO?.trim() ?? '';
  if (!apiKey || !from || !/^[a-z0-9._+-]+@btslabs\.co\.uk$/i.test(replyTo) || /^no-?reply[+@]/i.test(replyTo)) {
    return { state: 'not_attempted', reason: 'not_configured' };
  }
  try {
    const response = await fetchImpl(RESEND_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`,
        'Idempotency-Key': `support-reply/${payload.attemptId}` },
      body: JSON.stringify({ from, to: payload.recipient, subject: supportReplySubject(payload.caseReference),
        text: payload.message, html: `<p style="white-space:pre-wrap">${escapeHtml(payload.message)}</p>`, reply_to: replyTo }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
    // Conflict/rate limiting/server failures and malformed success do not
    // establish whether the provider accepted the request. Never retry here.
    if (!response.ok) return { state: SUPPORT_PROVIDER_REFUSAL_STATUSES.has(response.status) ? 'provider_refused' : 'unknown' };
    const result: unknown = await response.json();
    const id = result && typeof result === 'object' && 'id' in result ? result.id : undefined;
    return typeof id === 'string' && SUPPORT_PROVIDER_ID.test(id)
      ? { state: 'provider_accepted', providerId: id } : { state: 'unknown' };
  } catch {
    return { state: 'unknown' };
  }
}


/** Separate outbound-only notice. No reply-to, case text, or delivery retry. */
export function createPrivateSupportNoticeTransport(
  config: Readonly<{ apiKey: string; from: string; caseOrigin: string }>,
  fetchImpl: typeof fetch = fetch,
) {
  const { apiKey, from, caseOrigin } = config;
  return async (payload: Readonly<{ to: string; subject: string; text: string; idempotencyKey: string }>):
    Promise<'accepted' | 'refused' | 'unknown'> => {
    const attempt = payload.idempotencyKey.slice('private-support-notice:'.length);
    if (payload.subject !== SUPPORT_INBOX_NOTICE_SUBJECT || payload.text !== supportInboxNoticeText(caseOrigin) ||
        !payload.idempotencyKey.startsWith('private-support-notice:') || !SUPPORT_PROVIDER_ID.test(attempt) ||
        !/^[^\s@<>]+@[^\s@<>]+$/.test(payload.to)) return 'refused';
    try {
      const response = await fetchImpl(RESEND_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`,
          'Idempotency-Key': payload.idempotencyKey },
        body: JSON.stringify({ from, to: payload.to, subject: payload.subject, text: payload.text }),
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
        redirect: 'error',
      });
      if (!response.ok) return SUPPORT_PROVIDER_REFUSAL_STATUSES.has(response.status) ? 'refused' : 'unknown';
      const data: unknown = await response.json();
      return data && typeof data === 'object' && 'id' in data && typeof data.id === 'string' &&
        SUPPORT_PROVIDER_ID.test(data.id) ? 'accepted' : 'unknown';
    } catch {
      return 'unknown';
    }
  };
}

/** Separate public-enquiry channel; never substitutes for signed member replies.
 * Production bootstrap intentionally does not construct this transport.
 * Only the caller holding the persisted attempt claim may invoke it. */
const PUBLIC_MAILBOX_ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const publicMailboxAddress = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 254 && PUBLIC_MAILBOX_ADDRESS.test(value);
const publicMailboxSender = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 340 || /[\r\n]/.test(value)) return false;
  // Resend also accepts the configured display-name form, not mailbox lists.
  const named = /^[^<>,]{1,80} <([^<>]+)>$/.exec(value);
  return publicMailboxAddress(value) || Boolean(named && publicMailboxAddress(named[1]));
};

export function createPublicSupportMailboxTransport(
  config: Readonly<{ apiKey:string; from:string; replyTo:string; timeoutMs?:number }> | undefined,
  fetchImpl: typeof fetch,
): PublicMailboxTransport {
  // Copy the explicitly injected configuration once. A changed caller-owned
  // object must never change the payload for an existing idempotency key.
  const { apiKey, from, replyTo, timeoutMs = RESEND_TIMEOUT_MS } = config ?? {};
  if (typeof fetchImpl !== 'function' || typeof apiKey !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(apiKey) ||
      !publicMailboxSender(from) || typeof replyTo !== 'string' ||
      !/^[a-z0-9._+-]+@btslabs\.co\.uk$/i.test(replyTo) || /^no-?reply[+@]/i.test(replyTo) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15_000) return async () => 'refused';
  return async mail => {
    if (!mail || typeof mail !== 'object' || Object.keys(mail).length !== 5 ||
      typeof mail.attempt !== 'string' || !SUPPORT_PROVIDER_ID.test(mail.attempt) ||
      typeof mail.caseId !== 'string' || !SUPPORT_PROVIDER_ID.test(mail.caseId) ||
      !publicMailboxAddress(mail.recipient) || isUndeliverableAddress(mail.recipient)) return 'refused';
    let subject: string;
    let text: string;
    if (mail.kind === 'verify' && typeof mail.proof === 'string' && /^[A-Za-z0-9_-]{43}$/.test(mail.proof)) {
      subject = 'Confirm your BTS Labs enquiry email';
      text = 'A public enquiry requested email verification. If you made this request, enter this reference and code in the enquiry form within 30 minutes:\n\nReference: '+mail.caseId+'\nCode: '+mail.proof+'\n\nIf you did not request this, ignore this message. We have not verified your address.';
    } else if (mail.kind === 'reply' && typeof mail.template === 'string' && Object.hasOwn(PUBLIC_MAILBOX_TEMPLATES,mail.template)) {
      subject = 'BTS Labs public enquiry';
      text = PUBLIC_MAILBOX_TEMPLATES[mail.template];
    } else return 'refused';
    try {
      const response=await fetchImpl(RESEND_API_URL,{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+apiKey,
          'Idempotency-Key':'public-support-'+mail.kind+'/'+mail.attempt},
        body:JSON.stringify({from,to:mail.recipient,subject,text,html:'<p style="white-space:pre-wrap">'+escapeHtml(text)+'</p>',
          ...(mail.kind === 'verify'?{}:{reply_to:replyTo})}),
        signal:AbortSignal.timeout(timeoutMs),redirect:'error',credentials:'omit',cache:'no-store',
      });
      if(!response.ok)return SUPPORT_PROVIDER_REFUSAL_STATUSES.has(response.status)?'refused':'unknown';
      const data:unknown=await response.json();
      return data&&typeof data==='object'&&'id' in data&&typeof data.id==='string'&&SUPPORT_PROVIDER_ID.test(data.id)?'accepted':'unknown';
    } catch {
      // Unknown or malformed provider outcome does not prove non-delivery.
      // Do not retry or log request, receipt, exception or recipient details.
      return 'unknown';
    }
  };
}
