import type { CompanyCase } from './companyCaseStore.ts';
import { isUndeliverableAddress } from './email.ts';
import type { StaffRole } from './staffRoles.ts';

type ReplyCase = Pick<CompanyCase, 'kind' | 'status' | 'assignedTo' | 'subjectRiderId'>;
type VerifiedRiderAddress = { riderId: string; email: string | null; emailVerified: boolean };
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** Never infer the recipient from a public contact form or an internal note. */
export function supportReplyRecipient(
  item: ReplyCase,
  actor: { id: string; role: StaffRole },
  rider: VerifiedRiderAddress | null,
): string | null {
  if (actor.role !== 'admin' && actor.role !== 'support') return null;
  if (item.kind !== 'support' || item.status === 'closed' || item.status === 'resolved') return null;
  if (item.assignedTo && item.assignedTo !== actor.id) return null;
  if (!item.subjectRiderId || !rider || rider.riderId !== item.subjectRiderId || !rider.emailVerified) return null;
  const address = rider.email?.trim();
  if (!address || address.length > 254 || !EMAIL.test(address) || isUndeliverableAddress(address)) return null;
  return address;
}

export const MAX_SUPPORT_REPLY_LENGTH = 1600;

/** Keep normal paragraph breaks; reject invisible control characters. */
export function parseSupportReplyDraft(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const message = input.replace(/\r\n?/g, '\n').trim();
  if (!message || message.length > MAX_SUPPORT_REPLY_LENGTH) return null;
  if (Array.from(message).some((char) => {
    const code = char.charCodeAt(0);
    return (code < 32 && code !== 10 && code !== 9) || (code >= 127 && code <= 159);
  })) return null;
  return message;
}
