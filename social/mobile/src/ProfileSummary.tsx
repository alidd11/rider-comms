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
    ...(followersCount === undefined ? [] : [{ name: 'View followers', value: followersCount === null ? '–' : String(followersCount),
      label: 'Followers', action: () => onConnections('Followers') }]),
    ...(followingCount === undefined ? [] : [{ name: 'View following', value: followingCount === null ? '–' : String(followingCount),
      label: 'Following', action: () => onConnections('Following') }]),
  ];
  const tabs: { name: ProfileContentTab; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
    { name: 'Posts', icon: 'grid-outline' },
    { name: 'Reels', icon: 'play-outline' },
    { name: 'Saved', icon: 'bookmark-outline' },
  ];

  return <View testID="social-profile-summary" style={{ gap: 0 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center',
      justifyContent: 'space-between', marginBottom: 8, gap: 12 }}>
      <View testID="profile-avatar" style={{ width: 88, height: 88,
        alignItems: 'center', justifyContent: 'center' }}>
        <IdentityAvatar name={accountProfile?.displayName || username} avatarId={accountProfile?.avatarId} size={88} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        {showDisplayName ? <Text testID="profile-display-name" numberOfLines={2}
          style={{ color: C.ink, fontSize: 15, fontWeight: '800' }}>{name}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 3,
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
    </View>

    <View style={{ gap: 5, marginBottom: 12 }}>
      <Text testID="profile-username" numberOfLines={2} style={{ color: C.ink, fontSize: 18,
        fontWeight: '800', letterSpacing: -0.4 }}>{handle}</Text>
      {bio ? <Text testID="profile-bio" style={{ color: C.ink, fontSize: 13,
        lineHeight: 19 }}>{bio}</Text> : null}
    </View>

    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, marginBottom: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Edit profile"
        onPress={onEdit} style={{ flex: 1, minHeight: 45,
          borderRadius: 12, backgroundColor: C.card,
          justifyContent: 'center', alignItems: 'center' }}>
        <Text style={{ fontSize: 13, fontWeight: '800', color: C.ink }}>Edit profile</Text>
      </Pressable>
      {accountProfile ? <SocialShareButton destination={{ kind: 'profile', id: accountProfile.riderId }}
        label="Share my profile" buttonText="Share profile"/> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Open settings and privacy"
        onPress={onSettings} style={{ width: 45, height: 45,
          borderRadius: 12, backgroundColor: C.card,
          alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="settings-outline" size={22} color={C.ink}/>
      </Pressable>
    </View>

    <Pressable accessibilityRole="button" accessibilityLabel="View friends" onPress={() => onConnections('Friends')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, marginBottom: 8 }}>
      <Ionicons name="people-outline" size={18} color={C.muted}/>
      <Text style={{ flex: 1, color: C.muted, fontSize: 13 }}>{friendCount} Rider Comms {friendCount === 1 ? 'friend' : 'friends'}</Text>
      <Ionicons name="chevron-forward" size={17} color={C.muted}/>
    </Pressable>
    <View accessibilityRole="tablist" accessibilityLabel="Profile content" style={{ flexDirection: 'row', borderTopWidth: 1,
      borderBottomWidth: 1, borderColor: C.border }}>
      {tabs.map(item => <Pressable key={item.name} accessibilityRole="tab"
        accessibilityLabel={item.name + ' profile tab'}
        aria-selected={tab === item.name}
        onPress={() => onTab(item.name)}
        style={{ flex: 1, minHeight: 57, alignItems: 'center',
          justifyContent: 'center', gap: 3, borderBottomWidth: 2,
          borderBottomColor: tab === item.name ? C.ink : 'transparent' }}>
        <Ionicons name={item.icon} color={tab === item.name ? C.ink : C.muted} size={22} />
        <Text style={{ fontSize: 11, fontWeight: '600', color: tab === item.name ? C.ink : C.muted }}>{item.name}</Text>
      </Pressable>)}
    </View>
  </View>;
}
