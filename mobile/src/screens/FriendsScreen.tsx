import * as React from 'react';
import { RiderActionGlow, RiderStatusBanner, type RiderStatusTone } from '../components/RiderStatusBanner';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { listSignature, useListLayoutAnimation } from '../components/useListLayoutAnimation';
import { Platform, View, Text, TextInput, Pressable, Alert, ActivityIndicator, Modal, Linking, Animated, type ScrollViewInstance } from 'react-native';
import { shareRiderId, toggleRideLocationSharing } from '../friends/profileActions';
import * as Clipboard from 'expo-clipboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { CommonActions, useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { FriendActivity, FriendRequest, FriendSummary } from '@rider-comms/shared';
import type { RootStackParamList, TabParamList } from '../navigation';
import { colors, spacing, pressedFeedback } from '../theme';
import { useSettings } from '../settings/SettingsContext';
import { FriendInviteCard } from '../components/FriendInviteCard';
import { styles } from './FriendsScreen.styles';
import { useFriends } from '../friends/FriendsContext';
import { useAuth } from '../auth/AuthContext';
import { DEFAULT_AVATAR_ID } from '../settings/avatars';
import { RideBar } from '../ride/RideBar';
import { useRide } from '../ride/RideContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { FriendsListScroll, FriendsSearchTools } from './FriendsListChrome';
import { RiderAvatar } from '../components/RiderAvatar';
import { openRiderSafetyMenu } from '../safety/riderSafetyActions';
import type { PublicRiderProfile, RideMemberLocation } from '../api/client';
import { SkeletonRows } from '../components/SkeletonRows';
import { SHEET_GRAB_ZONE, useDragToDismiss } from '../components/useDragToDismiss';

const FRIEND_RIDE_LOCATION_STALE_MS = 20_000;

function FriendIdentityCard({ allowShare = false }: { allowShare?: boolean }): React.JSX.Element {
  const { riderId } = useAuth();
  const { handle, displayName } = useSettings();
  const [feedback, setFeedback] = React.useState<{ label: string; copied: boolean } | null>(null);
  const copying = React.useRef(false);
  const copy = async (label: string, value: string) => {
    if (copying.current) return;
    copying.current = true;
    setFeedback(null);
    try {
      setFeedback({ label, copied: await Clipboard.setStringAsync(value) });
    } catch {
      setFeedback({ label, copied: false });
    } finally {
      copying.current = false;
    }
  };
  const identities = [
    { label: 'handle', value: handle },
    { label: 'rider ID', value: riderId },
  ];
  return (
    <View style={styles.yourIdCard}>
      {identities.map(({ label, value }) => value ? (
        <View key={label} style={styles.yourIdRow}>
          <View style={styles.yourIdInfo}>
            <Text style={styles.yourIdLabel}>Your {label}</Text>
            <Text style={styles.yourIdValue} selectable>{value}</Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.yourIdCopyButton, pressed && pressedFeedback]}
            onPress={() => void copy(label, value)}
            accessibilityRole="button"
            accessibilityLabel={`Copy ${label}`}
          >
            {feedback?.label === label ? (
              <RiderActionGlow tone={feedback.copied ? 'positive' : 'error'} testID={`friend-copy-${label === 'handle' ? 'handle' : 'rider-id'}-glow`} />
            ) : null}
            <Ionicons name={feedback?.label === label && feedback.copied ? 'checkmark' : 'copy-outline'} size={18} color={colors.accent} />
          </Pressable>
          {allowShare && label === 'rider ID' ? (
            <Pressable style={({ pressed }) => [styles.yourIdCopyButton, pressed && pressedFeedback]}
              onPress={() => void shareRiderId(displayName ?? 'Rider', value)}
              accessibilityRole="button" accessibilityLabel="Share my Rider ID">
              <Ionicons name="share-outline" size={18} color={colors.accent} />
            </Pressable>
          ) : null}
        </View>
      ) : null)}
      {feedback ? (
        <RiderStatusBanner tone={feedback.copied ? 'positive' : 'error'}
          message={feedback.copied ? `Copied your ${feedback.label}` : `Couldn’t copy your ${feedback.label}. The text can still be selected.`} />
      ) : null}
    </View>
  );
}

function AddFriendCard({ children }: React.PropsWithChildren): React.JSX.Element {
  const { sendRequest } = useFriends();
  const [riderId, setRiderId] = React.useState('');
  const sendingRef = React.useRef(false);
  const [sending, setSending] = React.useState(false);
  const [inlineError, setInlineError] = React.useState<string | null>(null);
  const [sentConfirmation, setSentConfirmation] = React.useState(false);
  const confirmationTimeout = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (confirmationTimeout.current) clearTimeout(confirmationTimeout.current);
    };
  }, []);

  const canSubmit = riderId.trim().replace(/^@+/, '').length > 0 && !sending;

  const handleChangeText = React.useCallback((text: string) => {
    setRiderId(text);
    setSentConfirmation(false);
    setInlineError(null);
  }, []);

  const handleSend = React.useCallback(async () => {
    const raw = riderId.trim();
    const entered = raw.replace(/^@+/, '');
    if (!entered || sendingRef.current) return;
    sendingRef.current = true;
    // An explicit @ denotes a handle, even when the handle starts with
    // rider_. Keep an unprefixed Rider ID intact.
    const target = !raw.startsWith('@') && entered.startsWith('rider_') ? entered : `@${entered}`;
    setSending(true);
    setInlineError(null);
    setSentConfirmation(false);
    if (confirmationTimeout.current) clearTimeout(confirmationTimeout.current);
    try {
      await sendRequest(target);
      setRiderId('');
      setSentConfirmation(true);
      confirmationTimeout.current = setTimeout(() => setSentConfirmation(false), 2500);
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Couldn’t send that friend request.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [riderId, sendRequest]);

  return (
    <View style={styles.addCard}>
      {children ? <Text accessibilityRole="header" style={styles.networkSectionLabel}>Add Rider</Text> : null}
      <View style={styles.addRow}>
        <View style={styles.addInputShell}>
          <TextInput
            style={styles.addInput}
            accessibilityLabel="Friend handle or Rider ID"
            accessibilityHint="Enter their handle or paste their Rider ID"
            placeholder="@handle or Rider ID"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!sending}
            value={riderId}
            onChangeText={handleChangeText}
            onSubmitEditing={handleSend}
            returnKeyType="send"
          />
        </View>
        <Pressable
          style={({ pressed }) => [
            styles.addButton,
            pressed && canSubmit && styles.addButtonPressed,
            !canSubmit && styles.addButtonDisabled,
          ]}
          onPress={handleSend}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel="Send friend request"
          accessibilityState={{ disabled: !canSubmit, busy: sending }}
        >
          {sending ? (
            <View style={styles.addSending}><ActivityIndicator color={colors.accentText} size="small" /><Text style={styles.addButtonLabel}>Sending…</Text></View>
          ) : (
            <Text style={styles.addButtonLabel}>Send request</Text>
          )}
        </Pressable>
      </View>
      {inlineError ? (
        <RiderStatusBanner tone="error" message={inlineError} />
      ) : sentConfirmation ? (
        <RiderStatusBanner tone="positive" message="Request sent" />
      ) : (
        <Text style={styles.addCaption}>
          Use their exact handle or Rider ID.
        </Text>
      )}
      {children}
    </View>
  );
}

function RequestRow({ request, profile }: { request: FriendRequest; profile?: FriendSummary }): React.JSX.Element {
  const { accept, decline, refresh } = useFriends();
  const { client } = useAuth();
  const [resolving, setResolving] = React.useState<'accept' | 'decline' | null>(null);
  const resolvingRef = React.useRef(false);
  const resolve = async (action: 'accept' | 'decline') => {
    if (resolvingRef.current) return;
    resolvingRef.current = true;
    setResolving(action);
    try {
      if (action === 'accept') await accept(request.id);
      else await decline(request.id);
    } finally {
      resolvingRef.current = false;
      setResolving(null);
    }
  };
  return (
    <View style={styles.requestRow}>
      <RiderAvatar avatarId={profile?.avatarId ?? DEFAULT_AVATAR_ID} size={40} />
      <View style={styles.requestIdentity}>
        <Text style={styles.requestName}>{profile?.displayName ?? 'Rider request'}</Text>
        <Text style={styles.requestHandle}>{profile?.handle ?? ''}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Report or block ${profile?.displayName ?? 'this rider'}`}
        onPress={() => openRiderSafetyMenu(client, { riderId: request.fromRiderId, name: profile?.displayName, source: 'an incoming friend request' }, () => { void refresh(); })}
        style={({ pressed }) => [styles.requestDecline, pressed && pressedFeedback]}
        hitSlop={8}
      >
        <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
      </Pressable>
      <Pressable accessibilityRole="button" style={({ pressed }) => [styles.requestDecline, pressed && pressedFeedback]} onPress={() => void resolve('decline')} disabled={resolving !== null} accessibilityState={{ disabled: resolving !== null, busy: resolving === 'decline' }} accessibilityLabel={`Decline request from ${profile?.displayName ?? 'rider'}`} hitSlop={8}>
        {resolving === 'decline' ? <ActivityIndicator color={colors.danger} size="small" /> : <Ionicons name="close" size={20} color={colors.danger} />}
      </Pressable>
      <Pressable accessibilityRole="button" style={({ pressed }) => [styles.requestAccept, pressed && pressedFeedback]} onPress={() => void resolve('accept')} disabled={resolving !== null} accessibilityState={{ disabled: resolving !== null, busy: resolving === 'accept' }} accessibilityLabel={`Accept request from ${profile?.displayName ?? 'rider'}`} hitSlop={8}>
        {resolving === 'accept' ? <ActivityIndicator color={colors.accentText} size="small" /> : <Ionicons name="checkmark" size={20} color={colors.accentText} />}
      </Pressable>
    </View>
  );
}

function OutgoingRequestRow({ request, profile }: { request: FriendRequest; profile?: FriendSummary }): React.JSX.Element {
  const { cancel } = useFriends();
  const [cancelling, setCancelling] = React.useState(false);
  const cancellingRef = React.useRef(false);
  const handleCancel = async () => {
    if (cancellingRef.current) return;
    cancellingRef.current = true;
    setCancelling(true);
    try { await cancel(request.id); } finally { cancellingRef.current = false; setCancelling(false); }
  };
  return (
    <View style={styles.requestRow}>
      <RiderAvatar avatarId={profile?.avatarId ?? DEFAULT_AVATAR_ID} size={40} />
      <View style={styles.requestIdentity}>
        <Text style={styles.requestName}>{profile?.displayName ?? 'Pending request'}</Text>
        <Text style={styles.requestHandle}>{profile?.handle ?? request.toRiderId}</Text>
      </View>
      <Pressable accessibilityRole="button" style={({ pressed }) => [styles.cancelRequestButton, pressed && pressedFeedback]} onPress={() => void handleCancel()} disabled={cancelling} accessibilityState={{ disabled: cancelling, busy: cancelling }} accessibilityLabel={`Cancel request to ${profile?.displayName ?? 'rider'}`}>
        {cancelling ? <ActivityIndicator color={colors.textMuted} size="small" /> : <Text style={styles.cancelRequestText}>Cancel</Text>}
      </Pressable>
    </View>
  );
}

function activityLabel(activity?: FriendActivity): string {
  if (!activity) return 'Offline';
  if (activity.online) return 'Online now';
  if (!activity.lastSeenAt) return 'Offline';
  const elapsed = Math.max(0, Date.now() - activity.lastSeenAt);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 60) return `Last seen ${Math.max(1, minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last seen ${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `Last seen ${days}d ago`;
}

function FriendRow({
  friend,
  activity,
  unreadCount,
  inActiveRide,
  onProfile,
}: {
  friend: FriendSummary;
  activity?: FriendActivity;
  unreadCount: number;
  inActiveRide: boolean;
  onProfile: (friend: FriendSummary) => void;
}): React.JSX.Element {
  const activityCopy = inActiveRide ? 'In your group ride' : activityLabel(activity);
  return (
    <Pressable
      style={({ pressed }) => [styles.friendRow, pressed && styles.friendRowPressed]}
      onPress={() => onProfile(friend)}
      accessibilityRole="button"
      accessibilityLabel={`${friend.displayName}, ${activityCopy}. Open rider profile`}
    >
      <View style={styles.friendAvatarWrap}>
        <RiderAvatar avatarId={friend.avatarId} size={40} />
        <View style={[styles.friendPresenceDot, activity?.online ? styles.friendPresenceOnline : styles.friendPresenceOffline]} />
      </View>
      <View style={styles.friendInfo}>
        <Text style={styles.friendName}>{friend.displayName}</Text>
        <Text style={styles.friendHandle}>{activityCopy}</Text>
      </View>
      {unreadCount > 0 ? <View style={styles.unreadPill}><Text style={styles.unreadPillText}>{unreadCount > 99 ? '99+' : unreadCount}</Text></View> : null}
      <Ionicons name="ellipsis-horizontal" size={21} color={colors.textMuted} />
    </Pressable>
  );
}

function FriendProfileModal({
  friend,
  activity,
  profileRevision,
  inActiveRide,
  rideLocation,
  rideMemberCount,
  shareRideLocation,
  setRideLocationSharing,
  onClose,
}: {
  friend: FriendSummary | null;
  activity?: FriendActivity;
  profileRevision: number;
  inActiveRide: boolean;
  rideLocation?: RideMemberLocation;
  rideMemberCount: number;
  shareRideLocation: boolean;
  setRideLocationSharing: (enabled: boolean) => Promise<boolean>;
  onClose: () => void;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const sheetDrag = useDragToDismiss(onClose);
  const { client } = useAuth();
  const { refresh, remove } = useFriends();
  const [profile, setProfile] = React.useState<PublicRiderProfile | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [locationShareBusy, setLocationShareBusy] = React.useState(false);

  const [feedback, setFeedback] = React.useState<{
    control: 'report' | 'instagram' | 'tiktok'; tone: RiderStatusTone; message: string;
  } | null>(null);
  const feedbackEpoch = React.useRef(0);
  const reportPending = React.useRef<symbol | null>(null);
  const friendRiderId = friend?.riderId;
  const discardFeedback = React.useCallback(() => {
    feedbackEpoch.current++;
    reportPending.current = null;
  }, []);
  React.useLayoutEffect(() => {
    setFeedback(null);
    return discardFeedback;
  }, [client, discardFeedback, friendRiderId, profileRevision]);
  React.useEffect(() => {
    if (!friendRiderId) {
      setProfile(null);
      setError(null);
      return;
    }
    let cancelled = false;
    // Drop previously-visible social links immediately when realtime says this
    // profile changed. Only the new authoritative response may reveal them.
    setProfile(null);
    setLoading(true);
    setError(null);
    void client.getPublicProfile(friendRiderId)
      .then((next) => { if (!cancelled) setProfile(next); })
      .catch(() => { if (!cancelled) setError('Couldn’t refresh this profile.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [client, friendRiderId, profileRevision]);

  if (!friend) return <></>;
  const activityCopy = activityLabel(activity);
  const sharedProfileCount = Number(Boolean(profile?.instagramUsername)) + Number(Boolean(profile?.tiktokUsername));
  const openSocial = (control: 'instagram' | 'tiktok', url: string) => {
    const request = ++feedbackEpoch.current;
    setFeedback(null);
    void Linking.openURL(url).catch(() => {
      const message = 'This profile link couldn’t be opened.';
      if (Platform.OS !== 'ios') Alert.alert('Couldn’t open link', message);
      else if (request === feedbackEpoch.current) setFeedback({ control, tone: 'error', message });
    });
  };
  const report = (reason: 'harassment' | 'unsafe' | 'spam') => {
    const ios = Platform.OS === 'ios';
    if (ios && reportPending.current) return;
    const operation = Symbol('profile-report');
    if (ios) reportPending.current = operation;
    const request = ++feedbackEpoch.current;
    setFeedback(null);
    const show = (tone: RiderStatusTone, title: string, message: string) => {
      if (!ios) Alert.alert(title, message);
      else if (request === feedbackEpoch.current) setFeedback({ control: 'report', tone, message });
    };
    if (ios) show('warning', '', 'Sending your report…');
    void client.reportRider(friend.riderId, reason, 'Reported from the friend profile')
      .then(() => show('positive', 'Report received', 'Thank you. Our team reviews reports within 24 hours and acts on anything that breaks the Community Guidelines.'))
      .catch(() => show('error', 'Couldn’t send report', ios ? 'Couldn’t send your report. Try again when you have a connection.' : 'Try again when you have a connection.'))
      .finally(() => { if (reportPending.current === operation) reportPending.current = null; });
  };
  const confirmRemove = () => Alert.alert('Remove friend?', `${friend.displayName} will be removed from your friends list.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => {
      void remove(friend.riderId)
        .then(onClose)
        .catch(() => Alert.alert('Couldn’t remove friend', 'Try again when you have a connection.'));
    } },
  ]);
  const reportActions = () => Alert.alert('Report rider', 'Choose the reason that best describes the issue.', [
    { text: 'Harassment', onPress: () => report('harassment') },
    { text: 'Unsafe behaviour', onPress: () => report('unsafe') },
    { text: 'Spam or scam', onPress: () => report('spam') },
    { text: 'Cancel', style: 'cancel' },
  ]);
  const safetyActions = () => Alert.alert('More actions', `Manage your connection with ${friend.displayName}.`, [
    { text: 'Share Rider ID', onPress: () => {
      void shareRiderId(profile?.displayName ?? friend.displayName, friend.riderId);
    } },
    { text: 'Remove friend', onPress: confirmRemove },
    { text: 'Report rider', onPress: reportActions },
    { text: 'Block rider', style: 'destructive', onPress: () => {
      void client.blockRider(friend.riderId)
        .then(async () => { await refresh(); onClose(); })
        .catch(() => Alert.alert('Couldn’t block rider', 'Check your connection and try again.'));
    } },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const viewOnMap = () => {
    if (!rideLocation) return;
    onClose();
    navigation.navigate('Tabs', {
      screen: 'Map',
      params: {
        segment: 'public',
        at: Date.now(),
        lat: rideLocation.lat,
        lon: rideLocation.lon,
        label: `${friend.displayName} · live ride location`,
      },
    });
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose} accessible={false}>
        <Animated.View style={{ transform: [{ translateY: sheetDrag.translateY }] }}>
        <Pressable style={[styles.profileModal, { paddingBottom: insets.bottom + spacing.md }]} onPress={(event) => event.stopPropagation()} accessible={false}>
          <View {...sheetDrag.panHandlers} style={SHEET_GRAB_ZONE}><View style={styles.modalHandle} /></View>
          <Pressable style={({ pressed }) => [styles.modalClose, pressed && pressedFeedback]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close profile">
            <Ionicons name="close" size={22} color={colors.textPrimary} />
          </Pressable>

          <View style={styles.profileIdentity}>
            <View style={styles.profileAvatarWrap}>
              <RiderAvatar avatarId={profile?.avatarId ?? friend.avatarId} size={54} status={activity?.online ? 'online' : 'stale'} />
            </View>
            <View style={styles.profileIdentityCopy}>
              <Text style={styles.profileModalName}>{profile?.displayName ?? friend.displayName}</Text>
              <Text style={styles.profileModalHandle}>{profile?.handle ?? friend.handle} · {activityCopy}</Text>
            </View>
          </View>
          {profile?.bio ? <Text testID="friend-profile-bio" style={styles.profileBio}>{profile.bio}</Text> : null}

          {loading && <ActivityIndicator style={styles.profileLoader} color={colors.accent} />}
          {error && <RiderStatusBanner tone="error" message={error} />}
          {feedback && <RiderStatusBanner tone={feedback.tone} message={feedback.message}
            action={feedback.tone === 'warning' ? undefined : {
              label: 'Dismiss profile message', text: 'Dismiss', onPress: () => setFeedback(null),
            }} />}

          <View style={styles.profileActions}>
            <Pressable
              style={({ pressed }) => [styles.profileAction, pressed && styles.profileActionPressed]}
              onPress={() => {
                onClose();
                navigation.navigate('FriendChat', { riderId: friend.riderId, displayName: friend.displayName, avatarId: friend.avatarId });
              }}
              accessibilityRole="button"
              accessibilityLabel="Message rider"
            >
              <RiderActionGlyph action="message" androidSize={21} color={colors.accent} />
              {Platform.OS !== 'ios' && <Text style={styles.profileActionText}>Message</Text>}
            </Pressable>
            {Platform.OS !== 'ios' ? (
              <Pressable
                style={({ pressed }) => [
                  styles.profileAction,
                  shareRideLocation && inActiveRide && styles.profileActionActive,
                  (!inActiveRide || locationShareBusy) && styles.profileActionDisabled,
                  pressed && inActiveRide && !locationShareBusy && styles.profileActionPressed,
                ]}
                onPress={() => {
                  if (!inActiveRide || locationShareBusy) return;
                  setLocationShareBusy(true);
                  void toggleRideLocationSharing(shareRideLocation, setRideLocationSharing)
                    .finally(() => setLocationShareBusy(false));
                }}
                disabled={!inActiveRide || locationShareBusy}
                accessibilityRole="button"
                accessibilityLabel={
                  !inActiveRide
                    ? 'Share location unavailable outside a shared group ride'
                    : shareRideLocation
                      ? 'Stop sharing your location with the group ride'
                      : 'Share your location with the group ride'
                }
                accessibilityState={{ disabled: !inActiveRide || locationShareBusy, selected: shareRideLocation && inActiveRide }}
                accessibilityHint={inActiveRide ? 'Shares your location with everyone in your current group ride, not just this rider.' : 'Available when you are in the same group ride.'}
              >
                <Ionicons name="navigate-outline" size={21} color={inActiveRide ? colors.accent : colors.textMuted} />
                <Text style={styles.profileActionText}>{inActiveRide && shareRideLocation ? 'Sharing location' : 'Share location'}</Text>
              </Pressable>
            ) : null}
            <Pressable
              style={({ pressed }) => [styles.profileAction, !rideLocation && styles.profileActionDisabled, pressed && rideLocation && styles.profileActionPressed]}
              onPress={viewOnMap}
              disabled={!rideLocation}
              accessibilityRole="button"
              accessibilityLabel={rideLocation ? 'View rider on map' : 'Rider location not shared'}
              accessibilityState={{ disabled: !rideLocation }}
            >
              <RiderActionGlyph action="location" androidSize={21} color={rideLocation ? colors.accent : colors.textMuted} />
              {Platform.OS !== 'ios' && <Text style={styles.profileActionText}>Map</Text>}
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.profileAction, pressed && styles.profileActionPressed]}
              onPress={safetyActions}
              accessibilityRole="button"
              accessibilityLabel="More rider actions"
            >
              <RiderActionGlyph action="more" color={colors.textSecondary} />
              {feedback?.control === 'report' && <RiderActionGlow tone={feedback.tone} testID="friend-profile-report-glow" />}
              {Platform.OS !== 'ios' && <Text style={styles.profileActionText}>More</Text>}
            </Pressable>
          </View>

          <View style={styles.profileDetailList}>
            <View style={styles.profileDetailRow}>
              <Ionicons name="location-outline" size={19} color={colors.textSecondary} />
              <View style={styles.profileDetailCopy}>
                <Text style={styles.profileDetailTitle}>Location</Text>
                <Text style={styles.profileDetailValue}>{rideLocation ? 'Shared in your current ride · updated recently' : 'Not shared with you'}</Text>
              </View>
            </View>
            <View style={[styles.profileDetailRow, styles.profileDetailRowDivider]}>
              <Ionicons name="people-outline" size={19} color={colors.textSecondary} />
              <View style={styles.profileDetailCopy}>
                <Text style={styles.profileDetailTitle}>Group ride</Text>
                <Text style={styles.profileDetailValue}>{inActiveRide ? `${rideMemberCount} rider${rideMemberCount === 1 ? '' : 's'} · riding together` : 'Not in your current ride'}</Text>
              </View>
            </View>
            <View style={styles.profileDetailRow}>
              <Ionicons name="share-social-outline" size={19} color={colors.textSecondary} />
              <View style={styles.profileDetailCopy}>
                <Text style={styles.profileDetailTitle}>Shared profiles</Text>
                <Text style={styles.profileDetailValue}>{sharedProfileCount ? `${sharedProfileCount} profile${sharedProfileCount === 1 ? '' : 's'} shared with you` : 'None shared'}</Text>
              </View>
            </View>
          </View>

          {(profile?.instagramUsername || profile?.tiktokUsername) ? (
            <View style={styles.profileSocialSection}>
              <Text style={styles.profileSectionLabel}>Shared profiles</Text>
              <View style={styles.socialList}>
                {profile.instagramUsername ? (
                  <Pressable accessibilityRole="link" style={({ pressed }) => [styles.socialRow, pressed && pressedFeedback]} accessibilityLabel={`Instagram profile @${profile.instagramUsername}`} onPress={() => openSocial('instagram', `https://www.instagram.com/${encodeURIComponent(profile.instagramUsername)}/`)}>
                    {feedback?.control === 'instagram' && <RiderActionGlow tone={feedback.tone} testID="friend-profile-instagram-glow" />}
                    <Ionicons name="logo-instagram" size={20} color={colors.textPrimary} />
                    <Text style={styles.socialText}>@{profile.instagramUsername}</Text>
                    <Ionicons name="open-outline" size={18} color={colors.textMuted} />
                  </Pressable>
                ) : null}
                {profile.tiktokUsername ? (
                  <Pressable accessibilityRole="link" style={({ pressed }) => [styles.socialRow, pressed && pressedFeedback]} accessibilityLabel={`TikTok profile @${profile.tiktokUsername}`} onPress={() => openSocial('tiktok', `https://www.tiktok.com/@${encodeURIComponent(profile.tiktokUsername)}`)}>
                    {feedback?.control === 'tiktok' && <RiderActionGlow tone={feedback.tone} testID="friend-profile-tiktok-glow" />}
                    <Ionicons name="logo-tiktok" size={20} color={colors.textPrimary} />
                    <Text style={styles.socialText}>@{profile.tiktokUsername}</Text>
                    <Ionicons name="open-outline" size={18} color={colors.textMuted} />
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {rideLocation ? (
            <Pressable
              style={({ pressed }) => [styles.profileMapButton, pressed && styles.profileActionPressed]}
              onPress={viewOnMap}
              accessibilityRole="button"
              accessibilityLabel="View rider on map"
            >
              <Text style={styles.profileMapButtonText}>View on Map</Text>
            </Pressable>
          ) : null}
        </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

export function FriendsScreen(): React.JSX.Element {
  const rootNavigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<TabParamList, 'Friends'>>();
  const openedFromMenu = route.params?.fromMenu === true;
  const { friends, incomingRequests, outgoingRequests, requestProfiles, activityByRider, conversations, friendProfileRevision, loading, error, refresh, setPresenceScreenVisible } = useFriends();
  useFocusEffect(React.useCallback(() => {
    setPresenceScreenVisible(true);
    return () => setPresenceScreenVisible(false);
  }, [setPresenceScreenVisible]));
  const insets = useSafeAreaInsets();
  const { roster, rideLocations, shareRideLocation, setRideLocationSharing } = useRide();
  const [query, setQuery] = React.useState('');
  const [selectedProfile, setSelectedProfile] = React.useState<FriendSummary | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  const list = React.useRef<ScrollViewInstance>(null);
  const openAdd = () => {
    list.current?.scrollTo({ y: 0, animated: false });
    setAddOpen(true);
  };
  const { handle: myHandle } = useSettings();
  // Pending requests already fill the screen; the "build your circle"
  // prompt is for a genuinely empty list (and a search still says so).
  const hidesEmptyPrompt = incomingRequests.length + outgoingRequests.length > 0 && !query.trim();
  const filteredFriends = React.useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return friends;
    return friends.filter((friend) => [friend.displayName, friend.handle, friend.riderId]
      .some((value) => value.toLocaleLowerCase().includes(normalized)));
  }, [friends, query]);
  useListLayoutAnimation(listSignature([
    ...incomingRequests.map((request) => `in:${request.id}`),
    ...outgoingRequests.map((request) => `out:${request.id}`),
    ...filteredFriends.map((friend) => `${activityByRider[friend.riderId]?.online ? 'on' : 'off'}:${friend.riderId}`),
  ]));
  const unreadByRider = React.useMemo(
    () => Object.fromEntries(conversations.map((conversation) => [conversation.friend.riderId, conversation.unreadCount])),
    [conversations],
  );
  const selectedFriend = selectedProfile
    ? friends.find((friend) => friend.riderId === selectedProfile.riderId) ?? null
    : null;
  const selectedRideLocation = selectedFriend && roster.includes(selectedFriend.riderId)
    ? rideLocations.find((location) => (
        location.riderId === selectedFriend.riderId
        && Date.now() - location.updatedAt <= FRIEND_RIDE_LOCATION_STALE_MS
      ))
    : undefined;

  React.useEffect(() => {
    if (selectedProfile && !selectedFriend) setSelectedProfile(null);
  }, [selectedFriend, selectedProfile]);
  const onlineFriends = filteredFriends.filter((friend) => activityByRider[friend.riderId]?.online);
  const offlineFriends = filteredFriends.filter((friend) => !activityByRider[friend.riderId]?.online);

  return (
    <View style={styles.container}>
      <View style={[styles.fixedChrome, { paddingTop: insets.top + spacing.md }]}>
        <ScreenHeader
          title="Friends"
          onBack={() => {
            rootNavigation.navigate('Tabs', { screen: 'Map', params: { segment: 'public', at: Date.now() } });
            // Opened from the menu: go back to it, over the map.
            if (openedFromMenu) {
              rootNavigation.dispatch({ ...CommonActions.setParams({ fromMenu: undefined }), source: route.key });
              rootNavigation.navigate('Menu');
            }
          }}
          backLabel={openedFromMenu ? 'Back to menu' : 'Back to map'}
          backTestID={openedFromMenu ? 'friends-back-to-menu' : undefined}
        />

        <FriendsSearchTools query={query} onChangeQuery={setQuery} addOpen={addOpen}
          onToggleAdd={() => addOpen ? setAddOpen(false) : openAdd()} />
      </View>
      <FriendsListScroll scrollRef={list} loading={loading} onRefresh={() => void refresh()}>
        {addOpen ? (
          <View style={[styles.section, styles.addPanel]}>
            {Platform.OS === 'ios'
              ? <AddFriendCard><FriendIdentityCard allowShare /></AddFriendCard>
              : <><AddFriendCard /><FriendIdentityCard /></>}
          </View>
        ) : null}

        {error && (
          <RiderStatusBanner tone="error" message={error}
            action={{ label: 'Retry loading friends', text: 'Retry', onPress: () => void refresh() }} />
        )}

        {incomingRequests.length > 0 && (
          <>
            <Text accessibilityRole="header" style={styles.networkSectionLabel}>Requests ({incomingRequests.length})</Text>
            <View style={styles.section}>
              {incomingRequests.map((request) => (
                <RequestRow key={request.id} request={request} profile={requestProfiles[request.fromRiderId]} />
              ))}
            </View>
          </>
        )}

        {outgoingRequests.length > 0 && (
          <>
            <Text accessibilityRole="header" style={styles.networkSectionLabel}>Sent ({outgoingRequests.length})</Text>
            <View style={styles.section}>
              {outgoingRequests.map((request) => (
                <OutgoingRequestRow key={request.id} request={request} profile={requestProfiles[request.toRiderId]} />
              ))}
            </View>
          </>
        )}

        {loading && friends.length === 0 ? (
          <SkeletonRows label="Loading friends" />
        ) : friends.length === 0 && hidesEmptyPrompt ? null : friends.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconBadge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Ionicons name="people-outline" size={26} color={colors.accentInk} />
            </View>
            <Text style={styles.emptyTitle}>No friends yet</Text>
            <Text style={styles.emptyText}>Connect with a rider using their handle or Rider ID.</Text>
          </View>
        ) : filteredFriends.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIconBadge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Ionicons name="search-outline" size={26} color={colors.accentInk} />
            </View>
            <Text style={styles.emptyTitle}>No matching friends</Text>
            <Text style={styles.emptyText}>Try a different name, handle, or Rider ID.</Text>
          </View>
        ) : (
          <View style={styles.networkList}>
            {onlineFriends.length > 0 ? (
              <>
                <Text accessibilityRole="header" style={styles.networkSectionLabel}>Online ({onlineFriends.length})</Text>
                {onlineFriends.map((friend) => (
                  <FriendRow key={friend.riderId} friend={friend} activity={activityByRider[friend.riderId]} unreadCount={unreadByRider[friend.riderId] ?? 0} inActiveRide={roster.includes(friend.riderId)} onProfile={setSelectedProfile} />
                ))}
              </>
            ) : null}
            {offlineFriends.length > 0 ? (
              <>
                <Text accessibilityRole="header" style={styles.networkSectionLabel}>Offline ({offlineFriends.length})</Text>
                {offlineFriends.map((friend) => (
                  <FriendRow key={friend.riderId} friend={friend} activity={activityByRider[friend.riderId]} unreadCount={unreadByRider[friend.riderId] ?? 0} inActiveRide={roster.includes(friend.riderId)} onProfile={setSelectedProfile} />
                ))}
              </>
            ) : null}
          </View>
        )}
        {/* A short list leaves the screen bare: offer a way to grow it (PWA: #friendInvite). */}
        {Platform.OS !== 'ios' && friends.length > 0 && friends.length < 4 && !query.trim() ? (
          <FriendInviteCard handle={myHandle} onAdd={openAdd} />
        ) : null}
      </FriendsListScroll>

      <View style={{ paddingBottom: insets.bottom }}>
        <RideBar />
      </View>
      <FriendProfileModal
        friend={selectedFriend}
        activity={selectedFriend ? activityByRider[selectedFriend.riderId] : undefined}
        profileRevision={friendProfileRevision}
        inActiveRide={selectedFriend ? roster.includes(selectedFriend.riderId) : false}
        rideLocation={selectedRideLocation}
        rideMemberCount={roster.length}
        shareRideLocation={shareRideLocation}
        setRideLocationSharing={setRideLocationSharing}
        onClose={() => setSelectedProfile(null)}
      />
    </View>
  );
}
