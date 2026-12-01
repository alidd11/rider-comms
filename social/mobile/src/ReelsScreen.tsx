import { SocialShareButton } from './SocialShareButton';
import { SocialReactionButton } from './SocialEngagement';
import type { Engagement } from './SocialEngagement';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, ImageBackground, Linking, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C as menuColors, CDark as C } from './styles';
import { PostActions } from './PostActions';
import type { PostAction, PostActionClient } from './PostActions';
import { BrandMark } from './BrandMark';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEvent } from 'expo';
import { socialFixturesEnabled } from './testFixtureMode';

export type ReelPreview = {
  id: string;
  authorId: string;
  handle: string;
  title: string;
  imageUrl: string;
  videoUrl?: string;
  hasAudio?: boolean;
  editorialPreview?: boolean;
  published?: boolean;
  engagement?: Engagement;
  clipSourceUrl?: string;
  clipCredit?: string;
  theme: string;
  category: 'CARS' | 'MOTORCYCLES' | 'CYCLING';
};

type ReelAction = 'share' | 'sound';

// Keep the image unobscured: caption legibility is provided by glyph shadows,
// not a translucent rectangle that darkens the bottom third of each Reel.
const reelTextShadow = {
  textShadowColor: 'rgba(0,0,0,0.8)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 5,
} as const;
type ReelFeed = { status: 'loading' | 'ready' | 'error'; hasMore: boolean; loadMore: () => void; retry: () => void };

type Props = {
  riderId: string;
  client: PostActionClient;
  onRemoved: (postId: string, authorId: string, why: PostAction) => void;
  onNotice: (message: string) => void;
  items: readonly ReelPreview[];
  followingItems: readonly ReelPreview[];
  initialReelId?: string | null;
  savedReels: ReadonlyMap<string, unknown>;
  onToggleSavedReel: (reel: ReelPreview) => void;
  followedAuthors: ReadonlySet<string>;
  onToggleFollow: (reel: ReelPreview) => void;
  followEnabled: boolean;
  pendingFollows: ReadonlySet<string>;
  followingFeed: ReelFeed;
  forYouFeed: ReelFeed;
  onOpenComments: (id: string, title: string) => void;
  onOpenCreator: (authorId: string) => void;
  onCreateReel: () => void;
  onBack?: () => void;
};

function ReelActionButton({
  icon, label, onPress, active = false,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  active?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={{ alignItems: 'center', gap: 4, minWidth: 43, minHeight: 46, justifyContent: 'center' }}>
    <Ionicons name={icon} size={27} color={active ? C.accent : '#F7F8F9'} style={reelTextShadow} />
  </Pressable>;
}

type PlaybackProps = { uri: string; poster: string; hasAudio: boolean; onRetry: () => void };

function ReelPlaybackControls({ isPlaying, failed, loading, muted, hasAudio, onToggle, onMute }: {
  isPlaying: boolean; failed: boolean; loading: boolean; muted: boolean; hasAudio: boolean;
  onToggle: () => void; onMute: () => void;
}) {
  return <>
    <Pressable accessibilityRole="button"
      accessibilityLabel={failed ? 'Retry Reel playback' : isPlaying ? 'Pause Reel' : 'Play Reel'}
      onPress={onToggle} style={{
        position: 'absolute', top: '25%', left: 50, right: 50, bottom: '28%',
        alignItems: 'center', justifyContent: 'center', gap: 8,
      }}>
      {failed ? <>
        <Ionicons name="refresh-circle" color="#FFFFFF" size={48} style={reelTextShadow}/>
        <Text style={[{ color: '#FFFFFF', fontWeight: '800' }, reelTextShadow]}>Can’t play this Reel. Tap to retry.</Text>
      </> : loading ? <ActivityIndicator accessibilityLabel="Loading Reel" color="#FFFFFF"/>
        : !isPlaying ? <Ionicons name="play-circle" color="#FFFFFF" size={52} style={reelTextShadow}/> : null}
    </Pressable>
    {hasAudio && !failed ? <Pressable accessibilityRole="button" accessibilityLabel={muted ? 'Unmute Reel' : 'Mute Reel'}
      onPress={onMute}
      style={{ position: 'absolute', right: 12, top: '21%', width: 44, height: 44,
        borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#00000080' }}>
      <Ionicons name={muted ? 'volume-mute-outline' : 'volume-high-outline'} color="#FFFFFF" size={22}/>
    </Pressable> : null}
  </>;
}

function NativeReelVideo({ uri, hasAudio, onRetry }: PlaybackProps) {
  const player = useVideoPlayer(uri, instance => {
    instance.loop = true;
    instance.muted = true;
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const { muted } = useEvent(player, 'mutedChange', { muted: player.muted });
  const [firstFrame, setFirstFrame] = useState(false);
  const wantsPlayback = useRef(true);
  useEffect(() => {
    const updatePlayback = (state: string | null) => {
      if ((state === 'active' || state === null) && wantsPlayback.current && player.status !== 'error') {
        player.play();
      } else {
        player.pause();
      }
    };
    updatePlayback(AppState.currentState ?? null);
    const subscription = AppState.addEventListener('change', updatePlayback);
    return () => {
      subscription.remove();
      player.pause();
    };
  }, [player]);
  const failed = status === 'error';
  return <>
    <VideoView player={player} style={{ flex: 1, opacity: firstFrame && !failed ? 1 : 0 }}
      contentFit="cover" nativeControls={false} surfaceType="textureView"
      onFirstFrameRender={() => setFirstFrame(true)}/>
    <ReelPlaybackControls isPlaying={isPlaying} failed={failed}
      loading={!firstFrame && status !== 'readyToPlay'} muted={muted} hasAudio={hasAudio}
      onToggle={() => {
        if (failed) { onRetry(); return; }
        wantsPlayback.current = !isPlaying;
        if (isPlaying) player.pause();
        else player.play();
      }}
      onMute={() => { player.muted = !player.muted; }}/>
  </>;
}

function WebReelVideo({ uri, poster, hasAudio, onRetry }: PlaybackProps) {
  const video = useRef<HTMLVideoElement>(null);
  const [isPlaying, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(true);
  const wantsPlayback = useRef(true);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const updatePlayback = () => {
      if (document.visibilityState === 'hidden') element.pause();
      else if (wantsPlayback.current && !element.error && element.paused) {
        void element.play().catch(() => setPlaying(false));
      }
    };
    document.addEventListener('visibilitychange', updatePlayback);
    return () => {
      document.removeEventListener('visibilitychange', updatePlayback);
      element.pause();
    };
  }, []);
  const togglePlayback = () => {
    if (failed) { onRetry(); return; }
    const element = video.current;
    if (!element) return;
    wantsPlayback.current = element.paused;
    if (element.paused) void element.play().catch(() => setPlaying(false));
    else element.pause();
  };
  return <>
    <video ref={video} src={uri} poster={poster || undefined} autoPlay muted={muted} loop playsInline
      onCanPlay={() => setReady(true)} onPlaying={event => {
        setReady(true);
        if (document.visibilityState === 'hidden') event.currentTarget.pause();
        else setPlaying(true);
      }}
      onPause={() => setPlaying(false)} onError={() => { setFailed(true); setPlaying(false); }}
      style={{ width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none', visibility: failed ? 'hidden' : 'visible' }}/>
    <ReelPlaybackControls isPlaying={isPlaying} failed={failed} loading={!ready} muted={muted}
      hasAudio={hasAudio} onToggle={togglePlayback}
      onMute={() => {
        const element = video.current;
        if (element) {
          element.muted = !element.muted;
          setMuted(element.muted);
        }
      }}/>
  </>;
}

function ActiveReelVideo({ uri, poster, hasAudio }: Omit<PlaybackProps, 'onRetry'>) {
  const [attempt, setAttempt] = useState(0);
  const Player = Platform.OS === 'web' ? WebReelVideo : NativeReelVideo;
  return <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }}>
    <Player key={attempt} uri={uri} poster={poster} hasAudio={hasAudio}
      onRetry={() => setAttempt(previous => previous + 1)}/>
  </View>;
}

export function ReelsScreen({ items, followingItems, initialReelId, savedReels, onToggleSavedReel,
  followedAuthors, onToggleFollow, followEnabled, pendingFollows, followingFeed, forYouFeed, onOpenComments, onOpenCreator, onCreateReel, onBack, riderId, client, onRemoved, onNotice }: Props) {
  const insets = useSafeAreaInsets();
  // The image intentionally extends behind the status bar, but controls do not.
  // For installed web PWAs the CSS env() inset is authoritative, not JS insets.
  const safeTop = Platform.OS === 'web' ? 0 : insets.top;
  const controlsTop = 13 + safeTop;
  const [height, setHeight] = useState(0);
  const [feedMode, setFeedMode] = useState<'forYou' | 'following'>('forYou');
  const activeItems = feedMode === 'forYou' ? items : followingItems;
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, items.findIndex(reel => reel.id === initialReelId)));
  // WebKit can emit scroll=0 before a saved video has been restored.
  // Ignore that initial event until we align the requested video.
  const initialScrollPending = useRef(Boolean(initialReelId));
  const [likes, setLikes] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [optionsReel, setOptionsReel] = useState<ReelPreview | null>(null);
  const scroller = useRef<ScrollViewInstance>(null);
  const lastPageHeight = useRef(0);

  useEffect(() => {
    if (!height || !activeItems.length) return;
    const safeIndex = Math.min(activeIndex, activeItems.length - 1);
    // WebKit can resize the available viewport after a PWA resume, orientation
    // change or keyboard dismissal. Pixel scroll offsets from the old page
    // height otherwise leave the reader between Reels or on the wrong item.
    if (lastPageHeight.current !== height || safeIndex !== activeIndex ||
        initialScrollPending.current) {
      lastPageHeight.current = height;
      if (safeIndex !== activeIndex) setActiveIndex(safeIndex);
      scroller.current?.scrollTo({ y: safeIndex * height, animated: false });
      initialScrollPending.current = false;
    }
  }, [activeIndex, height, activeItems.length, feedMode]);

  const toggle = useCallback((setter: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) => {
    setter(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const changeFeed = (next: 'forYou' | 'following') => {
    if (feedMode === next) return;
    setFeedMode(next);
    setActiveIndex(0);
    initialScrollPending.current = false;
    lastPageHeight.current = 0;
    setNotice(null);
  };
  const feedTabs = <View testID="reels-feed-tabs" accessibilityRole="tablist" accessibilityLabel="Reels feeds" style={{
    minHeight: 44, flexDirection: 'row', gap: 18, alignItems: 'center',
    justifyContent: 'center',
  }}>
    {([{mode:'forYou',label:'For you videos',text:'For you'},
       {mode:'following',label:'Following videos',text:'Following'}] as const).map(tab =>
      <Pressable key={tab.mode} accessibilityRole="tab" accessibilityLabel={tab.label}
        aria-selected={feedMode === tab.mode}
        onPress={() => changeFeed(tab.mode)} style={{
          minHeight: 44, justifyContent: 'center', paddingHorizontal: 2,
          alignItems: 'center',
        }}>
        <Text style={[{ fontSize: 16, fontWeight: feedMode === tab.mode ? '900' : '700',
          color: feedMode === tab.mode ? '#FFFFFF' : '#E1E5E7' }, reelTextShadow]}>
          {tab.text}
        </Text>
        <View style={{ position: 'absolute', bottom: 0, height: 2, width: 20, borderRadius: 1,
          backgroundColor: feedMode === tab.mode ? '#FFFFFF' : 'transparent' }}/>
      </Pressable>)}
  </View>;
  const moveTo = (index: number) => {
    const next = Math.max(0, Math.min(activeItems.length - 1, index));
    // Buttons should land on the next complete card immediately on web.
    // Touch gestures remain paginated and animated by the scroll view.
    scroller.current?.scrollTo({ y: next * height, animated: Platform.OS !== 'web' });
    setActiveIndex(next);
    setNotice(null);
  };

  const trackSwipe = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!height || initialScrollPending.current) return;
    const next = Math.min(activeItems.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.y / height)));
    if (next !== activeIndex) {
      setActiveIndex(next);
      setNotice(null);
    }
  };

  const explain = (action: ReelAction) => {
    if (action === 'sound') setNotice('This one is a photo, so there’s no sound.');
    if (action === 'share') setNotice('Sharing isn’t available yet.');
  };

  const feed = feedMode === 'following' ? followingFeed : forYouFeed;
  const feedLabel = feedMode === 'following' ? 'Following' : 'For you';
  const feedStatus = socialFixturesEnabled ? 'ready' : feed.status;
  const feedAction = feedStatus === 'error' ? feed.retry : feed.loadMore;
  const feedActionLabel = feedStatus === 'error' ? 'Retry ' + feedLabel : 'Load more Reels';

  if (!activeItems.length) {
    // A new account has no published videos. Give this full-screen route a
    // usable exit to Create instead of a nearly empty dark viewport.
    return <View key="empty" testID="reels-empty-state" style={{
      flex: 1, minHeight: 0, justifyContent: 'center', alignItems: 'center',
      backgroundColor: '#05070A', paddingHorizontal: 24, paddingVertical: 16, gap: 11,
      overflow: 'hidden',
    }}>
      {/* The same icon tile as the other empty screens. */}
      <View testID="reels-empty-studio-art" accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ width: 80, height: 80, borderRadius: 28, backgroundColor: C.card,
          alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
        <Ionicons name="play-circle-outline" size={36} color={C.accent}/>
      </View>
      <Text style={{ color: C.ink, fontWeight: '900', fontSize: 20,
        letterSpacing: -0.4, textAlign: 'center' }}>
        {feedStatus === 'loading' ? 'Loading ' + feedLabel + '…' : feedStatus === 'error' ? 'Couldn’t load ' + feedLabel
          : feedMode === 'following' ? 'No followed Reels yet' : 'No Reels yet'}
      </Text>
      <Text style={{ color: '#ABB6BE', fontSize: 14, textAlign: 'center',
        lineHeight: 21, maxWidth: 310 }}>
        {feedStatus === 'error' ? 'Check your connection and try again.'
          : feedMode === 'following' ? 'Reels from riders you follow will appear here.'
          : 'Reels riders share will appear here.'}
      </Text>
      <Pressable accessibilityRole="button"
        accessibilityLabel={feedStatus === 'error' ? feedActionLabel : feedMode === 'following' ? 'Explore For you Reels' : 'Create Reel'}
        onPress={feedStatus === 'error' ? feed.retry : feedMode === 'following' ? () => changeFeed('forYou') : onCreateReel}
        style={{ minHeight: 50, minWidth: 193, paddingHorizontal: 23,
          borderRadius: 999, backgroundColor: C.accent, alignItems: 'center',
          justifyContent: 'center', marginTop: 10, flexDirection: 'row', gap: 9 }}>
        <Ionicons name={feedMode === 'following' ? 'compass-outline' : 'add'} size={21} color={C.accentText}/>
        <Text style={{ color: C.accentText, fontWeight: '900', fontSize: 15 }}>
          {feedStatus === 'error' ? 'Try again' : feedMode === 'following' ? 'Explore For you' : 'Create a Reel'}
        </Text>
      </Pressable>
      <View pointerEvents="box-none" style={{
        position: 'absolute', left: 0, right: 0, top: controlsTop,
        alignItems: 'center',
      }}>{feedTabs}</View>
    </View>;
  }

  return (
    <View key="player" nativeID="social-reels-viewport" testID="reels-viewport"
      onLayout={event => {
        const next = Math.floor(event.nativeEvent.layout.height);
        if (next !== height && next > 0) setHeight(next);
      }}
      style={{ flex: 1, minHeight: 0, width: '100%', backgroundColor: '#020406', position: 'relative' }}>
      {height > 0 ? (
        <ScrollView key={feedMode} nativeID="social-reels-feed" testID="reels-swipe-feed"
          ref={scroller}
          style={{ flex: 1 }}
          pagingEnabled snapToInterval={height} decelerationRate="fast"
          showsVerticalScrollIndicator={false} bounces={false}
          scrollEventThrottle={16} onScroll={trackSwipe}>
          {activeItems.map((reel, index) => (
            <View key={reel.id} nativeID={'social-reel-panel-' + reel.id}
              testID={'reel-slide-' + index} style={{
                height, width: '100%', backgroundColor: reel.theme, position: 'relative', overflow: 'hidden',
              }}>
              <ImageBackground source={{ uri: reel.imageUrl }} resizeMode="cover"
                style={{ width: '100%', height: '100%', justifyContent: 'flex-end' }}>
                {reel.videoUrl && index === activeIndex ? <ActiveReelVideo key={reel.videoUrl} uri={reel.videoUrl} poster={reel.imageUrl} hasAudio={reel.hasAudio !== false}/> : null}
                <View testID={'reel-caption-' + reel.id}
                  style={{ position: 'absolute', left: 16, bottom: 18, right: 72, gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
                    {reel.editorialPreview ? <BrandMark size={36} ring/> : <View style={{
                      width: 36, height: 36, borderRadius: 18, backgroundColor: reel.theme,
                      borderColor: 'rgba(255,255,255,0.6)', borderWidth: 1,
                      alignItems: 'center', justifyContent: 'center',
                    }}>
                      <Ionicons name={reel.category === 'CYCLING' ? 'bicycle' : reel.category === 'CARS' ? 'car-sport' : 'speedometer'}
                        size={19} color={C.ink} />
                    </View>}
                    <Pressable accessibilityRole="button" accessibilityLabel={'View creator ' + reel.handle}
                      onPress={() => onOpenCreator(reel.authorId)}>
                      <Text style={[{ color: '#FFFFFF', fontSize: 15, fontWeight: '900' }, reelTextShadow]}>{reel.handle}</Text>
                    </Pressable>
                    {!reel.editorialPreview && reel.authorId !== riderId && followEnabled ? <Pressable accessibilityRole="button"
                      disabled={pendingFollows.has(reel.authorId)}
                      accessibilityLabel={(followedAuthors.has(reel.authorId) ? 'Unfollow ' : 'Follow ') + reel.handle}
                      onPress={() => onToggleFollow(reel)}
                      style={{
                        paddingHorizontal: 11, paddingVertical: 5, borderWidth: 1,
                        borderColor: '#F4F6F7', borderRadius: 9,
                        backgroundColor: followedAuthors.has(reel.authorId) ? 'rgba(255,255,255,0.2)' : 'transparent',
                      }}>
                      <Text style={[{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }, reelTextShadow]}>
                        {followedAuthors.has(reel.authorId) ? 'Following' : 'Follow'}
                      </Text>
                    </Pressable> : null}
                  </View>
                  <Text numberOfLines={expanded.has(reel.id) ? undefined : 2}
                    style={[{ color: '#FFFFFF', fontSize: 14, fontWeight: '700', lineHeight: 20 }, reelTextShadow]}>
                    {reel.title} · {reel.category.toLowerCase()}
                  </Text>
                  {(reel.title + ' · ' + reel.category.toLowerCase()).length > 82 ? (
                    <Pressable accessibilityRole="button"
                      accessibilityLabel={expanded.has(reel.id) ? 'Collapse Reel caption' : 'Expand Reel caption'}
                      onPress={() => toggle(setExpanded, reel.id)}>
                      <Text style={[{ color: '#FFFFFF', fontSize: 12, fontWeight: '700' }, reelTextShadow]}>{expanded.has(reel.id) ? 'Less' : 'More'}</Text>
                    </Pressable>
                  ) : null}
                  {!reel.editorialPreview ? <Pressable accessibilityRole="button" accessibilityLabel={'View profile for ' + reel.handle}
                    onPress={() => onOpenCreator(reel.authorId)}>
                    <Text style={[{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }, reelTextShadow]}>View profile</Text>
                  </Pressable> : null}
                  {!reel.videoUrl ? <Text style={[{ color: '#E8ECEF', fontSize: 11 }, reelTextShadow]}>
                    {reel.editorialPreview ? 'Featured by Rider Comms' : 'Sample photo'}
                  </Text> : null}
                  {reel.editorialPreview && reel.clipSourceUrl ? <Pressable
                    accessibilityRole="button" accessibilityLabel={'View source footage ' + reel.id}
                    onPress={() => { void Linking.openURL(reel.clipSourceUrl!).catch(() =>
                      setNotice('Couldn’t open the source footage.')); }}
                    style={{ minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                    <Ionicons name="open-outline" size={18} color="#FFFFFF"/>
                    <Text style={[{ color: '#FFFFFF', fontSize: 12, fontWeight: '700' }, reelTextShadow]}>
                      {reel.clipCredit ?? 'View source footage'}
                    </Text>
                  </Pressable> : null}
                </View>
                {!reel.editorialPreview ? <View style={{ position: 'absolute', right: 9, bottom: 23, gap: 13, alignItems: 'center' }}>
                  {reel.published ? <SocialReactionButton id={reel.id} kind="like" initial={reel.engagement} reel onNotice={onNotice}/>
                    : <ReelActionButton label={'Like Reel ' + reel.id} icon={likes.has(reel.id) ? 'heart' : 'heart-outline'}
                    active={likes.has(reel.id)} onPress={() => toggle(setLikes, reel.id)} />}
                  <ReelActionButton label={'Comment on Reel ' + reel.id} icon="chatbubble-outline"
                    onPress={() => onOpenComments(reel.id, reel.title)} />
                  {reel.published ? <SocialShareButton destination={{ kind: 'reel', id: reel.id }} label={'Share Reel ' + reel.id} reel/>
                    : <ReelActionButton label={'Share Reel ' + reel.id} icon="paper-plane-outline" onPress={() => explain('share')}/>}
                  {reel.published ? <SocialReactionButton id={reel.id} kind="save" initial={reel.engagement} reel onNotice={onNotice}/>
                    : <ReelActionButton label={'Save Reel ' + reel.id} icon={savedReels.has(reel.id) ? 'bookmark' : 'bookmark-outline'}
                    active={savedReels.has(reel.id)} onPress={() => onToggleSavedReel(reel)} />}
                  {reel.published ? <ReelActionButton label={'Reel options ' + reel.id} icon="ellipsis-horizontal"
                    onPress={() => setOptionsReel(reel)} /> : null}
                </View> : null}
              </ImageBackground>
            </View>
          ))}
        </ScrollView>
      ) : null}
      <View nativeID="social-reels-top-controls" pointerEvents="box-none" style={{
        position: 'absolute', top: 0, right: 0, left: 0,
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
        paddingHorizontal: 18, paddingTop: controlsTop, paddingBottom: 13,
      }}>
        {onBack ? <Pressable accessibilityRole="button" accessibilityLabel="Back from Reel" onPress={onBack}
          style={{ minWidth: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="chevron-back" size={26} color="#FFFFFF" style={reelTextShadow}/>
        </Pressable> : <View style={{ width: 40 }}/>}
        {feedTabs}
        <Pressable accessibilityRole="button" accessibilityLabel="Create Reel"
          onPress={onCreateReel} style={{ minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="camera-outline" size={26} color="#FFFFFF" style={reelTextShadow} />
        </Pressable>
      </View>
      {!socialFixturesEnabled && feedStatus === 'loading' ? <View accessibilityRole="progressbar"
        accessibilityLabel={'Loading ' + feedLabel} style={{
          position: 'absolute', top: controlsTop + 48, alignSelf: 'center', padding: 10,
          backgroundColor: '#000000C0', borderRadius: 16,
        }}><ActivityIndicator color="#FFFFFF"/></View> : null}
      {!socialFixturesEnabled && feedStatus !== 'loading' &&
        (feedStatus === 'error' || (activeIndex >= activeItems.length - 1 && feed.hasMore)) ?
        <Pressable accessibilityRole="button" accessibilityLabel={feedActionLabel} onPress={feedAction} style={{
          position: 'absolute', top: controlsTop + 48, alignSelf: 'center',
          backgroundColor: '#000000E0', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 20,
        }}>
          {feedStatus === 'error' ? <Text accessibilityRole="alert" style={{ color: '#FFFFFF', marginBottom: 4 }}>
            Couldn’t load {feedLabel}
          </Text> : null}
          <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{feedActionLabel}</Text>
        </Pressable> : null}
      {notice ? <Pressable nativeID="social-reels-notice" accessibilityRole="button" accessibilityLabel="Dismiss Reel notice"
        onPress={() => setNotice(null)}
        style={{
          position: 'absolute', top: 71 + safeTop, left: 12, right: 12,
          paddingHorizontal: 15, paddingVertical: 13, borderRadius: 12,
          backgroundColor: 'rgba(9,24,29,0.94)', borderWidth: 1, borderColor: '#27564F',
        }}>
        <Text style={{ color: C.ink, fontSize: 13 }}>{notice}</Text>
      </Pressable> : null}
      {optionsReel ? <Modal transparent animationType="fade" onRequestClose={() => setOptionsReel(null)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.63)' }}>
          <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 620, maxHeight: '85%',
            paddingTop: 12, paddingBottom: Math.max(12, insets.bottom),
            borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: menuColors.panel }}>
            <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: menuColors.ink, padding: 12 }}>
              Reel options
            </Text>
            <ScrollView style={{ flexGrow: 0 }}>
              <PostActions postId={optionsReel.id} authorId={optionsReel.authorId} handle={optionsReel.handle}
                mine={optionsReel.authorId === riderId} client={client} item="Reel" onNotice={onNotice}
                onRemoved={why => onRemoved(optionsReel.id, optionsReel.authorId, why)}
                onClose={() => setOptionsReel(null)}/>
            </ScrollView>
          </View>
        </View>
      </Modal> : null}
      {Platform.OS === 'web' ? <View nativeID="social-reels-swipe-buttons" pointerEvents="box-none" style={{
        position: 'absolute', right: 10, top: 72, gap: 3,
      }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous Reel" disabled={activeIndex <= 0}
          onPress={() => moveTo(activeIndex - 1)}
          style={{ width: 34, height: 34, justifyContent: 'center', alignItems: 'center', opacity: activeIndex <= 0 ? 0.3 : 0.82 }}>
          <Ionicons name="chevron-up" size={22} color="#FFFFFF" style={reelTextShadow} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Next Reel" disabled={activeIndex >= activeItems.length - 1}
          onPress={() => moveTo(activeIndex + 1)}
          style={{ width: 34, height: 34, justifyContent: 'center', alignItems: 'center', opacity: activeIndex >= activeItems.length - 1 ? 0.3 : 0.82 }}>
          <Ionicons name="chevron-down" size={22} color="#FFFFFF" style={reelTextShadow} />
        </Pressable>
      </View> : null}
    </View>
  );
}
