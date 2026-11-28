import { useEffect, useState } from 'react';
import { AccountApiError } from './authClient';
import type { RiderAccountClient } from './authClient';
import { reelPreviewFromPost } from './LiveFeed';
import type { ReelPreview } from './ReelsScreen';

type Lookup =
  | { status: 'ready'; reel: ReelPreview }
  | { status: 'unavailable' | 'error' };
type ReelClient = Pick<RiderAccountClient, 'riderProfile' | 'socialMediaUrl' | 'socialPost'>;

export function useOpenedReel(client: ReelClient, target: { id: string } | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ target: { id: string }; attempt: number; lookup: Lookup } | null>(null);

  useEffect(() => {
    if (!target) return;
    const postId = target.id;
    let active = true;
    function complete(lookup: Lookup) {
      if (active && target) setResult({ target, attempt, lookup });
    }

    // Always check the exact post against current visibility and get a fresh media URL.
    void client.socialPost(postId).then(async post => {
      if (!active) return;
      if (post.id !== postId || post.kind !== 'reel' || post.media[0]?.kind !== 'video' || !post.media[0].url) {
        complete({ status: 'unavailable' });
        return;
      }
      const profile = await client.riderProfile(post.authorId).catch(() => undefined);
      complete({ status: 'ready', reel: reelPreviewFromPost(post, profile, client) });
    }).catch(error => {
      const unavailable = error instanceof AccountApiError &&
        ([403, 404, 410].includes(error.status) || error.code === 'social_media_not_configured');
      complete({ status: unavailable ? 'unavailable' : 'error' });
    });
    return () => { active = false; };
  }, [attempt, client, target]);

  const lookup = result && result.target === target && result.attempt === attempt
    ? result.lookup : { status: 'loading' as const };
  return { lookup, retry: () => setAttempt(value => value + 1) };
}
