import type { RiderAccountClient, SocialPost } from './authClient';
import type { ComposerDraft, ComposerMedia } from './upload';
import { combinedCaption, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, validateDraft } from './upload.ts';

/** A file ready to send: its bytes and the type the server checks them against. */
export interface Uploadable { body: Blob; type: string; release?: () => Promise<void> }

export type PrepareMedia = (item: ComposerMedia) => Promise<Uploadable>;

export class PublishError extends Error {
  constructor(message: string) { super(message); this.name = 'PublishError'; }
}

const VIDEO_TYPES: Record<string, string> = { mov: 'video/quicktime', qt: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm' };

/** The type to declare for a video: what the picker said, the file's own, or its extension. */
export function videoTypeFor(item: Pick<ComposerMedia, 'mimeType' | 'fileName' | 'uri'>, blobType = ''): string {
  for (const candidate of [item.mimeType, blobType]) {
    const type = candidate?.toLowerCase().split(';')[0].trim();
    if (type && Object.values(VIDEO_TYPES).includes(type)) return type;
    if (type === 'video/x-m4v') return 'video/mp4';
  }
  const extension = /\.([a-z0-9]+)(?:$|[?#])/i.exec(item.fileName || item.uri)?.[1]?.toLowerCase() ?? '';
  return VIDEO_TYPES[extension] ?? 'video/mp4';
}

/** Which of a draft's formats can be posted, and why not otherwise. */
export function publishableKind(draft: Pick<ComposerDraft, 'mode' | 'media'>): { kind: 'photo' | 'reel' } | { error: string } {
  if (draft.mode === 'Story') return { error: 'Stories aren’t live yet. Post it as a photo post or a Reel.' };
  if (draft.mode === 'Reel') {
    return draft.media.length === 1 && draft.media[0]?.kind === 'video'
      ? { kind: 'reel' } : { error: 'A Reel is one video.' };
  }
  if (draft.media.some((item) => item.kind === 'video')) return { error: 'Posts are photos. Share a video as a Reel.' };
  return draft.media.length >= 1 && draft.media.length <= 6 ? { kind: 'photo' } : { error: 'A post is 1 to 6 photos.' };
}

export function postCaption(draft: Pick<ComposerDraft, 'title' | 'caption'>): string {
  return combinedCaption(draft);
}

/** Account-composer scoped retry state. No file bytes or tokens are persisted here. */
export type PublishAttempt = {
  uploaded: Map<string, string>;
  finalSignature: string | null;
  busy: boolean;
};
export type PublicationProgress = { phase: 'preparing' | 'uploading' | 'publishing'; completed: number; total: number };
export type PublicationControl = { signal?: AbortSignal; onStage?: (progress: PublicationProgress) => void;
  /** A lease captured for the originating composer account. */
  isCurrent?: () => boolean };

export function createPublishAttempt(): PublishAttempt {
  return { uploaded: new Map(), finalSignature: null, busy: false };
}
const mediaKey = (item: ComposerMedia) => JSON.stringify([item.id, item.uri, item.kind, item.fileName, item.mimeType, item.fileSize, item.width, item.height, item.durationMs]);
function validatePrepared(file: Uploadable, item: ComposerMedia) {
  const allowed = item.kind === 'image' ? ['image/jpeg', 'image/png', 'image/webp'] : Object.values(VIDEO_TYPES);
  if (!allowed.includes(file.type)) throw new PublishError('That file type can’t be posted.');
  if (!Number.isSafeInteger(file.body.size) || file.body.size <= 0 || file.body.size > (item.kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES))
    throw new PublishError('The prepared file is empty or too large to post.');
}

/**
 * Uploads each photo or the video in turn (the server re-encodes them and
 * removes location data), then creates the post. Progress is reported in
 * words for the composer's status line.
 */
export async function publishDraft(
  client: Pick<RiderAccountClient, 'uploadSocialMedia' | 'createSocialPost'>,
  draft: ComposerDraft,
  prepare: PrepareMedia,
  onProgress: (message: string) => void = () => {},
  attempt: PublishAttempt = createPublishAttempt(),
  control: PublicationControl = {},
): Promise<SocialPost> {
  if (attempt.busy) throw new PublishError('A publication is already in progress.');
  const target = publishableKind(draft);
  if ('error' in target) throw new PublishError(target.error);
  const validated = validateDraft(draft);
  if (!validated.ok) throw new PublishError(validated.error);
  const caption = postCaption(draft);
  const keys = draft.media.map(mediaKey);
  const signature = JSON.stringify([target.kind, caption, keys]);
  if (attempt.finalSignature !== null && attempt.finalSignature !== signature)
    throw new PublishError('Your previous publication may have succeeded. Restore the original caption and media to check it before making changes.');
  const checkSession = () => {
    if (control.isCurrent && !control.isCurrent()) throw new PublishError('Your account session changed. This draft was not sent to the new account.');
  };
  const checkCancelled = () => {
    checkSession();
    if (control.signal?.aborted) throw new PublishError('Upload cancelled. Your selected media is still here.');
  };
  const stage = (phase: PublicationProgress['phase'], completed: number) =>
    control.onStage?.({ phase, completed, total: draft.media.length });
  checkCancelled();
  attempt.busy = true;
  try {
    const ids: string[] = [];
    // Remove obsolete selections; changed files are not accidentally reused.
    for (const key of attempt.uploaded.keys()) if (!keys.includes(key)) attempt.uploaded.delete(key);
    for (const [index, item] of draft.media.entries()) {
      checkCancelled();
      const key = keys[index];
      const existing = attempt.uploaded.get(key);
      if (existing) { ids.push(existing); stage('preparing', ids.length); continue; }
      stage('preparing', ids.length);
      onProgress(item.kind === 'video'
        ? 'Uploading your video. Longer videos take a minute to process…'
        : draft.media.length > 1 ? `Uploading photo ${index + 1} of ${draft.media.length}…` : 'Uploading your photo…');
      const file = await prepare(item);
      try {
        checkCancelled();
        validatePrepared(file, item);
        stage('uploading', ids.length);
        checkCancelled();
        const uploaded = await client.uploadSocialMedia(file.body, file.type, control.signal);
        // Keep a confirmed upload for explicit cancellation retries, but do
        // not inject old-account media IDs into a superseded composer.
        checkSession();
        attempt.uploaded.set(key, uploaded.id);
        ids.push(uploaded.id);
        stage('uploading', ids.length);
        checkCancelled();
      } finally {
        // A cleanup error must not turn a confirmed upload into a retry.
        await file.release?.().catch(() => {});
      }
    }
    checkCancelled();
    // Publication may already have committed once this request is sent. Never
    // offer cancellation or abort the final request; rely on exact replay.
    stage('publishing', ids.length);
    onProgress('Posting…');
    checkCancelled();
    attempt.finalSignature = signature;
    try {
      const result = await client.createSocialPost(target.kind, caption, ids);
      checkSession();
      attempt.uploaded.clear();
      attempt.finalSignature = null;
      return result;
    } catch (error) {
      // A confirmed missing/expired upload requires deliberate retry; never
      // automatically re-upload after an ambiguous network/server failure.
      const detail = error as { status?: number; code?: string } | null;
      if (detail?.status === 404 && detail.code === 'media_not_found') {
        attempt.uploaded.clear();
        attempt.finalSignature = null;
        throw new PublishError('The saved uploads are no longer available. Check your profile, then retry to upload again.');
      }
      if (typeof detail?.status === 'number' && detail.status >= 400 && detail.status < 500 && detail.code !== 'session_changed')
        attempt.finalSignature = null;
      throw error;
    }
  } catch (error) {
    if (control.signal?.aborted && attempt.finalSignature === null) checkCancelled();
    throw error;
  } finally { attempt.busy = false; }
}
