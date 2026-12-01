import { log } from './log.ts';
import type { SocialMediaService } from './socialMediaService.ts';
import { MediaScanUnavailableError } from './socialMediaScanner.ts';
import { processAndStoreSocialMedia } from './socialMediaIntake.ts';
import type { SocialUploadSessionStore } from './socialUploadSessionStore.ts';
import type { SocialPostMedia, SocialPostStore } from './socialPostStore.ts';

/** Internal orchestration only. No scheduler, endpoint or production enable.
 * Authorization must be provided by the trusted server caller, not request data.
 * Recheck the live session, entitlement, verified email and posting switch at
 * each checkpoint. Database registration independently checks account state
 * and the finalization lease.
 */
export async function finalizeSocialUpload(
  sessions: Pick<SocialUploadSessionStore, 'claimFinalization' | 'releaseFinalization' | 'stage' | 'assertFinalizationLease' | 'commitFinalization'>,
  posts: Pick<SocialPostStore, 'reserveMediaKeys'>,
  media: SocialMediaService,
  actor: string, id: string, authorize: () => Promise<void>,
): Promise<SocialPostMedia> {
  await authorize();
  if (!media.scan) throw new MediaScanUnavailableError();
  const claim = await sessions.claimFinalization(id, actor);
  if (claim.kind === 'completed') return claim.media;
  const checkpoint = async () => {
    await authorize();
    await sessions.assertFinalizationLease(id, actor, claim.token);
  };
  let input: Awaited<ReturnType<SocialUploadSessionStore['stage']>> | undefined;
  try {
    await checkpoint();
    input = await sessions.stage(id, actor, undefined, claim.token);
    const processed = await processAndStoreSocialMedia(media, actor, input.staged, input.mime, input.staged.bytes,
      keys => posts.reserveMediaKeys(keys), checkpoint);
    await checkpoint();
    return await sessions.commitFinalization(id, actor, claim.token, processed);
  } finally {
    // Never mask an already committed result or the original error with
    // cleanup failures. Lease expiry and the deletion outbox are fallbacks.
    if (input) await input.staged.cleanup().catch(() => log('warn', 'social_upload_stage_cleanup_failed'));
    await sessions.releaseFinalization(id, actor, claim.token).catch(() => log('warn', 'social_upload_lease_release_failed'));
  }
}
