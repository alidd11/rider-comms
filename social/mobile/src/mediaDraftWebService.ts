import { accountTextDraftKey } from './createDraftKey.ts';
import { describeMedia, parseDraftRecord } from './mediaDraftRecord.ts';
import type { MediaDraftInput, RestoredDraft } from './mediaDraftRecord.ts';
import type { ComposerMedia } from './upload';

import type { SocialLocalLease } from './socialLocalCache';
// Store plain structured-clone byte buffers instead of Blob handles. WebKit
// can reject Blob writes in ephemeral/browser storage contexts.
export type StoredWebMediaDraft = { record: unknown; files?: { bytes: ArrayBuffer; type: string }[]; blobs?: Blob[] };

type DraftCache = Pick<typeof import('./socialLocalCache'), 'localLease' | 'assertLocalLease' | 'forgetLocalAccount'>;
type WebMediaStore = {
  get(key: string): Promise<StoredWebMediaDraft | undefined>;
  put(key: string, value: StoredWebMediaDraft): Promise<unknown>;
  remove(key: string): Promise<unknown>;
};

/** IndexedDB remains local preview storage. The authenticated lease gates
 * retrieval and publication to the caller; the account write/delete queue
 * outside this service keeps late durable writes ahead of confirmed cleanup. */
export function createWebMediaDraftStorage(store: WebMediaStore, cache: DraftCache,
  read: typeof fetch = fetch, urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL) {
  function check(riderId: string, lease: SocialLocalLease) {
    cache.assertLocalLease(lease);
    if (riderId !== lease.account) throw Error('Private cache unavailable');
  }
  async function writeMediaDraft(riderId: string, draft: MediaDraftInput, lease = cache.localLease(riderId)): Promise<ComposerMedia[]> {
    check(riderId, lease);
    const key = accountTextDraftKey(riderId);
    const { media, paidContent, ...text } = draft;
    const files: { bytes: ArrayBuffer; type: string }[] = [];
    const descriptors = [];
    for (const item of media) {
      // The picker produces blob/data URLs, never fetch arbitrary remote URLs.
      if (!item.uri.startsWith('blob:') && !/^data:(image|video)\//i.test(item.uri)) throw Error('Only local media may be saved');
      check(riderId, lease);
      const response = await read(item.uri);
      check(riderId, lease);
      if (!response.ok) throw Error('Selected media unavailable');
      // Read the bytes while the local picker URL is still available.
      const bytes = await response.arrayBuffer();
      check(riderId, lease);
      descriptors.push(describeMedia(item, bytes.byteLength));
      files.push({ bytes, type: response.headers.get('Content-Type')?.split(';')[0] || item.mimeType || '' });
    }
    const record = parseDraftRecord({ text, media: descriptors, paidContent });
    if (!record) throw Error('Invalid draft');
    check(riderId, lease);
    await store.put(key, { record, files });
    check(riderId, lease);
    return media;
  }

  async function readMediaDraft(riderId: string, lease = cache.localLease(riderId)): Promise<RestoredDraft | null> {
    check(riderId, lease);
    const value = await store.get(accountTextDraftKey(riderId));
    check(riderId, lease);
    if (value === undefined) return null;
    const record = parseDraftRecord(value.record);
    if (!record) throw Error('Saved media unavailable');
    // Keep compatibility with media drafts saved by the earlier Blob format.
    let blobs: Blob[];
    if (Array.isArray(value.files)) {
      if (value.files.length !== record.media.length || value.files.some((file, i) =>
        !file || !(file.bytes instanceof ArrayBuffer) || typeof file.type !== 'string' ||
        file.bytes.byteLength !== record.media[i].fileSize))
        throw Error('Saved media unavailable');
      blobs = value.files.map(file => new Blob([file.bytes], { type: file.type }));
    } else {
      if (!Array.isArray(value.blobs) || value.blobs.length !== record.media.length ||
          value.blobs.some((blob, i) => !(blob instanceof Blob) || blob.size !== record.media[i].fileSize))
        throw Error('Saved media unavailable');
      blobs = value.blobs;
    }
    const ownedUrls: string[] = [];
    const release = () => { for (const url of ownedUrls.splice(0)) urls.revokeObjectURL(url); };
    try {
      const media = record.media.map((item, index) => {
        check(riderId, lease);
        const uri = urls.createObjectURL(blobs[index]);
        ownedUrls.push(uri);
        return { ...item, uri };
      });
      check(riderId, lease);
      return { ...record.text, media, paidContent: record.paidContent, release };
    } catch (error) { release(); throw error; }
  }


  async function deleteMediaDraft(riderId: string, lease = cache.localLease(riderId)): Promise<void> {
    check(riderId, lease);
    await store.remove(accountTextDraftKey(riderId));
    check(riderId, lease);
  }

  async function forgetDeletedMediaDraft(riderId: string, additionalKeys: readonly string[]): Promise<void> {
    const key = accountTextDraftKey(riderId);
    const results = await Promise.allSettled([
      cache.forgetLocalAccount(riderId, additionalKeys),
      store.remove(key),
    ]);
    if (results.some(result => result.status === 'rejected')) throw Error('Local draft cleanup incomplete');
  }
  return { writeMediaDraft, readMediaDraft, deleteMediaDraft, forgetDeletedMediaDraft };
}
