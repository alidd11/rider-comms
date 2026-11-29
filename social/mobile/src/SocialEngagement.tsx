import React, { createContext, useContext, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { accountErrorMessage } from './authClient';
import type { RiderAccountClient, SocialPost } from './authClient';
import { C, s } from './styles';

export type Engagement = { liked: boolean; saved: boolean; likes: number };
const EMPTY: Engagement = { liked: false, saved: false, likes: 0 };
type Kind = 'like' | 'save';
type Context = {
  values: ReadonlyMap<string, Engagement>;
  pending: ReadonlySet<string>;
  revision: number;
  change: (id: string, kind: Kind, current: Engagement, onNotice: (message: string) => void) => Promise<void>;
};
const EngagementContext = createContext<Context | null>(null);

export function SocialEngagementProvider({ client, children }: { client: RiderAccountClient; children: React.ReactNode }) {
  const [values, setValues] = useState<ReadonlyMap<string, Engagement>>(() => new Map());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [revision, setRevision] = useState(0);
  const inFlight = useRef(new Set<string>());

  async function change(id: string, kind: Kind, current: Engagement, onNotice: (message: string) => void) {
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setPending(new Set(inFlight.current));
    try {
      await client.setPostReaction(id, kind, !(kind === 'like' ? current.liked : current.saved));
      const fresh = await client.socialPost(id);
      if (fresh.engagement) setValues(previous => new Map(previous).set(id, fresh.engagement!));
      setRevision(value => value + 1);
    } catch (error) {
      onNotice(accountErrorMessage(error));
    } finally {
      inFlight.current.delete(id);
      setPending(new Set(inFlight.current));
    }
  }
  return <EngagementContext.Provider value={{ values, pending, revision, change }}>{children}</EngagementContext.Provider>;
}

export function usePostEngagement(id: string, initial?: Engagement) {
  const context = useContext(EngagementContext);
  return {
    value: context?.values.get(id) ?? initial ?? EMPTY,
    pending: context?.pending.has(id) ?? false,
    revision: context?.revision ?? 0,
    change: (kind: Kind, onNotice: (message: string) => void) =>
      context?.change(id, kind, context.values.get(id) ?? initial ?? EMPTY, onNotice),
  };
}

export function SocialReactionButton({ id, kind, initial, reel = false, onNotice }: {
  id: string; kind: Kind; initial?: Engagement; reel?: boolean; onNotice: (message: string) => void;
}) {
  const { value, pending, change } = usePostEngagement(id, initial);
  const active = kind === 'like' ? value.liked : value.saved;
  const icon = kind === 'like' ? active ? 'heart' : 'heart-outline' : active ? 'bookmark' : 'bookmark-outline';
  const label = (kind === 'like' ? 'Like ' : 'Save ') + (reel ? 'Reel ' : 'post ') + id;
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ selected: active, disabled: pending }} aria-pressed={active} disabled={pending}
    onPress={() => void change(kind, onNotice)} style={{
      minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center',
      opacity: pending ? 0.5 : 1, gap: 3,
    }}>
    <Ionicons name={icon} size={reel ? 28 : 23} color={active ? C.accent : reel ? '#FFFFFF' : C.ink}/>
    {kind === 'like' && value.likes > 0 ? <Text style={{ color: reel ? '#FFFFFF' : C.ink, fontSize: 11 }}>
      {value.likes}
    </Text> : null}
  </Pressable>;
}

export function PostReactionRow({ post, onNotice }: { post: SocialPost; onNotice: (message: string) => void }) {
  return <View style={[s.row, { paddingHorizontal: 12 }]}>
    <SocialReactionButton id={post.id} kind="like" initial={post.engagement} onNotice={onNotice}/>
    <SocialReactionButton id={post.id} kind="save" initial={post.engagement} onNotice={onNotice}/>
  </View>;
}
