import { localLease, assertLocalLease, readLocalRecord, writeLocalRecord, removeLocalRecord } from './socialLocalCache';
import { accountTextDraftKey } from './createDraftKey';
import { serializeLocalOperation, serializeLocalAccountCleanup } from './serializedLocalOperation';
import { deleteMediaDraft, readMediaDraft, writeMediaDraft, forgetDeletedMediaDraft } from './mediaDraftStorage';
import { localDemoKey } from './demoStorage';
import type { ComposerMedia } from './upload';
import type { MediaDraftInput, RestoredDraft } from './mediaDraftRecord';

/**
 * The composer and Settings must share the same write/delete queue.
 * Media bytes are stored separately in device files or IndexedDB, never AsyncStorage.
 */
export async function loadAccountTextDraft(riderId: string): Promise<string | null> {
  const key = accountTextDraftKey(riderId);
  const lease = localLease(riderId);
  let value: string | null = null;
  await serializeLocalOperation(key, async () => { value = await readLocalRecord(lease, key); });
  assertLocalLease(lease);
  return value;
}

export function saveAccountTextDraft(riderId: string, value: string): Promise<void> {
  const key = accountTextDraftKey(riderId);
  const lease = localLease(riderId);
  return serializeLocalOperation(key, () => writeLocalRecord(lease, key, value));
}

export function clearAccountTextDraft(riderId: string): Promise<void> {
  const key = accountTextDraftKey(riderId);
  const lease = localLease(riderId);
  return serializeLocalOperation(key, async () => {
    assertLocalLease(lease);
    const results = await Promise.allSettled([deleteMediaDraft(riderId, lease), removeLocalRecord(lease, key)]);
    if (results.some(result => result.status === 'rejected')) throw Error('Local draft cleanup incomplete');
  });
}

export async function loadAccountMediaDraft(riderId: string): Promise<RestoredDraft | null> {
  const lease = localLease(riderId);
  const restored: { draft: RestoredDraft | null } = { draft: null };
  try {
    await serializeLocalOperation(accountTextDraftKey(riderId), async () => { restored.draft = await readMediaDraft(riderId, lease); });
    assertLocalLease(lease);
    return restored.draft;
  } catch (error) {
    // The web service may have returned a blob URL just before revocation.
    restored.draft?.release?.();
    throw error;
  }
}

export async function saveAccountMediaDraft(riderId: string, draft: MediaDraftInput): Promise<ComposerMedia[]> {
  const key = accountTextDraftKey(riderId);
  const lease = localLease(riderId);
  let saved: ComposerMedia[] = [];
  await serializeLocalOperation(key, async () => {
    saved = await writeMediaDraft(riderId, draft, lease);
    assertLocalLease(lease);
    // The committed media draft takes precedence over legacy text. Failure
    // to remove the old text must not invalidate the newly committed files.
    await removeLocalRecord(lease, key).catch(() => {});
    assertLocalLease(lease);
  });
  assertLocalLease(lease);
  return saved;
}

/** Called only after server-confirmed account deletion and session revocation.
 * Both existing account queues drain before any credential-free cleanup. */
export function forgetDeletedAccountData(riderId: string): Promise<void> {
  const draftKey = accountTextDraftKey(riderId), demoKey = localDemoKey(riderId);
  return serializeLocalAccountCleanup(draftKey, demoKey,
    () => forgetDeletedMediaDraft(riderId, [draftKey, demoKey]));
}
