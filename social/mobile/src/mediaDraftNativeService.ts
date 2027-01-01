import { accountTextDraftKey } from './createDraftKey.ts';
import { describeMedia, draftExtension, parseDraftRecord } from './mediaDraftRecord.ts';
import type { DraftRecord, MediaDraftInput, RestoredDraft } from './mediaDraftRecord.ts';
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, type ComposerMedia } from './upload.ts';
import type { DraftProtection } from './mediaDraftProtection.ts';
import type { SocialLocalLease } from './socialLocalCache';

import { mediaManifestKey as manifestKey } from './socialCacheKeys.ts';
// The iOS adapter supplies device file protection for app-owned media.
// Android retains its existing scoped local files; metadata uses the shared vault.
type Files = Pick<typeof import('expo-file-system/legacy'), 'documentDirectory' | 'readDirectoryAsync' | 'deleteAsync' | 'makeDirectoryAsync' | 'copyAsync' | 'getInfoAsync'>;
type Cache = Pick<typeof import('./socialLocalCache'), 'localLease' | 'assertLocalLease' | 'readLocalRecord' | 'writeLocalRecord' | 'removeLocalRecord' | 'forgetLocalAccount'>;
export function createNativeMediaDraftStorage(FS: Files, cache: Cache, protection?: DraftProtection) {
  const { localLease, assertLocalLease, readLocalRecord, writeLocalRecord, removeLocalRecord, forgetLocalAccount } = cache;
  function root(riderId: string) {
    accountTextDraftKey(riderId); // validates the path component
    if (!FS.documentDirectory) throw Error('Local draft storage unavailable');
    return FS.documentDirectory + 'social-drafts-v1/' + riderId + '/';
  }
  const safeGeneration = (value: unknown): value is string => typeof value === 'string' && /^\d{10,17}-[a-z0-9]{1,24}$/.test(value);
  const fileName = (item: DraftRecord['media'][number], index: number) => index + '.' + draftExtension(item);
  const fileUri = (dir: string, item: DraftRecord['media'][number], index: number) => dir + fileName(item, index);

  async function cleanOtherGenerations(dir: string, keep: string, lease: SocialLocalLease) {
    const entries = await FS.readDirectoryAsync(dir);
    for (const name of entries) if (safeGeneration(name) && name !== keep) {
      assertLocalLease(lease);
      await FS.deleteAsync(dir + name, { idempotent: true });
    }
  }

  async function writeMediaDraft(riderId: string, draft: MediaDraftInput, lease = localLease(riderId)): Promise<ComposerMedia[]> {
    assertLocalLease(lease);
    if (lease.account !== riderId) throw Error('Private cache unavailable');
    const base = root(riderId);
    const generation = Date.now() + '-' + Math.random().toString(36).slice(2);
    const dir = base + generation + '/';
    if (protection) await protection.prepareGeneration(riderId, generation);
    else await FS.makeDirectoryAsync(dir, { intermediates: true });
    let commitAttempted = false;
    try {
      const { media, paidContent, ...text } = draft;
      const descriptors: DraftRecord['media'] = [];
      for (const [index, item] of media.entries()) {
        assertLocalLease(lease);
        if (!/^(file|content):\/\//.test(item.uri)) throw Error('Only local media may be saved');
        const target = fileUri(dir, item, index);
        if (protection) await protection.copyProtected(riderId, generation, fileName(item, index), item.uri,
          item.kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES);
        else await FS.copyAsync({ from: item.uri, to: target });
        assertLocalLease(lease);
        const info = await FS.getInfoAsync(target);
        if (!info.exists || info.isDirectory) throw Error('Draft file unavailable');
        descriptors.push(describeMedia(item, info.size));
      }
      const record = parseDraftRecord({ text, media: descriptors, paidContent });
      if (!record) throw Error('Invalid draft');
      assertLocalLease(lease);
      // A revoke during the storage commit may make its outcome uncertain. Keep
      // the staged bytes rather than leave a committed manifest dangling.
      commitAttempted = true;
      await writeLocalRecord(lease, manifestKey(riderId), JSON.stringify({ generation, record }));
      assertLocalLease(lease);
      // Cleanup is best effort after the new manifest is durable. A failed
      // cleanup must never invalidate the newly saved draft.
      await cleanOtherGenerations(base, generation, lease).catch(() => {});
      assertLocalLease(lease);
      return record.media.map((item, index) => ({ ...item, uri: fileUri(dir, item, index) }));
    } finally {
      if (!commitAttempted) await FS.deleteAsync(dir, { idempotent: true }).catch(() => {});
    }
  }

  async function readMediaDraft(riderId: string, lease = localLease(riderId)): Promise<RestoredDraft | null> {
    assertLocalLease(lease);
    if (lease.account !== riderId) throw Error('Private cache unavailable');
    const raw = await readLocalRecord(lease, manifestKey(riderId));
    assertLocalLease(lease);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as { generation?: unknown; record?: unknown };
    const record = parseDraftRecord(parsed.record);
    if (!safeGeneration(parsed.generation) || !record) throw Error('Invalid saved draft');
    const dir = root(riderId) + parsed.generation + '/';
    const media: ComposerMedia[] = [];
    for (const [index, item] of record.media.entries()) {
      assertLocalLease(lease);
      const uri = fileUri(dir, item, index);
      if (protection) await protection.protectExisting(riderId, parsed.generation, fileName(item, index));
      assertLocalLease(lease);
      const info = await FS.getInfoAsync(uri);
      assertLocalLease(lease);
      if (!info.exists || info.isDirectory || info.size !== item.fileSize) throw Error('Saved media unavailable');
      media.push({ ...item, uri });
    }
    return { ...record.text, media, paidContent: record.paidContent };
  }

  async function deleteMediaDraft(riderId: string, lease = localLease(riderId)): Promise<void> {
    assertLocalLease(lease);
    if (lease.account !== riderId) throw Error('Private cache unavailable');
    await FS.deleteAsync(root(riderId), { idempotent: true });
    assertLocalLease(lease);
    await removeLocalRecord(lease, manifestKey(riderId));
  }

  /** Only after the server has confirmed account deletion. The auth client has
   * already revoked the device session; do not reactivate it to delete data. */
  async function forgetDeletedMediaDraft(riderId: string, additionalKeys: readonly string[]): Promise<void> {
    const results = await Promise.allSettled([
      forgetLocalAccount(riderId, [manifestKey(riderId), ...additionalKeys]),
      FS.deleteAsync(root(riderId), { idempotent: true }),
    ]);
    if (results.some(result => result.status === 'rejected')) throw Error('Local draft cleanup incomplete');
  }

  return { writeMediaDraft, readMediaDraft, deleteMediaDraft, forgetDeletedMediaDraft };
}
