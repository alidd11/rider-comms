import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C } from './styles';
import type { ConnectionKind } from './ProfileConnectionsSheet';
import type { RiderProfile } from './authClient';
import { handleWithAt } from './identityDisplay';
import { SocialShareButton } from './SocialShareButton';
import { IdentityAvatar } from './IdentityAvatar';

export type ProfileContentTab = 'Posts' | 'Reels' | 'Saved';

/**
 * The rider's own profile: their Rider Comms name, handle, avatar and bio.
 * Counts are real; never invent a follower count or show ride activity.
 */
export function ProfileSummary({
  accountProfile, username, tab, postCount, friendCount, followingCount, followersCount,
  onTab, onConnections, onEdit, onSettings,
}: {
  accountProfile: RiderProfile | null;
  username: string;
  /** Null while the rider's posts are loading. */
  postCount: number | null;
  friendCount: number;
  tab: ProfileContentTab;
  followingCount?: number | null;
  followersCount?: number | null;
  onTab: (next: ProfileContentTab) => void;
  onConnections: (kind: ConnectionKind) => void;
  onEdit: () => void;
  onSettings: () => void;
}) {
  const handle = handleWithAt(accountProfile?.handle || username);
  const name = (accountProfile?.displayName ?? '').trim();
  const bio = (accountProfile?.bio ?? '').trim();
  const showDisplayName = Boolean(name) &&
    name.toLowerCase() !== handle.replace(/^@/, '').toLowerCase();
  const stats = [
    { name: 'View posts', value: postCount === null ? '–' : String(postCount), label: postCount === 1 ? 'Post' : 'Posts',
      action: () => onTab('Posts') },
    ...(followingCount === undefined ? [] : [{ name: 'View following', value: followingCount === null ? '–' : String(followingCount),
      label: 'Following', action: () => onConnections('Following') }]),
    ...(followersCount === undefined ? [] : [{ name: 'View followers', value: followersCount === null ? '–' : String(followersCount),
      label: 'Followers', action: () => onConnections('Followers') }]),
    { name: 'View friends', value: String(friendCount), label: friendCount === 1 ? 'Friend' : 'Friends',
      action: () => onConnections('Friends') },
  ];
  const tabs: { name: ProfileContentTab; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
    { name: 'Posts', icon: 'grid-outline' },
    { name: 'Reels', icon: 'play-outline' },
    { name: 'Saved', icon: 'bookmark-outline' },
  ];

  return <View testID="social-profile-summary" style={{ gap: 0 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center',
      justifyContent: 'space-between', minHeight: 48, marginBottom: 16 }}>
      <Text numberOfLines={1} style={{ color: C.ink, fontSize: 22,
        flex: 1, fontWeight: '800', letterSpacing: -0.8 }}>{handle}</Text>
      {accountProfile ? <SocialShareButton destination={{ kind: 'profile', id: accountProfile.riderId }} label="Share my profile"/> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Open settings and privacy"
        onPress={onSettings} style={{ width: 44, height: 44,
          alignItems: 'center', justifyContent: 'center', borderRadius: 13 }}>
        <Ionicons name="menu-outline" size={27} color={C.ink} />
      </Pressable>
    </View>

    <View style={{ flexDirection: 'row', alignItems: 'center',
      justifyContent: 'space-between', marginBottom: 17, gap: 12 }}>
      <View style={{ width: 85, height: 85, borderRadius: 43,
        borderWidth: 2, borderColor: C.accent, padding: 3,
        alignItems: 'center', justifyContent: 'center' }}>
        <IdentityAvatar name={accountProfile?.displayName || username} avatarId={accountProfile?.avatarId} size={75} />
      </View>
      <View style={{ flex: 1, flexDirection: 'row', gap: 3,
        justifyContent: 'space-around', alignItems: 'center' }}>
        {stats.map(stat => <Pressable key={stat.name} accessibilityRole="button"
          accessibilityLabel={stat.name} onPress={stat.action}
          style={{ flex: 1, minHeight: 54, justifyContent: 'center',
            alignItems: 'center', gap: 4 }}>
          <Text style={{ color: C.ink, fontSize: 20, letterSpacing: -0.5,
            fontWeight: '900' }}>{stat.value}</Text>
          <Text style={{ color: C.muted, fontSize: 11,
            fontWeight: '600' }}>{stat.label}</Text>
        </Pressable>)}
      </View>
    </View>

    {showDisplayName || bio ? <View style={{ gap: 4, marginBottom: 16 }}>
      {showDisplayName ? <Text testID="profile-display-name"
        style={{ color: C.ink, fontSize: 15, fontWeight: '800' }}>{name}</Text> : null}
      {bio ? <Text testID="profile-bio" style={{ color: C.ink, fontSize: 13,
        lineHeight: 19 }}>{bio}</Text> : null}
    </View> : null}

    <Pressable accessibilityRole="button" accessibilityLabel="Edit profile"
      onPress={onEdit} style={{ width: '100%', height: 45,
        borderRadius: 12, backgroundColor: C.card,
        justifyContent: 'center', alignItems: 'center', marginBottom: 20 }}>
      <Text style={{ fontSize: 13, fontWeight: '800', color: C.ink }}>Edit profile</Text>
    </Pressable>

    <View accessibilityRole="tablist" accessibilityLabel="Profile content" style={{ flexDirection: 'row', borderTopWidth: 1,
      borderBottomWidth: 1, borderColor: C.border }}>
      {tabs.map(item => <Pressable key={item.name} accessibilityRole="tab"
        accessibilityLabel={item.name + ' profile tab'}
        aria-selected={tab === item.name}
        onPress={() => onTab(item.name)}
        style={{ flex: 1, minHeight: 57, alignItems: 'center',
          justifyContent: 'center', borderBottomWidth: 2,
          borderBottomColor: tab === item.name ? C.ink : 'transparent' }}>
        <Ionicons name={item.icon} color={tab === item.name ? C.ink : C.muted} size={25} />
      </Pressable>)}
    </View>
  </View>;
}
