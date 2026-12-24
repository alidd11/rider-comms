/** Ephemeral internal capability. JSON output does not contain the payload,
 * and the send transport cannot use an object reconstructed from a request. */
declare const approved: unique symbol;
export type SupportReplyDispatchGrant = { readonly [approved]: true };

type ApprovedPayload = { attemptId: string; caseReference: string; recipient: string; message: string; expiresAt: number };
const grants = new WeakMap<SupportReplyDispatchGrant, ApprovedPayload>();

/** Only the durable claim path should issue this after revalidation and commit. */
export function issueSupportReplyDispatchGrant(payload: ApprovedPayload): SupportReplyDispatchGrant {
  const grant = Object.freeze({}) as SupportReplyDispatchGrant;
  grants.set(grant, Object.freeze({ ...payload }));
  return grant;
}

export function takeSupportReplyDispatchGrant(grant: SupportReplyDispatchGrant, now: number): ApprovedPayload | null {
  const payload = grants.get(grant);
  grants.delete(grant);
  return payload && now < payload.expiresAt ? payload : null;
}
