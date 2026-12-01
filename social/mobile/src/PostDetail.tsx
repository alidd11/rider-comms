import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { AccountApiError } from './authClient';
import type { RiderAccountClient, RiderProfile, SocialPost } from './authClient';
import { LivePostCard } from './LiveFeed';
import type { PostAction } from './PostActions';
import { SettingsHeader } from './SocialSettings';
import { C, s } from './styles';

export function PostDetail({ id, client, riderId, isVisible, onBack, onOpenCreator, onOpenReel, onNotice, onRemoved }: {
  id: string; client: RiderAccountClient; riderId: string; isVisible: (post: SocialPost) => boolean; onBack: () => void;
  onOpenCreator: (id: string) => void; onOpenReel: (id: string) => void; onNotice: (message: string) => void;
  onRemoved: (id: string, author: string, why: PostAction) => void;
}) {
  const [content, setContent] = useState<{ post: SocialPost; profile?: RiderProfile } | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const post = await client.socialPost(id);
        const profile = await client.riderProfile(post.authorId).catch(() => undefined);
        if (active) { setContent({ post, profile }); setState('ready'); }
      } catch (error) {
        if (active) setState(error instanceof AccountApiError && [403, 404, 410].includes(error.status) ? 'unavailable' : 'error');
      }
    }
    void load();
    return () => { active = false; };
  }, [attempt, client, id]);
  return <View style={{ padding: 16, gap: 16 }}>
    <SettingsHeader title="Post" backLabel="Back from shared post" onBack={onBack}/>
    {state === 'loading' ? <ActivityIndicator accessibilityLabel="Loading shared post" color={C.accent}/> : null}
    {state === 'error' ? <View style={{ gap: 12 }}><Text style={s.body}>Couldn’t load this post.</Text>
      <Pressable accessibilityRole="button" style={s.ghost} onPress={() => { setState('loading'); setAttempt(value => value + 1); }}>
        <Text style={s.ghostText}>Try again</Text>
      </Pressable></View> : null}
    {state === 'unavailable' || (content && !isVisible(content.post)) ? <Text style={s.body}>This post is unavailable.</Text> : null}
    {state === 'ready' && content && isVisible(content.post) ? <LivePostCard post={content.post} profile={content.profile}
      mine={content.post.authorId === riderId} client={client} onOpenCreator={onOpenCreator} onOpenReel={onOpenReel}
      onNotice={onNotice} onStaleMedia={() => { setState('loading'); setAttempt(value => value + 1); }} onRemoved={(postId, why) => onRemoved(postId, content.post.authorId, why)}/> : null}
  </View>;
}
