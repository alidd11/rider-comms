import AsyncStorage from '@react-native-async-storage/async-storage';
import { accountTextDraftKey } from './createDraftKey';
import { awaitLocalOperations, serializeLocalOperation } from './serializedLocalOperation';
import { deleteMediaDraft, readMediaDraft, writeMediaDraft } from './mediaDraftStorage';
import type { ComposerMedia } from './upload';
import type { MediaDraftInput, RestoredDraft } from './mediaDraftRecord';

/**
 * The composer and Settings must share the same write/delete queue.
 * Media bytes are stored separately in device files or IndexedDB, never AsyncStorage.
 */
export async function loadAccountTextDraft(riderId: string): Promise<string | null> {
  const key = accountTextDraftKey(riderId);
  await awaitLocalOperations(key);
  return AsyncStorage.getItem(key);
}

export function saveAccountTextDraft(riderId: string, value: string): Promise<void> {
  const key = accountTextDraftKey(riderId);
  return serializeLocalOperation(key, () => AsyncStorage.setItem(key, value));
}

export function clearAccountTextDraft(riderId: string): Promise<void> {
  const key = accountTextDraftKey(riderId);
  return serializeLocalOperation(key, async () => {
    const results = await Promise.allSettled([deleteMediaDraft(riderId), AsyncStorage.removeItem(key)]);
    if (results.some(result => result.status === 'rejected')) throw Error('Local draft cleanup incomplete');
  });
}

export async function loadAccountMediaDraft(riderId: string): Promise<RestoredDraft | null> {
  await awaitLocalOperations(accountTextDraftKey(riderId));
  return readMediaDraft(riderId);
}

export async function saveAccountMediaDraft(riderId: string, draft: MediaDraftInput): Promise<ComposerMedia[]> {
  const key = accountTextDraftKey(riderId);
  let saved: ComposerMedia[] = [];
  await serializeLocalOperation(key, async () => {
    saved = await writeMediaDraft(riderId, draft);
    // The committed media draft takes precedence over legacy text. Failure
    // to remove the old text must not invalidate the newly committed files.
    await AsyncStorage.removeItem(key).catch(() => {});
  });
  return saved;
}
