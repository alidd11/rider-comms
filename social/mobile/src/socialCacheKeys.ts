import { accountTextDraftKey, isSafeRiderStorageId } from './createDraftKey.ts';

const MEDIA_PREFIX = '@rider-comms/social/media-draft-v2/';
/** Logical vault key is account-suffixed. The physical slot is deliberately
 * unchanged: migrating in place prevents a second legacy plaintext fallback. */
export function mediaManifestKey(riderId: string): string {
  accountTextDraftKey(riderId);
  return MEDIA_PREFIX + riderId;
}
export function nativeSocialStorageKey(key: string): string {
  if (!key.startsWith(MEDIA_PREFIX)) return key;
  const riderId = key.slice(MEDIA_PREFIX.length);
  if (!isSafeRiderStorageId(riderId)) throw Error('Invalid Rider Comms account identifier');
  return accountTextDraftKey(riderId) + '/media-v1';
}
