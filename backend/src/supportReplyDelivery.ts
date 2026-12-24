import { sendSupportReplyEmail } from './email.ts';
import { claimReviewedSupportReply, settleSupportReplyAttempt, type SupportReplyDeliveryOutcome } from './supportReplyDeliveryStore.ts';

/** Internal orchestration proof. Explicit dependencies, no HTTP/worker caller.
 * A future caller still needs fresh staff auth and final confirmation. */
export async function runReviewedSupportReply(
  input: Omit<Parameters<typeof claimReviewedSupportReply>[0], 'now'>,
  { fetchImpl, now = Date.now }: { fetchImpl: typeof fetch; now?: () => number },
) {
  const claim = await claimReviewedSupportReply({ ...input, now: now() });
  if (!('grant' in claim)) return claim;
  const result = await sendSupportReplyEmail(claim.grant, { fetchImpl });
  const audit = { preparationId: input.preparationId, attemptId: claim.attemptId, now: now() };
  try {
    const saved = result.state === 'provider_accepted'
      ? await settleSupportReplyAttempt({ ...audit, outcome: result.state, providerId: result.providerId })
      : await settleSupportReplyAttempt({ ...audit, outcome: result.state });
    return { state: saved ? result.state : 'unknown' as SupportReplyDeliveryOutcome };
  } catch {
    // If the DB is reachable, quarantine the uncertain outcome immediately.
    // If it is not, the existing claim prevents replay until reconciliation.
    await settleSupportReplyAttempt({ ...audit, outcome: 'unknown' }).catch(() => false);
    return { state: 'unknown' as const };
  }
}
