import type { FetchLike } from './webPush.ts';

/**
 * Native push through Expo's push service, which forwards to APNs (iOS) and
 * FCM (Android) using the credentials stored on the app's Expo project.
 * Plain HTTPS, no SDK. EXPO_ACCESS_TOKEN is optional (needed only if the
 * Expo project enables enhanced push security).
 */
export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const MAX_RECEIPT_IDS = 100;
const EXPO_RECEIPT_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const EXPO_TOKEN_PATTERN = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{8,}\]$/;

export function isExpoPushToken(token: string): boolean {
  return EXPO_TOKEN_PATTERN.test(token);
}

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, string>;
  /** Which buttons the phone shows (registered by the app). */
  categoryId?: string;
}

const EXPO_ERRORS = new Set(['DeviceNotRegistered', 'InvalidCredentials', 'MismatchSenderId',
  'MessageTooBig', 'MessageRateExceeded', 'ExpoError', 'InvalidProviderToken']);

/** Counts ticket acceptance, not delivery to the device. */
export async function sendExpoPush(messages: ExpoPushMessage[], fetchImpl: FetchLike, accessToken?: string): Promise<{ goneTokens: string[]; accepted: number; receiptIds: string[]; failures: Record<string, number> }> {
  if (messages.length === 0) return { goneTokens: [], accepted: 0, receiptIds: [], failures: {} };
  const batch = messages.slice(0, 100);
  const response = await fetchImpl(EXPO_PUSH_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(batch.map((message) => ({ ...message, sound: 'default', priority: 'high', channelId: 'default' }))),
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`expo push failed: ${response.status}`);
  const parsed = JSON.parse(await response.text()) as { data?: Array<{ status?: string; id?: string; details?: { error?: string } }> };
  const tickets = Array.isArray(parsed?.data) ? parsed.data : [];
  const goneTokens: string[] = [];
  const receiptIds: string[] = [];
  const failures: Record<string, number> = {};
  let accepted = 0;
  batch.forEach((message, index) => {
    const ticket = tickets[index];
    if (ticket?.status === 'ok') {
      accepted += 1;
      if (typeof ticket.id === 'string' && EXPO_RECEIPT_ID_PATTERN.test(ticket.id)) {
        receiptIds.push(ticket.id);
      }
      return;
    }
    const error = ticket?.status === 'error' ? ticket.details?.error : undefined;
    if (error === 'DeviceNotRegistered') goneTokens.push(message.to);
    const code = error && EXPO_ERRORS.has(error) ? error : ticket ? 'Other' : 'MissingTicket';
    failures[code] = (failures[code] ?? 0) + 1;
  });
  return { goneTokens, accepted, receiptIds, failures };
}

/** Read-only provider lookup for explicit staff self-tests. A handoff is not device delivery. */
export async function checkExpoPushReceipts(ids: string[], fetchImpl: FetchLike, accessToken?: string): Promise<{
  checked: number; handedOff: number; pending: number; failures: Record<string, number>;
}> {
  const unique = [...new Set(ids)];
  if (ids.length === 0 || ids.length > MAX_RECEIPT_IDS || !unique.every((id) => EXPO_RECEIPT_ID_PATTERN.test(id))) {
    throw new Error('Provide 1 to 100 valid Expo receipt IDs');
  }
  const response = await fetchImpl(EXPO_RECEIPTS_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ ids: unique }),
  });
  if (response.status < 200 || response.status >= 300) throw new Error('Expo did not accept the receipt lookup');
  const parsed = JSON.parse(await response.text()) as { data?: unknown } | null;
  if (!parsed?.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    throw new Error('Expo returned an unrecognised receipt response');
  }
  const receipts = parsed.data as Record<string, { status?: unknown; details?: { error?: unknown } } | undefined>;
  const failures: Record<string, number> = {};
  let handedOff = 0;
  let pending = 0;
  for (const id of unique) {
    const details = Object.hasOwn(receipts, id) ? receipts[id] : undefined;
    if (details === undefined) { pending += 1; continue; }
    if (details?.status === 'ok') { handedOff += 1; continue; }
    const providerCode = details?.status === 'error' ? details.details?.error : undefined;
    const code = typeof providerCode === 'string' && EXPO_ERRORS.has(providerCode) ? providerCode : 'Other';
    failures[code] = (failures[code] ?? 0) + 1;
  }
  return { checked: unique.length, handedOff, pending, failures };
}
