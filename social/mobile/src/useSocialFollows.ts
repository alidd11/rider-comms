import { useCallback, useEffect, useRef, useState } from 'react';
import { accountErrorMessage } from './authClient';
import type { RiderAccountClient, SharedFriend } from './authClient';

type Direction = 'following' | 'followers';
type FollowList = { riders: SharedFriend[]; status: 'loading' | 'ready' | 'error' };

function useFollowList(client: RiderAccountClient, enabled: boolean, direction: Direction) {
  const [list, setList] = useState<FollowList>({ riders: [], status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setList(current => ({ ...current, status: 'loading' }));
    async function load() {
      try {
        const riders: SharedFriend[] = [];
        let cursor: string | null = null;
        do {
          const page = await client.socialFollows(direction, cursor);
          if (!active) return;
          riders.push(...page.riders);
          cursor = page.nextCursor;
        } while (cursor);
        setList({ riders, status: 'ready' });
      } catch {
        if (active) setList(current => ({ ...current, status: 'error' }));
      }
    }
    void load();
    return () => { active = false; };
  }, [client, direction, enabled, attempt]);
  return { ...list, setList, retry: () => setAttempt(current => current + 1) };
}

export function useSocialFollows(client: RiderAccountClient, enabled: boolean) {
  const following = useFollowList(client, enabled, 'following');
  const followers = useFollowList(client, enabled, 'followers');
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const inFlight = useRef(new Set<string>());
  const [revision, setRevision] = useState(0);

  async function setFollow(rider: SharedFriend, next: boolean, onError: (message: string) => void) {
    if (!enabled || following.status !== 'ready' || inFlight.current.has(rider.riderId)) return;
    inFlight.current.add(rider.riderId);
    setPending(new Set(inFlight.current));
    try {
      await client.setSocialFollow(rider.riderId, next);
      following.setList(current => ({
        ...current,
        riders: next ? [rider, ...current.riders.filter(item => item.riderId !== rider.riderId)]
          : current.riders.filter(item => item.riderId !== rider.riderId),
      }));
      setRevision(current => current + 1);
    } catch (error) {
      onError(accountErrorMessage(error));
    } finally {
      inFlight.current.delete(rider.riderId);
      setPending(new Set(inFlight.current));
    }
  }

  const refreshFollowingFeed = useCallback(() => setRevision(current => current + 1), []);
  return { following, followers, pending, revision, setFollow, refreshFollowingFeed };
}
