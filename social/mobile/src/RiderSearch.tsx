import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { accountErrorMessage } from './authClient';
import type { RiderAccountClient, SharedFriend, SocialPost, RiderProfile } from './authClient';
import { LivePostCard } from './LiveFeed';
import type { PostAction } from './PostActions';
import { IdentityAvatar } from './IdentityAvatar';
import { handleWithAt } from './identityDisplay';
import { SettingsHeader } from './SocialSettings';
import { C, s } from './styles';

export function RiderSearch({ client, onBack, onOpen, riderId, onOpenReel, onNotice, onRemoved, isVisible }: {
  riderId: string; onOpenReel: (id: string) => void; onNotice: (message: string) => void;
  onRemoved: (id: string, authorId: string, why: PostAction) => void; isVisible: (post: SocialPost) => boolean;
  client: RiderAccountClient; onBack: () => void; onOpen: (id: string) => void;
}) {
  const [kind, setKind] = useState<'riders' | 'posts'>('riders');
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [profiles, setProfiles] = useState<Record<string, RiderProfile>>({});
  const [query, setQuery] = useState('');
  const [resultQuery, setResultQuery] = useState('');
  const [riders, setRiders] = useState<SharedFriend[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const pending = useRef(false);

  async function search(after: string | null = null) {
    const term = after ? resultQuery : query.trim();
    if (term.length < 3 || pending.current) return;
    const id = ++request.current;
    pending.current = true;
    setLoading(true);
    setError('');
    try {
      if (kind === 'riders') {
        const page = await client.findSocialRiders(term, after);
        if (request.current !== id) return;
        setRiders(previous => after ? [...previous, ...page.riders] : page.riders);
        setCursor(page.nextCursor);
      } else {
        const page = await client.findSocialPosts(term, after);
        const names = await client.riderProfiles([...new Set(page.posts.map(post => post.authorId))]).catch(() => ({}));
        if (request.current !== id) return;
        setPosts(previous => after ? [...previous, ...page.posts] : page.posts);
        setProfiles(previous => ({ ...previous, ...names }));
        setCursor(page.nextCursor);
      }
      setResultQuery(term);
    } catch (cause) {
      if (request.current === id) setError(accountErrorMessage(cause));
    } finally {
      if (request.current === id) { pending.current = false; setLoading(false); }
    }
  }
  function edit(value: string) {
    request.current++;
    pending.current = false;
    setLoading(false);
    setQuery(value);
    setRiders([]);
    setPosts([]);
    setProfiles({});
    setResultQuery('');
    setCursor(null);
    setError('');
  }

  return <View style={{ padding: 16, gap: 16 }} testID="rider-search">
    <SettingsHeader title="Search" backLabel="Back from rider search" onBack={onBack}/>
    <View accessibilityRole="tablist" accessibilityLabel="Search type" style={s.row}>
      {(['riders', 'posts'] as const).map(item => <Pressable key={item} accessibilityRole="tab"
        aria-selected={kind === item} accessibilityLabel={'Search ' + item}
        onPress={() => { edit(query); setKind(item); }} style={kind === item ? s.cta : s.ghost}>
        <Text style={kind === item ? s.ctaText : s.ghostText}>{item === 'riders' ? 'Riders' : 'Posts'}</Text>
      </Pressable>)}
    </View>
    <TextInput accessibilityLabel={kind === 'riders' ? 'Search rider name or username' : 'Search post captions'} value={query} onChangeText={edit}
      placeholder={kind === 'riders' ? 'Name or @username' : 'Search captions'} placeholderTextColor={C.muted} maxLength={40}
      returnKeyType="search" onSubmitEditing={() => void search()} autoCapitalize="none" style={s.input}/>
    <Pressable accessibilityRole="button" disabled={loading || query.trim().length < 3}
      style={[s.cta, { opacity: loading || query.trim().length < 3 ? 0.5 : 1 }]} onPress={() => void search()}>
      <Text style={s.ctaText}>{kind === 'riders' ? 'Search riders' : 'Search posts'}</Text>
    </Pressable>
    {loading ? <ActivityIndicator accessibilityLabel="Searching riders" color={C.accent}/> : null}
    {error ? <Text accessibilityRole="alert" style={s.body}>{error}</Text> : null}
    {!resultQuery && !loading ? <Text style={s.muted}>Enter at least 3 characters to search.{kind === 'riders' ? ' Only visible Social members are listed.' : ''}</Text> : null}
    {kind === 'riders' && resultQuery && !riders.length && !loading ? <Text style={s.muted}>No riders found.</Text> : null}
    {riders.map(person => <Pressable key={person.riderId} accessibilityRole="button"
      accessibilityLabel={'View profile for ' + handleWithAt(person.handle)} onPress={() => onOpen(person.riderId)}
      style={[s.row, { minHeight: 60 }]}>
      <IdentityAvatar name={person.displayName} avatarId={person.avatarId} size={44}/>
      <View style={{ flex: 1 }}><Text style={s.body}>{person.displayName}</Text><Text style={s.small}>{handleWithAt(person.handle)}</Text></View>
    </Pressable>)}
    {kind === 'posts' && resultQuery && !posts.filter(isVisible).length && !loading ? <Text style={s.muted}>No posts found.</Text> : null}
    {posts.filter(isVisible).map(post => <LivePostCard key={post.id} post={post} profile={profiles[post.authorId]}
      mine={post.authorId === riderId} client={client} onOpenReel={onOpenReel} onOpenCreator={onOpen}
      onNotice={onNotice} onRemoved={(id, why) => onRemoved(id, post.authorId, why)}/>)}
    {kind === 'posts' && cursor ? <Pressable accessibilityRole="button" disabled={loading} style={s.ghost} onPress={() => void search(cursor)}>
      <Text style={s.ghostText}>More posts</Text>
    </Pressable> : null}
  </View>;
}
