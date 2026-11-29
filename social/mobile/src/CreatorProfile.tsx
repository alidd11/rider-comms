import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AccountApiError } from './authClient';
import type { RiderAccountClient, RiderProfile, SocialPost } from './authClient';
import { handleWithAt } from './identityDisplay';
import { SocialShareButton } from './SocialShareButton';
import { IdentityAvatar } from './IdentityAvatar';
import { LivePostCard, useLiveFeed } from './LiveFeed';
import { ProfileMediaGrid } from './ProfileMediaGrid';
import type { PostAction } from './PostActions';
import { C, s } from './styles';

type Props = {
  riderId: string;
  client: RiderAccountClient;
  blocked: boolean;
  followed: boolean;
  followEnabled: boolean;
  followPending: boolean;
  onBack: () => void;
  onToggleFollow: (profile: RiderProfile) => void;
  onOpenReel: (id: string) => void;
  isVisible: (post: SocialPost) => boolean;
  onRemoved: (postId: string, authorId: string, why: PostAction) => void;
  onNotice: (message: string) => void;
};

type ProfileState =
  | { status: 'loading' | 'unavailable' | 'error' }
  | { status: 'ready'; profile: RiderProfile };

export function CreatorProfile({ riderId, client, blocked, followed, followEnabled, followPending, onBack, onToggleFollow, ...posts }: Props) {
  const [state, setState] = useState<ProfileState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (blocked) return;
    let active = true;
    void client.riderProfile(riderId).then(profile => {
      if (active) setState({ status: 'ready', profile });
    }, error => {
      if (!active) return;
      const unavailable = error instanceof AccountApiError && [403, 404, 410].includes(error.status);
      setState({ status: unavailable ? 'unavailable' : 'error' });
    });
    return () => { active = false; };
  }, [attempt, blocked, client, riderId]);

  const profile = !blocked && state.status === 'ready' ? state.profile : null;
  const handle = handleWithAt(profile?.handle ?? '');
  const name = profile?.displayName || handle || 'Rider';

  return <View testID="creator-profile" style={{ paddingHorizontal: 16, paddingBottom: 24, gap: 14 }}>
    <Pressable accessibilityRole="button" accessibilityLabel="Back from rider profile" onPress={onBack}
      style={[s.row, { minHeight: 44, alignSelf: 'flex-start' }]}>
      <Ionicons name="chevron-back" size={22} color={C.ink}/>
      <Text style={s.ghostText}>Back</Text>
    </Pressable>
    {blocked || state.status === 'unavailable' ? <Text style={s.body}>This rider profile is unavailable.</Text>
      : state.status === 'loading' ? <ActivityIndicator accessibilityLabel="Loading rider profile" color={C.accent}/>
      : state.status === 'error' ? <View style={[s.card, s.pad, { gap: 12 }]}>
        <Text style={s.body}>Couldn’t load this rider profile.</Text>
        <Pressable accessibilityRole="button" style={s.ghost} onPress={() => {
          setState({ status: 'loading' });
          setAttempt(value => value + 1);
        }}><Text style={s.ghostText}>Try again</Text></Pressable>
      </View> : null}
    {profile ? <>
      <View style={[s.card, s.pad, { gap: 12 }]}>
        <View style={s.row}>
          <IdentityAvatar name={name} avatarId={profile.avatarId} size={60}/>
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={s.title}>{name}</Text>
            {handle ? <Text style={s.small}>{handle}</Text> : null}
          </View>
        </View>
        {profile.bio ? <Text style={s.body}>{profile.bio}</Text> : null}
        {followEnabled ? <Pressable accessibilityRole="button" accessibilityLabel={(followed ? 'Unfollow ' : 'Follow ') + (handle || name)}
          disabled={followPending} onPress={() => onToggleFollow(profile)}
          style={[followed ? s.ghost : s.cta, { alignSelf: 'flex-start', minHeight: 44, opacity: followPending ? 0.6 : 1 }]}>
          <Text style={followed ? s.ghostText : s.ctaText}>{followed ? 'Following' : 'Follow'}</Text>
        </Pressable> : null}
      </View>
      <SocialShareButton destination={{ kind: 'profile', id: profile.riderId }} label="Share rider profile"/>
      <CreatorPosts client={client} profile={profile} {...posts}/>
    </> : null}
  </View>;
}

function CreatorPosts({ client, profile, isVisible, onOpenReel, onRemoved, onNotice }:
  Pick<Props, 'client' | 'isVisible' | 'onOpenReel' | 'onRemoved' | 'onNotice'> & { profile: RiderProfile }) {
  const [tab, setTab] = useState<'Posts' | 'Reels'>('Posts');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const feed = useLiveFeed(client, { riderId: profile.riderId });
  const visible = feed.posts.filter(post => isVisible(post) && (tab === 'Posts' || post.kind === 'reel'));
  const target = tab === 'Posts' ? 'posts' : 'Reels';
  const selected = visible.find(post => post.id === selectedId);

  return <>
    <View accessibilityRole="tablist" accessibilityLabel="Rider profile content" style={s.row}>
      {(['Posts', 'Reels'] as const).map(item => <Pressable key={item} accessibilityRole="tab"
        accessibilityLabel={item + ' by this rider'} aria-selected={tab === item} onPress={() => { setTab(item); setSelectedId(null); }}
        style={[tab === item ? s.cta : s.ghost, { flex: 1, minHeight: 44 }]}>
        <Text style={tab === item ? s.ctaText : s.ghostText}>{item}</Text>
      </Pressable>)}
    </View>
    {feed.state === 'loading' ? <ActivityIndicator accessibilityLabel="Loading rider posts" color={C.accent}/> : null}
    {feed.state === 'error' ? <View style={[s.card, s.pad, { gap: 12 }]}>
      <Text style={s.body}>{feed.error}</Text>
      <Pressable accessibilityRole="button" onPress={feed.reload} style={s.ghost}>
        <Text style={s.ghostText}>Try loading posts again</Text>
      </Pressable>
    </View> : null}
    {feed.state === 'ready' && !visible.length ? <Text style={[s.muted, { textAlign: 'center', paddingVertical: 22 }]}>
      {feed.hasMore ? 'No ' + target + ' on this page.' : 'No ' + target + ' to show.'}
    </Text> : null}
    {visible.length ? <View style={{ marginHorizontal: -16 }}>
      {selected ? <>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to rider content grid" onPress={() => setSelectedId(null)}
          style={[s.row, { minHeight: 44, paddingHorizontal: 16 }]}>
          <Ionicons name="chevron-back" size={22} color={C.ink}/><Text style={s.body}>All content</Text>
        </Pressable>
        <LivePostCard key={selected.id} post={selected} profile={profile}
          mine={false} client={client} onOpenReel={onOpenReel} onStaleMedia={feed.refreshPost} onNotice={onNotice}
          onRemoved={(id, why) => { setSelectedId(null); onRemoved(id, selected.authorId, why); }}/>
      </> : <ProfileMediaGrid posts={visible} client={client} onOpen={setSelectedId} onStaleMedia={feed.refreshPost}/>}
    </View> : null}
    {!selected && feed.state === 'ready' && feed.hasMore ? <Pressable accessibilityRole="button" style={s.ghost} onPress={feed.loadMore}>
      <Text style={s.ghostText}>Load more posts</Text>
    </Pressable> : null}
  </>;
}
