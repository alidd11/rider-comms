import { createHmac, timingSafeEqual } from 'node:crypto';

export const SUPPORT_REPLY_PREVIEW_TTL_MS = 10 * 60_000;

type Review = { caseId: string; version: number; actorId: string; riderId: string; email: string; message: string };
export function supportReplyPreparationKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  if (env.BTS_SUPPORT_REPLY_PREPARE_ENABLED !== 'true') return null;
  const secret = env.BTS_SUPPORT_REPLY_PREPARE_KEY;
  return secret && /^[0-9a-f]{64}$/i.test(secret) && new Set(secret.toLowerCase()).size > 1
    ? Buffer.from(secret, 'hex') : null;
}

function sign(key: Buffer, purpose: 'support-preview-v1' | 'support-record-v1', review: Review, expiry?: number): string {
  return createHmac('sha256', key)
    .update(JSON.stringify([purpose, review.caseId, review.version, review.actorId, review.riderId, review.email, review.message, expiry ?? null]))
    .digest('hex');
}

export function supportReplyReviewToken(key: Buffer, review: Review, now: number): string {
  const expires = now + SUPPORT_REPLY_PREVIEW_TTL_MS;
  return `${expires}.${sign(key, 'support-preview-v1', review, expires)}`;
}

/** The returned fingerprint is keyed and separate from the expiring token.
 * Never persist the message, recipient address or token in the preparation row. */
export function validateSupportReplyReview(key: Buffer, review: Review, token: unknown, now: number): string | null {
  if (typeof token !== 'string') return null;
  const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(token);
  if (!match) return null;
  const expiry = Number(match[1]);
  if (expiry <= now || expiry - now > SUPPORT_REPLY_PREVIEW_TTL_MS) return null;
  const expected = sign(key, 'support-preview-v1', review, expiry);
  if (!timingSafeEqual(Buffer.from(match[2]!, 'hex'), Buffer.from(expected, 'hex'))) return null;
  return sign(key, 'support-record-v1', review);
}
