import * as React from 'react';
import { RiderActionGlow, RiderStatusBanner, type RiderStatusTone } from '../components/RiderStatusBanner';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { listSignature, useListLayoutAnimation } from '../components/useListLayoutAnimation';
import { Platform, View, Text, TextInput, Pressable, Alert, ActivityIndicator, Modal, Linking, Animated, ScrollView, useWindowDimensions, type ScrollViewInstance } from 'react-native';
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
import type { PublicRiderProfile, RideMemberLocation, RiderCommsClient } from '../api/client';
import { SkeletonRows } from '../components/SkeletonRows';
import { useDragToDismiss } from '../components/useDragToDismiss';

const FRIEND_RIDE_LOCATION_STALE_MS = 20_000;
// The list and profile share the same mutation ownership, including across a
// closed/reopened sheet. Never submit another action while one is pending.
const pendingFriendActions = new WeakMap<RiderCommsClient, Set<string>>();
function beginFriendAction(client: RiderCommsClient, riderId: string): (() => void) | null {
  const pending = pendingFriendActions.get(client) ?? new Set<string>();
  if (pending.has(riderId)) return null;
  pending.add(riderId);
  pendingFriendActions.set(client, pending);
  return () => { pending.delete(riderId); };
}

function FriendIdentityCard({ allowShare = false }: { allowShare?: boolean }): React.JSX.Element {
  const { riderId } = useAuth();
  const { handle, displayName } = useSettings();
  const { width, fontScale } = useWindowDimensions();
  const stackIdentity = width < 350 || fontScale > 1.25;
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
        <View key={label} style={[styles.yourIdRow, stackIdentity && styles.yourIdRowStacked]} testID={`friends-own-${label === 'handle' ? 'handle' : 'rider-id'}`}>
          <View style={[styles.yourIdInfo, stackIdentity && styles.yourIdInfoStacked]}>
            <Text style={styles.yourIdLabel}>Your {label}</Text>
            <Text style={styles.yourIdValue} selectable>{value}</Text>
          </View>
          <View style={[styles.yourIdActions, stackIdentity && styles.yourIdActionsStacked]}>
            <Pressable
              style={({ pressed }) => [styles.yourIdCopyButton, pressed && pressedFeedback]}
              onPress={() => void copy(label, value)}
              accessibilityRole="button"
              accessibilityLabel={`Copy ${label}`}
            >
              {feedback?.label === label ? (
                <RiderActionGlow tone={feedback.copied ? 'positive' : 'error'} testID={`friend-copy-${label === 'handle' ? 'handle' : 'rider-id'}-glow`} />
              ) : null}
              <RiderActionGlyph action={feedback?.label === label && feedback.copied ? 'copied' : 'copy'} size={20} color={colors.accentInk} />
            </Pressable>
            {allowShare && label === 'rider ID' ? (
              <Pressable style={({ pressed }) => [styles.yourIdCopyButton, pressed && pressedFeedback]}
                onPress={() => void shareRiderId(displayName ?? 'Rider', value)}
                accessibilityRole="button" accessibilityLabel="Share my Rider ID">
                <RiderActionGlyph action="share" size={20} color={colors.accentInk} />
              </Pressable>
            ) : null}
          </View>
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
      {children ? <Text accessibilityRole="header" style={styles.addTitle}>Add Rider</Text> : null}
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
            <View style={styles.addSending}><ActivityIndicator color={colors.textSecondary} size="small" /><Text style={[styles.addButtonLabel, styles.addButtonLabelDisabled]}>Sending…</Text></View>
          ) : (
            <Text style={[styles.addButtonLabel, !canSubmit && styles.addButtonLabelDisabled]}>Send request</Text>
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
  const { width, fontScale } = useWindowDimensions();
  const stackActions = width < 390 || fontScale > 1.25;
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
    <View style={[styles.requestRow, stackActions && styles.requestRowStacked]}>
      <RiderAvatar avatarId={profile?.avatarId ?? DEFAULT_AVATAR_ID} size={40} />
      <View style={styles.requestIdentity}>
        <Text style={styles.requestName}>{profile?.displayName ?? 'Rider request'}</Text>
        <Text style={styles.requestHandle}>{profile?.handle ?? ''}</Text>
      </View>
      <View style={[styles.requestControls, stackActions && styles.requestControlsStacked]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Report or block ${profile?.displayName ?? 'this rider'}`}
          onPress={() => openRiderSafetyMenu(client, { riderId: request.fromRiderId, name: profile?.displayName, source: 'an incoming friend request' }, () => { void refresh(); })}
          style={({ pressed }) => [styles.requestMore, pressed && pressedFeedback]}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
        </Pressable>
        <Pressable accessibilityRole="button" style={({ pressed }) => [styles.requestDecline, pressed && pressedFeedback]} onPress={() => void resolve('decline')} disabled={resolving !== null} accessibilityState={{ disabled: resolving !== null, busy: resolving === 'decline' }} accessibilityLabel={`Decline request from ${profile?.displayName ?? 'rider'}`}>
          {resolving === 'decline' ? <ActivityIndicator color={colors.danger} size="small" /> : <Ionicons name="close" size={20} color={colors.danger} />}
        </Pressable>
        <Pressable accessibilityRole="button" style={({ pressed }) => [styles.requestAccept, pressed && pressedFeedback]} onPress={() => void resolve('accept')} disabled={resolving !== null} accessibilityState={{ disabled: resolving !== null, busy: resolving === 'accept' }} accessibilityLabel={`Accept request from ${profile?.displayName ?? 'rider'}`}>
          {resolving === 'accept' ? <ActivityIndicator color={colors.accentText} size="small" /> : <Ionicons name="checkmark" size={20} color={colors.accentText} />}
        </Pressable>
      </View>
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

function showReportReasonPicker(report: (reason: 'harassment' | 'unsafe' | 'spam') => void): void {
  Alert.alert('Report rider', 'Choose the reason that best describes the issue.', [
    { text: 'Harassment', onPress: () => report('harassment') },
    { text: 'Unsafe behaviour', onPress: () => report('unsafe') },
    { text: 'Spam or scam', onPress: () => report('spam') },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

function FriendRow({
  friend,
  activity,
  unreadCount,
  inActiveRide,
  divided,
  onProfile,
  onMore,
}: {
  friend: FriendSummary;
  activity?: FriendActivity;
  unreadCount: number;
  inActiveRide: boolean;
  divided: boolean;
  onProfile: (friend: FriendSummary) => void;
  onMore: (friend: FriendSummary) => void;
}): React.JSX.Element {
  const activityCopy = inActiveRide ? 'In your group ride' : activityLabel(activity);
  return (
    <View style={[styles.friendRow, divided && styles.friendRowDivider]}>
    <Pressable
      style={({ pressed }) => [styles.friendRowContent, pressed && styles.friendRowPressed]}
      onPress={() => onProfile(friend)}
      accessibilityRole="button"
      accessibilityLabel={`${friend.displayName}, ${activityCopy}.${unreadCount > 0 ? ` ${unreadCount} unread message${unreadCount === 1 ? '' : 's'}.` : ''} Open rider profile`}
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
    </Pressable>
    <Pressable style={styles.friendMore} accessibilityRole="button" accessibilityLabel={`More actions for ${friend.displayName}`} onPress={() => onMore(friend)}>
      <RiderActionGlyph action="more" size={21} color={colors.textSecondary} />
    </Pressable>
    </View>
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
  const { width, height, fontScale } = useWindowDimensions();
  const wrapProfileActions = Platform.OS !== 'ios' && (width < 400 || fontScale > 1.15);
  const { client } = useAuth();
  const { refresh, remove } = useFriends();
  const [profileResult, setProfileResult] = React.useState<{
    client: RiderCommsClient; riderId: string; revision: number;
    profile: PublicRiderProfile | null; error: string | null;
  } | null>(null);
  const [locationShareBusy, setLocationShareBusy] = React.useState(false);

  const [feedback, setFeedback] = React.useState<{
    control: 'report' | 'instagram' | 'tiktok'; tone: RiderStatusTone; message: string;
  } | null>(null);
  const feedbackEpoch = React.useRef(0);
  const reportPending = React.useRef<symbol | null>(null);
  const friendRiderId = friend?.riderId;
  // Never display a prior rider/revision as the current authoritative result.
  const result = profileResult && profileResult.client === client && profileResult.riderId === friendRiderId
    && profileResult.revision === profileRevision ? profileResult : null;
  const profile = result?.profile ?? null;
  const error = result?.error ?? null;
  const loading = Boolean(friendRiderId && result === null);
  const discardFeedback = React.useCallback(() => {
    feedbackEpoch.current++;
    reportPending.current = null;
  }, []);
  React.useLayoutEffect(() => {
    setFeedback(null);
    return discardFeedback;
  }, [client, discardFeedback, friendRiderId, profileRevision]);
  React.useEffect(() => {
    // Only the current authoritative response can reveal shared links.
    setProfileResult(null);
    if (!friendRiderId) return;
    let cancelled = false;
    const identity = { client, riderId: friendRiderId, revision: profileRevision };
    void client.getPublicProfile(friendRiderId)
      .then((next) => { if (!cancelled) setProfileResult({ ...identity, profile: next, error: null }); })
      .catch(() => { if (!cancelled) setProfileResult({ ...identity, profile: null, error: 'Couldn’t refresh this profile.' }); });
    return () => { cancelled = true; };
  }, [client, friendRiderId, profileRevision]);

  if (!friend) return <></>;
  const activityCopy = activityLabel(activity);
  const sharedProfileCount = Number(Boolean(profile?.instagramUsername)) + Number(Boolean(profile?.tiktokUsername));
  const sharedProfileStatus = loading ? 'Checking shared profiles…'
    : error ? 'Couldn’t check shared profiles'
      : sharedProfileCount ? `${sharedProfileCount} profile${sharedProfileCount === 1 ? '' : 's'} shared with you` : 'None shared';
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
    if (reportPending.current) return;
    const release = beginFriendAction(client, friend.riderId);
    if (!release) return;
    const operation = Symbol('profile-report');
    reportPending.current = operation;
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
      .finally(() => { release(); if (reportPending.current === operation) reportPending.current = null; });
  };
  const confirmRemove = () => Alert.alert('Remove friend?', `${friend.displayName} will be removed from your friends list.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => {
      const release = beginFriendAction(client, friend.riderId);
      if (!release) return;
      void remove(friend.riderId)
        .then(onClose)
        .catch(() => Alert.alert('Couldn’t remove friend', 'Try again when you have a connection.'))
        .finally(release);
    } },
  ]);
  const reportActions = () => showReportReasonPicker(report);
  const safetyActions = () => Alert.alert('More actions', `Manage your connection with ${friend.displayName}.`, [
    { text: 'Share Rider ID', onPress: () => {
      void shareRiderId(profile?.displayName ?? friend.displayName, friend.riderId);
    } },
    { text: 'Remove friend', onPress: confirmRemove },
    { text: 'Report rider', onPress: reportActions },
    { text: 'Block rider', style: 'destructive', onPress: () => {
      const release = beginFriendAction(client, friend.riderId);
      if (!release) return;
      void client.blockRider(friend.riderId)
        .then(async () => { await refresh(); onClose(); })
        .catch(() => Alert.alert('Couldn’t block rider', 'Check your connection and try again.'))
        .finally(release);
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
      <Pressable style={[styles.modalBackdrop, Platform.OS === 'ios' && styles.undimmedBackdrop]} onPress={onClose} accessible={false}>
        <Animated.View style={[styles.profileSheetFrame, { maxHeight: Math.max(0, height - insets.top - spacing.sm), transform: [{ translateY: sheetDrag.translateY }] }]}>
        <Pressable style={[styles.profileModal, { paddingBottom: insets.bottom + spacing.md }]} onPress={(event) => event.stopPropagation()} accessible={false}>
          <View style={styles.profileHeader} testID="friend-profile-fixed-header">
            <View style={styles.profileHeaderSpacer} accessible={false} />
            <View {...sheetDrag.panHandlers} style={styles.profileGrabZone}><View style={styles.modalHandle} /></View>
            <Pressable style={({ pressed }) => [styles.modalClose, pressed && pressedFeedback]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close profile">
              <RiderActionGlyph action="close" size={22} />
            </Pressable>
          </View>
          <ScrollView style={styles.profileScroll} contentContainerStyle={styles.profileScrollContent}
            keyboardShouldPersistTaps="handled" alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" testID="friend-profile-scroll">
            <View style={styles.profileIdentity}>
              <View style={styles.profileAvatarWrap}>
                <RiderAvatar avatarId={profile?.avatarId ?? friend.avatarId} size={54} status={activity?.online ? 'online' : 'stale'} />
              </View>
              <View style={styles.profileIdentityCopy}>
                <Text style={styles.profileModalName}>{profile?.displayName ?? friend.displayName}</Text>
                <Text style={styles.profileModalHandle}>{profile?.handle ?? friend.handle}</Text>
                <Text style={styles.profilePresenceText}>{activityCopy}</Text>
              </View>
            </View>
            {profile?.bio ? <Text testID="friend-profile-bio" style={styles.profileBio}>{profile.bio}</Text> : null}

            {loading && <ActivityIndicator style={styles.profileLoader} color={colors.accentInk} accessibilityLabel="Loading rider profile" />}
            {error && <RiderStatusBanner tone="error" message={error} />}
            {feedback && <RiderStatusBanner tone={feedback.tone} message={feedback.message}
              action={feedback.tone === 'warning' ? undefined : {
                label: 'Dismiss profile message', text: 'Dismiss', onPress: () => setFeedback(null),
              }} />}

            <View style={[styles.profileActions, wrapProfileActions && styles.profileActionsWrapped]}>
              <Pressable
                style={({ pressed }) => [styles.profileAction, wrapProfileActions && styles.profileActionWide, styles.profileActionPrimary, pressed && styles.profileActionPressed]}
                onPress={() => {
                  onClose();
                  navigation.navigate('FriendChat', { riderId: friend.riderId, displayName: friend.displayName, avatarId: friend.avatarId });
                }}
                accessibilityRole="button"
                accessibilityLabel="Message rider"
              >
                <RiderActionGlyph action="message" androidSize={21} color={colors.accentInk} />
                {Platform.OS !== 'ios' && <Text style={styles.profileActionText}>Message</Text>}
              </Pressable>
              {Platform.OS !== 'ios' ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.profileAction,
                    wrapProfileActions && styles.profileActionWide,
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
                  <Ionicons name="navigate-outline" size={21} color={inActiveRide ? colors.accentInk : colors.textMuted} />
                  <Text style={[styles.profileActionText, (!inActiveRide || locationShareBusy) && styles.profileActionTextDisabled]}>{inActiveRide && shareRideLocation ? 'Sharing location' : 'Share location'}</Text>
                </Pressable>
              ) : null}
              <Pressable
                style={({ pressed }) => [styles.profileAction, wrapProfileActions && styles.profileActionWide, !rideLocation && styles.profileActionDisabled, pressed && rideLocation && styles.profileActionPressed]}
                onPress={viewOnMap}
                disabled={!rideLocation}
                accessibilityRole="button"
                accessibilityLabel={rideLocation ? 'View rider on map' : 'Rider location not shared'}
                accessibilityState={{ disabled: !rideLocation }}
              >
                <RiderActionGlyph action="location" androidSize={21} color={rideLocation ? colors.accentInk : colors.textMuted} />
                {Platform.OS !== 'ios' && <Text style={[styles.profileActionText, !rideLocation && styles.profileActionTextDisabled]}>Map</Text>}
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.profileAction, wrapProfileActions && styles.profileActionWide, pressed && styles.profileActionPressed]}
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
                <View style={[styles.profileDetailIcon, rideLocation && styles.profileDetailIconActive]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <RiderActionGlyph action="location" size={19} color={rideLocation ? colors.accentInk : colors.textSecondary} />
                </View>
                <View style={styles.profileDetailCopy}>
                  <Text style={styles.profileDetailTitle}>Location</Text>
                  <Text style={styles.profileDetailValue}>{rideLocation ? 'Shared in your current ride · updated recently' : 'Not shared with you'}</Text>
                </View>
              </View>
              <View style={[styles.profileDetailRow, styles.profileDetailRowDivider]}>
                <View style={[styles.profileDetailIcon, inActiveRide && styles.profileDetailIconActive]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <RiderActionGlyph action="groupRide" size={19} color={inActiveRide ? colors.accentInk : colors.textSecondary} />
                </View>
                <View style={styles.profileDetailCopy}>
                  <Text style={styles.profileDetailTitle}>Group ride</Text>
                  <Text style={styles.profileDetailValue}>{inActiveRide ? `${rideMemberCount} rider${rideMemberCount === 1 ? '' : 's'} · riding together` : 'Not in your current ride'}</Text>
                </View>
              </View>
              <View style={styles.profileDetailRow}>
                <View style={[styles.profileDetailIcon, sharedProfileCount > 0 && styles.profileDetailIconActive]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Ionicons name="share-social-outline" size={19} color={sharedProfileCount > 0 ? colors.accentInk : colors.textSecondary} accessible={false} />
                </View>
                <View style={styles.profileDetailCopy}>
                  <Text style={styles.profileDetailTitle}>Shared profiles</Text>
                  <Text style={styles.profileDetailValue}>{sharedProfileStatus}</Text>
                </View>
              </View>
            </View>

            {(profile?.instagramUsername || profile?.tiktokUsername) ? (
              <View style={styles.profileSocialSection}>
                <Text style={styles.profileSectionLabel}>Social links</Text>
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

            {Platform.OS !== 'ios' && rideLocation ? (
              <Pressable
                style={({ pressed }) => [styles.profileMapButton, pressed && styles.profileActionPressed]}
                onPress={viewOnMap}
                accessibilityRole="button"
                accessibilityLabel="View rider on map"
              >
                <Text style={styles.profileMapButtonText}>View on Map</Text>
              </Pressable>
            ) : null}
          </ScrollView>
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
  const { client } = useAuth();
  const { remove, friends, incomingRequests, outgoingRequests, requestProfiles, activityByRider, conversations, friendProfileRevision, loading, error, refresh, setPresenceScreenVisible } = useFriends();
  useFocusEffect(React.useCallback(() => {
    setPresenceScreenVisible(true);
    return () => setPresenceScreenVisible(false);
  }, [setPresenceScreenVisible]));
  const insets = useSafeAreaInsets();
  const { roster, rideLocations, shareRideLocation, setRideLocationSharing } = useRide();
  const moreActions = (friend: FriendSummary) => {
    const run = (work: () => Promise<unknown>, failure: string) => {
      const release = beginFriendAction(client, friend.riderId);
      if (!release) return;
      void work().catch(() => Alert.alert(failure, 'Try again when you have a connection.')).finally(release);
    };
    const report = (reason: 'harassment' | 'unsafe' | 'spam') => run(async () => {
      await client.reportRider(friend.riderId, reason, 'Reported from the friends list');
      Alert.alert('Report received', 'Thank you. Our team reviews reports within 24 hours.');
    }, 'Couldn’t send report');
    Alert.alert('More actions', friend.displayName, [
      { text: 'Share Rider ID', onPress: () => { void shareRiderId(friend.displayName, friend.riderId); } },
      { text: 'Remove friend', onPress: () => Alert.alert('Remove friend?', friend.displayName, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => run(() => remove(friend.riderId), 'Couldn’t remove friend') },
      ]) },
      { text: 'Report rider', onPress: () => showReportReasonPicker(report) },
      { text: 'Block rider', style: 'destructive', onPress: () => Alert.alert(`Block ${friend.displayName}?`, 'You won’t see or hear each other in Nearby, and they can’t message you or send friend requests. You can unblock them in Settings.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: () => run(async () => { await client.blockRider(friend.riderId); await refresh(); }, 'Couldn’t block rider') },
      ]) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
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
  const renderFriend = (friend: FriendSummary, index: number) => (
    <FriendRow key={friend.riderId} divided={index > 0} friend={friend} activity={activityByRider[friend.riderId]} unreadCount={unreadByRider[friend.riderId] ?? 0} inActiveRide={roster.includes(friend.riderId)} onProfile={setSelectedProfile} onMore={moreActions} />
  );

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
        ) : friends.length === 0 && (hidesEmptyPrompt || error) ? null : friends.length === 0 ? (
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
                <View style={styles.friendGroup} testID="friends-online-group">{onlineFriends.map(renderFriend)}</View>
              </>
            ) : null}
            {offlineFriends.length > 0 ? (
              <>
                <Text accessibilityRole="header" style={styles.networkSectionLabel}>Offline ({offlineFriends.length})</Text>
                <View style={styles.friendGroup} testID="friends-offline-group">{offlineFriends.map(renderFriend)}</View>
              </>
            ) : null}
          </View>
        )}
        {/* A short list leaves the screen bare: offer a way to grow it. */}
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
