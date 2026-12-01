import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FS from 'expo-file-system/legacy';
import { accountTextDraftKey } from './createDraftKey';
import { describeMedia, draftExtension, parseDraftRecord } from './mediaDraftRecord';
import type { DraftRecord, MediaDraftInput, RestoredDraft } from './mediaDraftRecord';
import type { ComposerMedia } from './upload';

const manifestKey = (riderId: string) => accountTextDraftKey(riderId) + '/media-v1';
function root(riderId: string) {
  accountTextDraftKey(riderId); // validates the path component
  if (!FS.documentDirectory) throw Error('Local draft storage unavailable');
  return FS.documentDirectory + 'social-drafts-v1/' + riderId + '/';
}
const safeGeneration = (value: unknown): value is string => typeof value === 'string' && /^\d{10,17}-[a-z0-9]{1,24}$/.test(value);
const fileUri = (dir: string, item: DraftRecord['media'][number], index: number) => dir + index + '.' + draftExtension(item);

async function cleanOtherGenerations(dir: string, keep: string) {
  const entries = await FS.readDirectoryAsync(dir);
  for (const name of entries) if (safeGeneration(name) && name !== keep)
    await FS.deleteAsync(dir + name, { idempotent: true });
}

export async function writeMediaDraft(riderId: string, draft: MediaDraftInput): Promise<ComposerMedia[]> {
  const base = root(riderId);
  const generation = Date.now() + '-' + Math.random().toString(36).slice(2);
  const dir = base + generation + '/';
  await FS.makeDirectoryAsync(dir, { intermediates: true });
  let committed = false;
  try {
    const { media, paidContent, ...text } = draft;
    const descriptors: DraftRecord['media'] = [];
    for (const [index, item] of media.entries()) {
      if (!/^(file|content):\/\//.test(item.uri)) throw Error('Only local media may be saved');
      const target = fileUri(dir, item, index);
      await FS.copyAsync({ from: item.uri, to: target });
      const info = await FS.getInfoAsync(target);
      if (!info.exists || info.isDirectory) throw Error('Draft file unavailable');
      descriptors.push(describeMedia(item, info.size));
    }
    const record = parseDraftRecord({ text, media: descriptors, paidContent });
    if (!record) throw Error('Invalid draft');
    await AsyncStorage.setItem(manifestKey(riderId), JSON.stringify({ generation, record }));
    committed = true;
    // Cleanup is best effort after the new manifest is durable. A failed
    // cleanup must never invalidate the newly saved draft.
    await cleanOtherGenerations(base, generation).catch(() => {});
    return record.media.map((item, index) => ({ ...item, uri: fileUri(dir, item, index) }));
  } finally {
    if (!committed) await FS.deleteAsync(dir, { idempotent: true }).catch(() => {});
  }
}

export async function readMediaDraft(riderId: string): Promise<RestoredDraft | null> {
  const raw = await AsyncStorage.getItem(manifestKey(riderId));
  if (!raw) return null;
  const parsed = JSON.parse(raw) as { generation?: unknown; record?: unknown };
  const record = parseDraftRecord(parsed.record);
  if (!safeGeneration(parsed.generation) || !record) throw Error('Invalid saved draft');
  const dir = root(riderId) + parsed.generation + '/';
  const media: ComposerMedia[] = [];
  for (const [index, item] of record.media.entries()) {
    const uri = fileUri(dir, item, index);
    const info = await FS.getInfoAsync(uri);
    if (!info.exists || info.isDirectory || info.size !== item.fileSize) throw Error('Saved media unavailable');
    media.push({ ...item, uri });
  }
  return { ...record.text, media, paidContent: record.paidContent };
}

export async function deleteMediaDraft(riderId: string): Promise<void> {
  await FS.deleteAsync(root(riderId), { idempotent: true });
  await AsyncStorage.removeItem(manifestKey(riderId));
}
