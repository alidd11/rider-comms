import { createPrivateSupportNoticeTransport } from './email.ts';
import { getPool } from './db.ts';
import { canonicalCaseOrigin, createRiderSupportMessageStore } from './riderSupportMessages.ts';

type MessageStore = NonNullable<ReturnType<typeof createRiderSupportMessageStore>>;
export type PrivateSupportOptions = {
  enabled: boolean;
  caseOrigin: string;
  keys: { encryption: Buffer; review: Buffer };
  dispatchNotice: Parameters<MessageStore['dispatchFixtureNotice']>[1];
};

/**
 * No default origin, key, or mail adapter. Bootstrapping must explicitly supply
 * all of them. The normal process opts in only through the closed-default parser.
 */
export function createPrivateSupportWorkflow(options?: PrivateSupportOptions) {
  if (options?.enabled !== true || typeof options.dispatchNotice !== 'function') return undefined;
  const origin = canonicalCaseOrigin(options.caseOrigin);
  if (!origin) return undefined;
  const messages = createRiderSupportMessageStore(options.keys, { approvedCaseOrigin: origin });
  if (!messages) return undefined;
  const reviewKey = Buffer.from(options.keys.review);
  const dispatch = options.dispatchNotice;
  return {
    messages, reviewKey,
    async findReference(caseId: string, riderId: string, now: number) {
      const { rows } = await getPool().query<{ reference: string }>(`SELECT reference
        FROM rider_support_case_audience WHERE case_id = $1 AND rider_id = $2
          AND withdrawn_at IS NULL AND visible_since <= $3`, [caseId, riderId, now]);
      // The publisher checks the whole scope again under locks.
      return rows[0]?.reference;
    },
    async sharingStatus(caseId: string, riderId: string) {
      const { rows: [observed] } = await getPool().query<{ withdrawn_at: string | null; rider_id: string }>(
        'SELECT withdrawn_at, rider_id FROM rider_support_case_audience WHERE case_id = $1', [caseId]);
      if (!observed) return 'unshared' as const;
      return observed.withdrawn_at === null && observed.rider_id === riderId ? 'shared' as const : 'withdrawn' as const;
    },
    dispatchNotice: (preparationId: string) => messages.dispatchFixtureNotice(preparationId, dispatch),
  };
}

export type PrivateSupportWorkflow = ReturnType<typeof createPrivateSupportWorkflow> & object;


/** Coordinated activation requires an approved destination ready to accept
 * the case path, an approved outbound-only sender and separate strong keys.
 * Reusing existing Resend credentials or setting the old support-reply
 * rehearsal flags alone cannot turn this on. */
export function privateSupportProductionOptions(
  env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch,
): PrivateSupportOptions | undefined {
  if (env.BTS_PRIVATE_SUPPORT_ENABLED !== 'true' || env.BTS_PRIVATE_SUPPORT_DESTINATION_VERIFIED !== 'true' ||
      env.BTS_PRIVATE_SUPPORT_NOTICE_ENABLED !== 'true') return undefined;
  const caseOrigin = canonicalCaseOrigin(env.BTS_PRIVATE_SUPPORT_CASE_ORIGIN);
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.BTS_PRIVATE_SUPPORT_NOTICE_FROM?.trim();
  const secureKey = (hex: string | undefined) =>
    hex && /^[a-f0-9]{64}$/i.test(hex) && new Set(hex.toLowerCase()).size > 1 ? Buffer.from(hex, 'hex') : undefined;
  const encryption = secureKey(env.BTS_PRIVATE_SUPPORT_THREAD_KEY);
  const review = secureKey(env.BTS_PRIVATE_SUPPORT_REVIEW_KEY);
  if (!caseOrigin || !apiKey || !from ||
      !/^[a-z0-9._+-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(from) ||
      !encryption || !review || encryption.equals(review)) return undefined;
  return { enabled: true, caseOrigin, keys: { encryption, review },
    dispatchNotice: createPrivateSupportNoticeTransport({ apiKey, from, caseOrigin }, fetchImpl) };
}
