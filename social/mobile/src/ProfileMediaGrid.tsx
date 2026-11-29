import React, { useRef } from 'react';
import { Image, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { RiderAccountClient, SocialPost } from './authClient';
import { C } from './styles';

/** Portrait thumbnails with accessible entry points to the complete post actions. */
export function ProfileMediaGrid({ posts, client, onOpen, onStaleMedia }: {
  posts: readonly SocialPost[];
  client: Pick<RiderAccountClient, 'socialMediaUrl'>;
  onOpen: (id: string) => void;
  onStaleMedia: (id: string) => void;
}) {
  const retried = useRef(new Set<string>());
  return <View testID="profile-media-grid" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
    {posts.map(post => {
      const first = post.media[0];
      const url = first && (post.kind === 'reel' ? first.posterUrl : first.url);
      return <Pressable key={post.id} testID={'profile-tile-' + post.id}
        accessibilityRole="button" accessibilityLabel={'Open ' + (post.kind === 'reel' ? 'Reel' : 'post') + ' ' + post.id + (post.caption ? ': ' + post.caption.slice(0, 80) : '')}
        onPress={() => onOpen(post.id)} style={{ width: '32.7%', aspectRatio: 3 / 4, backgroundColor: C.card, overflow: 'hidden' }}>
        {url ? <Image source={{ uri: client.socialMediaUrl(url) }} resizeMode="cover" style={{ width: '100%', height: '100%' }}
          onError={() => { if (!retried.current.has(post.id)) { retried.current.add(post.id); onStaleMedia(post.id); } }}
          onLoad={() => { retried.current.delete(post.id); }}/> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={post.kind === 'reel' ? 'play-circle-outline' : 'image-outline'} size={28} color={C.muted}/>
        </View>}
        {post.kind === 'reel' || post.media.length > 1 || post.hidden ? <View style={{ position: 'absolute', top: 6, right: 6, borderRadius: 6, backgroundColor: '#00000099', padding: 4 }}>
          <Ionicons name={post.hidden ? 'eye-off-outline' : post.kind === 'reel' ? 'play' : 'copy-outline'} color="#FFFFFF" size={17}/>
        </View> : null}
      </Pressable>;
    })}
  </View>;
}
