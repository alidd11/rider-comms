import { readFile } from 'node:fs/promises';
import { noteContentCheck } from './providerHealth.ts';
import { log } from './log.ts';
import { matchesSocialMediaSignature, validateSocialMediaIntent } from './socialMediaPolicy.ts';
import type { SocialMediaMime } from './socialMediaPolicy.ts';
import type { StagedUpload, VideoContainer } from './socialMediaProcessor.ts';
import type { SocialMediaService } from './socialMediaService.ts';
import { MediaScanUnavailableError } from './socialMediaScanner.ts';
import { createProcessedObjectKey } from './socialPrivateObjectTransport.ts';
import type { NewSocialMedia } from './socialPostStore.ts';

export class SocialMediaIntakeError extends Error {
  readonly code: 'invalid_media_type' | 'media_rejected';
  constructor(code: SocialMediaIntakeError['code']) { super(code); this.code = code; }
}
const VIDEO_CONTAINERS: Partial<Record<SocialMediaMime, VideoContainer>> = {
  'video/mp4': 'mov', 'video/quicktime': 'mov', 'video/webm': 'matroska',
};

async function scan(service: SocialMediaService, images: Buffer[], riderId: string): Promise<void> {
  if (!service.scan) throw new MediaScanUnavailableError();
  let verdict;
  try { verdict = await service.scan(images); }
  catch (error) {
    if (error instanceof MediaScanUnavailableError) noteContentCheck('unavailable');
    throw error;
  }
  noteContentCheck(verdict);
  if (verdict === 'allowed') return;
  log('info', 'social_media_rejected', { riderId });
  throw new SocialMediaIntakeError('media_rejected');
}

/** The only intake path for both full-file and resumable uploads.
 * Original bytes stay private. Processed keys are reserved BEFORE writes
 * so abandoned or partially written objects are deleted by the outbox.
 * Callers must authorize, register media and clean their staged file.
 */
export async function processAndStoreSocialMedia(
  service: SocialMediaService, actor: string, staged: StagedUpload, mime: SocialMediaMime,
  declaredBytes: number, reserve: (keys: readonly string[]) => Promise<void>,
  beforeWrite: () => Promise<void> = async () => {},
): Promise<NewSocialMedia> {
  const intent = validateSocialMediaIntent(mime, declaredBytes);
  if (!intent.ok || staged.bytes !== declaredBytes || !matchesSocialMediaSignature(mime, staged.header))
    throw new SocialMediaIntakeError('invalid_media_type');
  if (!service.scan) throw new MediaScanUnavailableError();
  const objectKey = createProcessedObjectKey(intent.kind === 'video' ? 'mp4' : 'jpg');
  if (intent.kind === 'image') {
    const image = await service.processImage(await readFile(staged.path));
    await scan(service, [image.bytes], actor);
    await beforeWrite();
    await reserve([objectKey]);
    await service.storage.putProcessed(objectKey, image.bytes, 'image/jpeg');
    return { kind: 'image', objectKey, posterKey: null, width: image.width, height: image.height,
      durationMs: null, bytes: image.bytes.length };
  }
  const video = await service.processVideo(staged.path, VIDEO_CONTAINERS[mime] ?? 'mov');
  await scan(service, [video.poster, ...video.frames], actor);
  await beforeWrite();
  const posterKey = createProcessedObjectKey('jpg');
  await reserve([objectKey, posterKey]);
  await service.storage.putProcessed(objectKey, video.bytes, 'video/mp4');
  await service.storage.putProcessed(posterKey, video.poster, 'image/jpeg');
  return { kind: 'video', objectKey, posterKey, width: video.width, height: video.height,
    durationMs: video.durationMs, bytes: video.bytes.length };
}
