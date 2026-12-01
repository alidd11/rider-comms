import { parseTextDraft, validateDraft, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from './upload.ts';
import type { ComposerMedia, ComposerDraft } from './upload.ts';

export type MediaDescriptor = Omit<ComposerMedia, 'uri'>;
export type MediaDraftInput = ComposerDraft & { paidContent?: boolean };
export type DraftRecord = { text: Omit<ComposerDraft, 'media'>; media: MediaDescriptor[]; paidContent: boolean };
export type RestoredDraft = MediaDraftInput & { release?: () => void };

export function describeMedia(item: ComposerMedia, size: number): MediaDescriptor {
  if (!Number.isSafeInteger(size) || size <= 0 || size > (item.kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES))
    throw Error('Draft media exceeds its size limit');
  // Explicit fields only: never persist a remote URL, picker object or token.
  return { id: item.id, kind: item.kind, fileName: item.fileName, mimeType: item.mimeType,
    fileSize: size, width: item.width, height: item.height, durationMs: item.durationMs };
}

export function parseDraftRecord(value: unknown): DraftRecord | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<DraftRecord>;
  const text = parseTextDraft(record.text);
  if (record.paidContent !== undefined && typeof record.paidContent !== 'boolean') return null;
  if (!text || !Array.isArray(record.media) || record.media.length > 6 || !record.media.length) return null;
  const descriptors: MediaDescriptor[] = [];
  for (const item of record.media) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) ||
        typeof item.fileName !== 'string' || item.fileName.length > 255 || !item.fileName ||
        (item.kind !== 'image' && item.kind !== 'video') ||
        (item.mimeType !== undefined && typeof item.mimeType !== 'string') ||
        typeof item.fileSize !== 'number') return null;
    for (const number of [item.width, item.height, item.durationMs])
      if (number !== undefined && (typeof number !== 'number' || !Number.isFinite(number) || number < 0)) return null;
    try { descriptors.push(describeMedia({ ...item, uri: 'local-draft' }, item.fileSize)); }
    catch { return null; }
  }
  if (!validateDraft({ ...text, media: descriptors.map(item => ({ ...item, uri: 'local-draft' })) }).ok) return null;
  return { text, media: descriptors, paidContent: record.paidContent === true };
}

export function draftExtension(item: MediaDescriptor): string {
  const ext = /\.([a-z0-9]{2,5})$/i.exec(item.fileName)?.[1]?.toLowerCase();
  return ext && ['jpg','jpeg','png','webp','heic','heif','mp4','mov','m4v','webm','qt'].includes(ext)
    ? ext : item.kind === 'video' ? 'mp4' : 'jpg';
}
