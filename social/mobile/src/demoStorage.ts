import { localLease, assertLocalLease, readLocalRecord, writeLocalRecord, removeLocalRecord } from './socialLocalCache';
import { DEFAULT_PROFILE, parsePreviewState } from './garage';
import type { PreviewState } from './garage';
import { isSafeRiderStorageId } from './createDraftKey';
import { serializeLocalOperation } from './serializedLocalOperation';

/** Device-only profile and garage notes are never shared with the backend.
 * Each Rider Comms account gets a separate storage key. Clearing data waits
 * for all pending writes to finish so an old save cannot recreate deleted data.
 */
export function localDemoKey(riderId: string): string {
  if (!isSafeRiderStorageId(riderId)) throw Error('Invalid Rider Comms account identifier');
  return '@rider-comms/social-demo/v2/' + riderId;
}
export async function loadLocalDemo(riderId: string): Promise<PreviewState> {
  try {
    const key = localDemoKey(riderId);
    const lease = localLease(riderId);
    let raw: string | null = null;
    await serializeLocalOperation(key, async () => { raw = await readLocalRecord(lease, key); });
    assertLocalLease(lease);
    return parsePreviewState(raw ? JSON.parse(raw) as unknown : null, new Date().getFullYear());
  } catch {
    return { profile: DEFAULT_PROFILE, garage: [] };
  }
}
export async function saveLocalDemo(riderId: string, state: PreviewState): Promise<void> {
  const key = localDemoKey(riderId);
  const lease = localLease(riderId);
  const snapshot = JSON.stringify(state);
  await serializeLocalOperation(key, () => writeLocalRecord(lease, key, snapshot));
}
export async function clearLocalDemo(riderId: string): Promise<void> {
  const key = localDemoKey(riderId);
  const lease = localLease(riderId);
  await serializeLocalOperation(key, () => removeLocalRecord(lease, key));
}
