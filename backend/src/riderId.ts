import { randomUUID, createHash } from 'node:crypto';

/** Namespace disjoint from both retired signup formats. Existing IDs remain immutable. */
export const V2_RIDER_ID = /^rider_v2_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/;
export function newRiderId(): string { return `rider_v2_${randomUUID()}`; }

/** Keep generated handles valid and compact; never expose full account IDs as handles.
 * Existing legacy handle derivation is unchanged. */
export function defaultRiderHandle(riderId: string): string {
  if (!V2_RIDER_ID.test(riderId)) return `@${riderId.replace(/^rider_/, '')}`;
  return `@r_${createHash('sha256').update(riderId).digest('hex').slice(0, 20)}`;
}
