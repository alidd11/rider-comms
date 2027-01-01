//
// Renders inside the Map screen's "Host" segment rather than as its own
// screen/tab — a second screen would mean a second mounted map instance
// once this app has a real map SDK behind it, which costs real money per
// load. One persistent map, switched by a segment, keeps that to one.
import * as React from 'react';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { HeaderGlyphButton } from '../components/ScreenHeader';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { Platform, View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, ImageBackground, ScrollView, Share, StatusBar, Switch, useWindowDimensions } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { TextInputInstance } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { ApiError } from '../api/client';
import { rideRefusalMessage } from './rideErrors';
import { useAuth } from '../auth/AuthContext';
import { RIDE_HERO_IMAGE } from '../brandAssets';
import { colors, spacing, radii, type, elevation, MIN_TOUCH_TARGET, pressedFeedback } from '../theme';
import { useRide } from './RideContext';
import { RideLocationChoice, showRideLocationUnavailable } from './RideLocationChoice';
import { RideRoster } from './RideRoster';
import { RecentRides } from './RecentRides';
import { buildRideInviteLink, isCompleteRideCode, normalizeRideCodeInput } from './rideInvite';
import { haptics } from '../haptics';


function JoinOrHostForm({ inviteCode, onBack, backToMenu }: { inviteCode?: string | null; onBack?: () => void; backToMenu?: boolean }): React.JSX.Element {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const { height: viewportHeight, width: viewportWidth, fontScale } = useWindowDimensions();
  // About a third shorter than before, so Join and Start sit higher.
  const heroHeight = viewportHeight <= 760 ? 124 : viewportHeight >= 820 ? 152 : 136;
  const { startRide } = useRide();
  const { client } = useAuth();
  const [shareOnJoin, setShareOnJoin] = React.useState(false);
  const [code, setCode] = React.useState(inviteCode ?? '');
  const [loading, setLoading] = React.useState(false);
  const joinInFlight = React.useRef(false);
  const [codeFocused, setCodeFocused] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const codeInputRef = React.useRef<TextInputInstance>(null);

  // An invite link opened while the app is running fills in its code.
  React.useEffect(() => {
    if (inviteCode) {
      setCode(inviteCode);
      setError(null);
    }
  }, [inviteCode]);

  const handleJoin = React.useCallback(async () => {
    if (!isCompleteRideCode(code) || joinInFlight.current) return;
    joinInFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      const { rideId } = await client.joinRide(code);
      const sharing = await startRide({ rideId, code, isHost: false }, shareOnJoin);
      if (shareOnJoin && sharing === false) showRideLocationUnavailable();
    } catch (err) {
      // The code stays in the field so the rider can fix one character.
      if (err instanceof ApiError && err.status === 429) setError('Too many attempts. Wait a moment and try again.');
      else if (err instanceof ApiError && err.status === 404) setError("That code doesn’t match an active ride. Check it with your host.");
      else if (err instanceof ApiError && err.status === 409) setError('This ride is full (20 riders max). Ask the host to start another.');
      else if (err instanceof ApiError && err.status === 403) setError(rideRefusalMessage(err));
      else setError('Couldn’t reach Rider Comms. Check your connection and try again.');
    } finally {
      joinInFlight.current = false;
      setLoading(false);
    }
  }, [client, code, shareOnJoin, startRide]);

  const ios = Platform.OS === 'ios';
  const complete = isCompleteRideCode(code);
  const canSubmit = !loading && complete;
  // A regular input at larger text sizes or very narrow widths keeps all six
  // characters visible without shrinking the user's chosen text size.
  const inlineCodeInput = ios && (fontScale >= 1.4 || viewportWidth - (insets.left ?? 0) - (insets.right ?? 0) < 350);
  const input = (
    <TextInput
      ref={codeInputRef}
      testID="ride-code-input"
      style={inlineCodeInput ? [styles.inlineCodeInput, codeFocused && styles.codeSlotsFocused, error && styles.codeSlotsError] : styles.codeInputOverlay}
      placeholder={inlineCodeInput ? '6-character code' : undefined}
      placeholderTextColor={colors.textMuted}
      autoCapitalize="characters"
      autoCorrect={false}
      autoComplete="off"
      keyboardType="ascii-capable"
      returnKeyType="go"
      value={code}
      editable={!loading}
      onFocus={() => setCodeFocused(true)}
      onBlur={() => setCodeFocused(false)}
      onChangeText={(text) => {
        setCode(normalizeRideCodeInput(text));
        if (error) setError(null);
      }}
      onSubmitEditing={() => { if (canSubmit) void handleJoin(); }}
      accessibilityLabel="Ride invite code"
      accessibilityHint="Enter or paste the six-character code from the ride host"
    />
  );

  return (
    <View style={[styles.joinScreen, ios && { paddingLeft: insets.left, paddingRight: insets.right }]}>
      {ios ? null : <StatusBar barStyle="light-content" />}
      <RideHeader topInset={insets.top} onBack={onBack} backToMenu={backToMenu} />
      <ScrollView
        testID="ride-content-scroll"
        alwaysBounceVertical={false}
        alwaysBounceHorizontal={false}
        overScrollMode="auto"
        style={ios ? styles.activeScroll : styles.joinScreen}
        contentContainerStyle={[ios ? styles.activePanel : styles.joinScroll, { paddingBottom: insets.bottom + (ios ? spacing.lg : 20) }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
      >
        {ios ? null : <ImageBackground
          source={RIDE_HERO_IMAGE}
          style={[styles.hero, { height: heroHeight }]}
          imageStyle={styles.heroImage}
        >
          <View style={styles.heroTint} pointerEvents="none" />
          <View style={styles.heroCopy}>
            <Text style={styles.heroEyebrow}>PRIVATE GROUP RIDES</Text>
            <Text style={styles.heroTitle}>Start or join a ride</Text>
            <Text style={styles.heroDescription}>Share a six-character code to invite riders.</Text>
          </View>
        </ImageBackground>}

        <View style={ios ? styles.iosRideBody : styles.joinBody}>
          <View style={styles.joinHostStack}>
            <View testID="join-ride-card" style={ios ? [styles.iosJoinHostCard, styles.iosJoinSection] : styles.card}>
              {ios ? null : <Text style={styles.cardKicker}>01 / JOIN</Text>}
              <View style={ios ? styles.sectionHeading : undefined}>
                {ios ? <View style={styles.sectionIcon}><Ionicons name="enter-outline" size={20} color={colors.accentInk} accessible={false} /></View> : null}
                <View style={ios ? styles.sectionCopy : styles.sectionCopyLegacy}>
                  <Text style={styles.cardTitle} accessibilityRole="header">Join a ride</Text>
                  <Text style={styles.cardBody}>Enter the six-character code from your host.</Text>
                </View>
              </View>
              {inlineCodeInput ? input : <Pressable
                testID="ride-code-slots"
                disabled={loading}
                style={[styles.codeSlots, ios && styles.iosCodeSlots, codeFocused && styles.codeSlotsFocused, error && styles.codeSlotsError]}
                onPress={() => codeInputRef.current?.focus()}
                accessibilityRole="button"
                accessibilityLabel={`Invite code, ${code.length} of 6 characters entered`}
                accessibilityHint="Opens the keyboard to enter or paste the six-character code"
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <View
                    key={index}
                    style={[
                      styles.codeSlot,
                      ios && styles.iosCodeSlot,
                      index === 3 && styles.codeSlotGroupGap,
                      Boolean(code[index]) && ios && styles.codeSlotFilled,
                      codeFocused && index === code.length && styles.codeSlotActive,
                    ]}
                  >
                    <Text style={[styles.codeSlotText, !code[index] && styles.codeSlotEmpty]}>{code[index] ?? '·'}</Text>
                  </View>
                ))}
                {/* A single native input handles typing and whole invite pastes. */}
                {input}
              </Pressable>}
              {error ? (
                <RiderStatusBanner tone="error" message={error} />
              ) : null}
              {ios ? <RideLocationChoice value={shareOnJoin} onChange={setShareOnJoin} disabled={loading} /> : null}
              <Pressable accessibilityRole="button"
                accessibilityLabel={loading ? 'Joining ride' : 'Join ride'}
                accessibilityHint={complete ? undefined : 'Enter all six characters of the code first'}
                accessibilityState={{ disabled: !canSubmit, busy: loading }}
                style={({ pressed }) => [
                  styles.primaryButton,
                  !complete && !loading && styles.primaryButtonDisabled,
                  pressed && canSubmit && styles.primaryButtonPressed,
                ]}
                onPress={() => void handleJoin()}
                disabled={!canSubmit}
              >
                {loading ? (
                  <View style={styles.buttonBusy}>
                    <ActivityIndicator color={colors.accentText} />
                    <Text style={styles.primaryButtonText}>Joining…</Text>
                  </View>
                ) : (
                  <Text style={[styles.primaryButtonText, !complete && styles.primaryButtonTextDisabled]}>Join ride</Text>
                )}
              </Pressable>
            </View>

            <View testID="host-ride-card" style={ios ? [styles.iosJoinHostCard, styles.iosJoinSection] : styles.card}>
              {ios ? null : <Text style={styles.cardKicker}>02 / HOST</Text>}
              <View style={ios ? styles.sectionHeading : undefined}>
                {ios ? <View style={styles.sectionIcon}><Ionicons name="people-outline" size={20} color={colors.accentInk} accessible={false} /></View> : null}
                <View style={ios ? styles.sectionCopy : styles.sectionCopyLegacy}>
                  <Text style={styles.cardTitle} accessibilityRole="header">{ios ? 'Host a ride' : 'Start a ride'}</Text>
                  <Text style={styles.cardBody}>{ios ? 'Create a private ride and invite your friends.' : 'Create a group and invite your friends with a code.'}</Text>
                </View>
              </View>
              <Pressable accessibilityRole="button"
                accessibilityLabel="Start a ride"
                accessibilityHint="Create a private ride and invite your friends"
                onPress={() => navigation.navigate('CreateRide')}
                style={({ pressed }) => [styles.primaryButton, styles.buttonWithIcon, ios && styles.hostButton, pressed && (ios ? pressedFeedback : styles.primaryButtonPressed)]}
              >
                <Ionicons name="add-circle-outline" size={20} color={ios ? colors.accentInk : colors.accentText} accessible={false} />
                <Text style={[styles.primaryButtonText, ios && styles.hostButtonText]}>Start a ride</Text>
              </Pressable>
            </View>

          </View>

          <RecentRides />
        </View>
      </ScrollView>
    </View>
  );
}

/** Live-location consent for the ride the rider is in: chosen here, where
 * they can see who is in the ride, rather than before joining. */
function RideLocationSharing(): React.JSX.Element {
  const { shareRideLocation, setRideLocationSharing, rideLocationsUnreachable } = useRide();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    const ok = await setRideLocationSharing(!shareRideLocation);
    if (!ok) setFailed(true);
    setBusy(false);
  };

  return (
    <View style={Platform.OS === 'ios' ? [styles.iosJoinSection, styles.iosHostSection] : styles.card}>
      <View style={styles.locationRow}>
        <View style={styles.locationCopy}>
          <View style={styles.locationTitleRow}>
            <Text style={styles.locationTitle}>Share my location</Text>
            <Text style={[styles.locationBadge, shareRideLocation && styles.locationBadgeOn]}>
              {shareRideLocation ? 'On' : 'Off'}
            </Text>
          </View>
          <Text style={styles.cardBody}>
            {shareRideLocation
              ? 'On. Riders in this ride can see where you are. It stops when you switch it off, leave the ride or the ride ends.'
              : 'Off. Riders in this ride can’t see where you are.'}
          </Text>
        </View>
        <Switch
          value={shareRideLocation}
          onValueChange={() => void toggle()}
          disabled={busy}
          trackColor={{ false: colors.switchTrackOff, true: colors.accent }}
          ios_backgroundColor={colors.switchTrackOff}
          accessibilityLabel="Share my location with this ride"
        />
      </View>
      {rideLocationsUnreachable ? (
        <RiderStatusBanner tone="warning" message="Can’t reach Rider Comms. Group positions are out of date." />
      ) : null}
      {failed ? (
        <RiderStatusBanner tone="error" message="Couldn’t change location sharing. Try again." />
      ) : null}
    </View>
  );
}

/** The ride ticket: live status, the invite code large,
 * and Copy / Share. Anyone in the ride can invite; locked while moving. */
function RideTicket(): React.JSX.Element {
  const { activeRide, roster } = useRide();
  const [copied, setCopied] = React.useState(false);
  const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);
  const code = activeRide?.code ?? null;
  const riders = `${roster.length} ${roster.length === 1 ? 'rider' : 'riders'}`;
  const disabled = !code;

  const copy = async () => {
    if (!code) return;
    await Clipboard.setStringAsync(code);
    haptics.success();
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2000);
  };
  const share = async () => {
    if (!code) return;
    try {
      await Share.share({ message: `Join my Rider Comms group ride with code ${code}\n${buildRideInviteLink(code)}` });
    } catch {
      // A dismissed share sheet needs no message; Copy code still works.
    }
  };

  return (
    <View style={Platform.OS === 'ios' ? styles.iosJoinSection : styles.ticket} testID="ride-ticket">
      <View style={styles.ticketStatus}>
        <View style={styles.liveChip}>
          <View style={styles.liveDot} />
          <Text style={styles.liveChipText}>Ride live</Text>
        </View>
        <Text style={styles.ticketMeta}>{`${riders} · You are ${activeRide?.isHost ? 'host' : 'a member'}`}</Text>
      </View>
      <View style={styles.codeCard} accessible accessibilityLabel={code ? `Invite code ${code.split('').join(' ')}` : 'Invite expired'}>
        <Text style={styles.codeLabel}>Invite code</Text>
        <Text style={styles.codeValue}>{code ?? 'Expired'}</Text>
      </View>
      <View style={styles.ticketActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Ride code copied' : 'Copy ride code'}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => void copy()}
          style={({ pressed }) => [styles.ticketButton, styles.ticketButtonSecondary, disabled && styles.ticketButtonDisabled, pressed && pressedFeedback]}
        >
          <RiderActionGlyph action={copied ? 'copied' : 'copy'} androidSize={18} />
          {Platform.OS !== 'ios' && <Text style={styles.ticketButtonSecondaryText}>{copied ? 'Copied' : 'Copy code'}</Text>}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share invite"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => void share()}
          style={({ pressed }) => [styles.ticketButton, styles.ticketButtonPrimary, disabled && styles.ticketButtonDisabled, pressed && pressedFeedback]}
        >
          <RiderActionGlyph action="share" androidSize={18} color={colors.accentText} />
          {Platform.OS !== 'ios' && <Text style={styles.primaryButtonText}>Share invite</Text>}
        </Pressable>
      </View>
      <Text style={styles.ticketNote}>Only share this invite with riders you want in your group.</Text>
    </View>
  );
}

/** The active ride: the ticket, location consent, and everyone in the ride
 * by name, with report/block on each other rider and (for the host) a
 * confirmed remove. */
function SharedRideRouteCard(): React.JSX.Element | null {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { activeRide, setSharedRideRoute } = useRide();
  const [clearing, setClearing] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const route = activeRide?.sharedRoute;
  if (Platform.OS !== 'ios' || !route) return null;
  const label = route.destination.label || 'Group Ride destination';
  return (
    <View style={[styles.iosJoinSection, styles.iosHostSection]}>
      <Text accessibilityRole="header" style={styles.cardTitle}>Shared route</Text>
      <Text style={styles.cardBody}>{label}</Text>
      <Pressable accessibilityRole="button" style={styles.primaryButton} onPress={() => navigation.navigate('Tabs', {
        screen: 'Map', params: { segment: 'public', at: Date.now(), ...route.destination, label },
      })}>
        <Text style={styles.primaryButtonText}>View route on map</Text>
      </Pressable>
      {activeRide.isHost ? <Pressable accessibilityRole="button" disabled={clearing} accessibilityState={{ busy: clearing, disabled: clearing }}
        onPress={() => {
          setClearing(true);
          setFailed(false);
          void setSharedRideRoute(null).then((ok) => { setFailed(!ok); }).finally(() => setClearing(false));
        }} style={[styles.ticketButton, styles.ticketButtonSecondary]}>
        <Text style={styles.cardBody}>{clearing ? 'Clearing route…' : 'Clear shared route'}</Text>
      </Pressable> : null}
      {failed ? <RiderStatusBanner tone="error" message="Couldn’t clear the shared route. Try again." /> : null}
    </View>
  );
}

function ActiveRide({ isHost }: { isHost: boolean }): React.JSX.Element {
  const { roster } = useRide();
  return (
    <View style={Platform.OS === 'ios' ? styles.iosRideBody : styles.form}>
      <View style={Platform.OS === 'ios' ? styles.iosJoinHostCard : styles.joinHostStack} testID="active-ride-details">
        <RideTicket />
        <RideLocationSharing />
        <SharedRideRouteCard />
      </View>
      <Text style={styles.sectionLabel}>Riders ({roster.length})</Text>
      {isHost ? null : <Text style={styles.cardBody}>Only the host can add or remove riders.</Text>}
      <RideRoster canRemove={isHost} />
    </View>
  );
}

/** Keep the Ride heading and back target aligned before and after joining. */
function RideHeader({ topInset, onBack, backToMenu }: { topInset: number; onBack?: () => void; backToMenu?: boolean }): React.JSX.Element {
  return (
    <View testID="ride-header" style={[styles.titleRow, { marginTop: topInset + spacing.lg }]}>
      {onBack && (
        <HeaderGlyphButton action="back" label={backToMenu ? 'Back to menu' : 'Back to map'} onPress={onBack}
          hitSlop={8} size={26} style={styles.backToMap} testID="ride-back" />
      )}
      <Text style={styles.screenTitle} accessibilityRole="header">Ride</Text>
    </View>
  );
}

export function HostPanel({ inviteCode, onBack, backToMenu }: { inviteCode?: string | null; onBack?: () => void; backToMenu?: boolean } = {}): React.JSX.Element {
  const { activeRide } = useRide();
  const insets = useSafeAreaInsets();

  if (!activeRide) return <JoinOrHostForm inviteCode={inviteCode} onBack={onBack} backToMenu={backToMenu} />;
  return (
    <View style={[styles.joinScreen, Platform.OS === 'ios' && { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <RideHeader topInset={insets.top} onBack={onBack} backToMenu={backToMenu} />
      <ScrollView
        testID="ride-content-scroll"
        alwaysBounceVertical={false}
        alwaysBounceHorizontal={false}
        overScrollMode="auto"
        style={styles.activeScroll}
        contentContainerStyle={[styles.activePanel, { paddingBottom: insets.bottom + spacing.lg }]}
        contentInsetAdjustmentBehavior="never"
      >
        <ActiveRide key={activeRide.rideId} isHost={activeRide.isHost} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  joinScreen: { flex: 1, backgroundColor: colors.background },
  titleRow: { flexDirection: 'row', alignItems: 'center', minHeight: MIN_TOUCH_TARGET, width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: spacing.lg, gap: spacing.sm },
  backToMap: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  joinScroll: { flexGrow: 1, backgroundColor: colors.background },
  joinBody: { gap: spacing.md, paddingHorizontal: 20, paddingTop: spacing.md },
  iosRideBody: { gap: spacing.md, width: '100%', maxWidth: 560, alignSelf: 'center', paddingTop: spacing.md, paddingHorizontal: spacing.lg },
  joinHostStack: { gap: spacing.md },
  iosJoinHostCard: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface, overflow: 'hidden' },
  iosJoinSection: { gap: spacing.sm, padding: spacing.md },
  iosHostSection: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  activeScroll: { flex: 1, backgroundColor: colors.background },
  activePanel: { flexGrow: 1 },
  form: { flexGrow: 1, gap: spacing.md, paddingTop: spacing.sm, paddingHorizontal: spacing.lg },
  screenTitle: { ...type.title, color: colors.textPrimary, flex: 1, fontSize: 28, lineHeight: 32, letterSpacing: -0.9 },
  hero: { marginHorizontal: 20, justifyContent: 'flex-end', overflow: 'hidden', borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface },
  heroImage: { borderRadius: radii.lg },
  heroTint: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(4,11,16,0.48)' },
  heroCopy: { paddingHorizontal: spacing.md, paddingVertical: 12, gap: 2 },
  heroEyebrow: { fontSize: 10, lineHeight: 14, fontWeight: '800', letterSpacing: 1.2, color: '#BFEFFF' },
  heroTitle: { fontSize: 22, lineHeight: 27, fontWeight: '800', letterSpacing: -0.5, color: '#FFFFFF' },
  heroDescription: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: '#F0F7FA' },
  card: { gap: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface },
  cardKicker: { ...type.caption, color: colors.accentInk, fontSize: 11, lineHeight: 15, letterSpacing: 1.1, fontWeight: '800' },
  cardTitle: { ...type.subheading, color: colors.textPrimary, fontSize: 18, lineHeight: 22, fontWeight: '800' },
  cardBody: { ...type.body, color: colors.textSecondary, fontSize: 14, lineHeight: 19 },
  sectionHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm + spacing.xs },
  sectionIcon: { width: 36, height: 36, flexShrink: 0, borderRadius: radii.sm, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' },
  sectionCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  sectionCopyLegacy: { gap: spacing.sm },
  iosCodeSlots: { padding: 0, gap: spacing.xs, backgroundColor: 'transparent', borderWidth: 1, borderColor: 'transparent', minHeight: 52 },
  iosCodeSlot: { minWidth: 0, minHeight: 52, paddingVertical: spacing.xs, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  codeSlotFilled: { borderColor: colors.accentInk },
  inlineCodeInput: { ...type.heading, minHeight: 52, paddingHorizontal: spacing.sm + spacing.xs, paddingVertical: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, color: colors.textPrimary, backgroundColor: colors.background, fontVariant: ['tabular-nums'] },
  codeSlots: { position: 'relative', minHeight: 56, flexDirection: 'row', gap: 6, marginTop: spacing.xs, padding: 4, borderWidth: 1.5, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surfaceRaised },
  codeSlotsFocused: { borderColor: colors.accentInk },
  codeSlotsError: { borderColor: colors.danger },
  codeSlot: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, backgroundColor: colors.surface },
  codeSlotGroupGap: { marginLeft: 8 },
  codeSlotActive: { borderWidth: 2, borderColor: colors.accentInk },
  codeSlotText: { fontSize: 22, lineHeight: 26, fontWeight: '800', letterSpacing: 0.5, color: colors.textPrimary },
  codeSlotEmpty: { color: colors.textMuted, fontWeight: '600' },
  codeInputOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.01, color: 'transparent' },
  primaryButton: { minHeight: 50, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, marginTop: spacing.xs, backgroundColor: colors.accent, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center' },
  primaryButtonPressed: { backgroundColor: colors.accentPressed },
  primaryButtonDisabled: { backgroundColor: colors.surfaceRaised },
  primaryButtonText: { ...type.button, color: colors.accentText, fontSize: 16, textAlign: 'center', flexShrink: 1 },
  primaryButtonTextDisabled: { color: colors.textMuted },
  buttonBusy: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  buttonWithIcon: { flexDirection: 'row', gap: spacing.sm },
  hostButton: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  hostButtonText: { color: colors.accentInk },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  locationCopy: { flex: 1, gap: 4 },
  locationTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  locationBadge: { ...type.caption, fontSize: 11, color: colors.textSecondary, backgroundColor: colors.surfaceRaised, borderRadius: radii.pill, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 3 },
  locationBadgeOn: { color: colors.success },
  locationTitle: { ...type.body, color: colors.textPrimary, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  ticket: { gap: 14, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: 16, backgroundColor: colors.surface, ...elevation.raised },
  ticketStatus: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  liveChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radii.md, backgroundColor: 'rgba(66,197,138,0.14)' },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
  liveChipText: { fontSize: 13, fontWeight: '800', color: colors.success },
  ticketMeta: { ...type.body, fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  codeCard: { alignItems: 'center', gap: 4, paddingVertical: 14, paddingHorizontal: spacing.sm, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, borderRadius: 12, backgroundColor: colors.background },
  codeLabel: { ...type.label },
  codeValue: { fontSize: 34, lineHeight: 40, fontWeight: '800', letterSpacing: 6, color: colors.accentInk, fontVariant: ['tabular-nums'] },
  ticketNote: { ...type.caption, color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  ticketActions: { flexDirection: 'row', gap: 10 },
  ticketButton: { flex: 1, minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, borderRadius: radii.lg },
  ticketButtonPrimary: { backgroundColor: colors.accent },
  ticketButtonSecondary: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceRaised },
  ticketButtonSecondaryText: { ...type.button, color: colors.textPrimary },
  ticketButtonDisabled: { opacity: 0.48 },
  sectionLabel: { ...type.label, marginTop: spacing.sm },
});
