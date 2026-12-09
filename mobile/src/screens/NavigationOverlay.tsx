// Turn-by-turn navigation's screen furniture (PWA: #navBanner, #navSpeedBadge,
// #navSummary and the navigation control dock). MapScreen owns the state;
// these only draw it.
import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import type { InAppNavigationRoute } from '../api/directions';
import type { NavigationRouteHazard } from '../navigationRoadEvents';
import {
  formatNavigationDistance,
  formatNavigationDuration,
  formatNavigationSpeed,
  navigationInstructionRoad,
  navigationSpeedUnit,
} from '../navigationGuidance';
import type { UnitSystem } from '../settings/SettingsContext';
import { colors, darkColors, lightColors, pressedFeedback, spacing } from '../theme';
import { GLANCE_TEXT_MAX_SCALE, navigationGuidancePanelColors, useNavigationPalette } from '../navigationTone';
import { NearbyRidersIcon } from '../components/NearbyRidersIcon';
import { NavigationManeuverGlyph } from '../components/NavigationManeuverGlyph';
import { hasStructuredNavigationManeuver } from '../navigationLiveActivity';
import { NavigationRoadAhead } from '../components/NavigationRoadAhead';
import { styles } from './MapScreen.styles';
import { ROUTE_UPDATED_NOTICE } from './useInAppNavigation';
import { haptics } from '../haptics';
import { RouteStopList } from './RouteStopList';
import { NavigationMusicControls } from './NavigationMusicControls';
import type { NavigationStop } from './useInAppNavigation';

// The turn banner uses the guidance colour day and night, with white type;
// night only deepens it.
const guidance = StyleSheet.create({
  banner: { backgroundColor: navigationGuidancePanelColors.day, borderColor: 'transparent' },
  bannerNight: { backgroundColor: navigationGuidancePanelColors.night },
  strip: { backgroundColor: lightColors.guidanceStrip, borderTopColor: 'transparent' },
  stripNight: { backgroundColor: darkColors.guidanceStrip },
  text: { color: navigationGuidancePanelColors.text },
  softText: { color: 'rgba(255,255,255,0.82)' },
});

// The night look over a dark map while the phone is in light mode (see
// navigationTone.ts): the same shapes in the dark theme's colours.
const night = StyleSheet.create({
  card: { backgroundColor: darkColors.surface, borderColor: darkColors.border },
  distance: { color: darkColors.accentInk },
  primaryText: { color: darkColors.textPrimary },
  secondaryText: { color: darkColors.textSecondary },
  mutedText: { color: darkColors.textMuted },
  endButton: { backgroundColor: darkColors.surfaceRaised },
  nextPreview: { backgroundColor: darkColors.background, borderTopColor: darkColors.border },
  notice: { backgroundColor: darkColors.dangerSurface, borderTopColor: darkColors.border },
  noticeInfo: { backgroundColor: darkColors.surfaceRaised },
  handle: { backgroundColor: darkColors.textMuted },
  arrival: { color: darkColors.success },
  divider: { backgroundColor: darkColors.border },
});

type Step = InAppNavigationRoute['steps'][number];

/** Reports a measured height, ignoring sub-pixel jitter. */
function measured(onHeight: React.Dispatch<React.SetStateAction<number>>) {
  return (event: { nativeEvent: { layout: { height: number } } }) => {
    const height = Math.ceil(event.nativeEvent.layout.height);
    onHeight((current) => Math.abs(current - height) > 1 ? height : current);
  };
}

export function NavigationBanner({
  top,
  topSafeInset,
  upcomingStep,
  followingStep,
  distanceToStepEnd,
  unitSystem,
  roadName,
  glanceAction,
  guidanceInstruction,
  roadAlerts,
  notice,
  queuedHazardNotice,
  onHeight,
  onMainHeight,
}: {
  top: number;
  topSafeInset?: number;
  upcomingStep: Step | null;
  followingStep: Step | null;
  distanceToStepEnd: number;
  unitSystem: UnitSystem;
  roadName: string | null;
  glanceAction: string;
  guidanceInstruction: string;
  roadAlerts: NavigationRouteHazard[];
  notice: string | null;
  queuedHazardNotice?: string;
  onMainHeight?: React.Dispatch<React.SetStateAction<number>>;
  onHeight: React.Dispatch<React.SetStateAction<number>>;
}): React.JSX.Element {
  const { night: isNight, palette } = useNavigationPalette();
  const fullWidth = topSafeInset !== undefined;
  // Apple route steps may contain only the provider's instruction. A road
  // name paired with a guessed arrow can tell a rider to turn the wrong way.
  const upcomingTextOnly = Platform.OS === 'ios' && upcomingStep !== null
    && !hasStructuredNavigationManeuver(upcomingStep.maneuver);
  const followingTextOnly = Platform.OS === 'ios' && followingStep !== null
    && !hasStructuredNavigationManeuver(followingStep.maneuver);
  // The next hint helps when the two manoeuvres are close together. On a
  // longer road, keep the rider's focus on the immediate instruction.
  const showFollowing = followingStep && (Platform.OS !== 'ios' || (upcomingStep &&
    (upcomingStep.distanceMeters <= 200 || (upcomingStep.durationSeconds > 0 && upcomingStep.durationSeconds <= 14))));

  return (
    <View testID="navigation-banner" style={[styles.navigationBanner, guidance.banner, isNight && guidance.bannerNight, { top }, fullWidth && styles.navigationBannerFused]} onLayout={measured(onHeight)}>
      <View testID="navigation-banner-main" onLayout={onMainHeight ? measured(onMainHeight) : undefined} style={[styles.navigationBannerMain, fullWidth && styles.navigationBannerMainCompact, fullWidth && { paddingTop: topSafeInset + spacing.xs }]}>
        {upcomingTextOnly ? null : (
          <View style={[styles.navigationManeuver, fullWidth && styles.navigationManeuverCompact]} testID="navigation-current-maneuver">
            <NavigationManeuverGlyph
              maneuver={upcomingStep?.maneuver ?? 'arrive'}
              size={fullWidth ? 52 : 66}
              color="#FFFFFF"
              secondaryColor="rgba(255,255,255,0.55)"
            />
          </View>
        )}
        <View style={styles.navigationBannerCopy}>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationDistance, fullWidth && styles.navigationDistanceCompact, guidance.text]}>{formatNavigationDistance(distanceToStepEnd, unitSystem)}</Text>
          {/* As in Google and Apple Maps: the distance, then the road the
              turn leads onto in large type (the arrow shows the turn).
              Without a named road, the action and full instruction show. */}
          <Text
            numberOfLines={upcomingTextOnly ? undefined : roadName ? 2 : 1}
            style={[styles.navigationInstruction, roadName && !upcomingTextOnly ? styles.navigationRoad : null, guidance.text]}
            accessibilityLiveRegion="polite"
            accessibilityLabel={guidanceInstruction}
          >
            {upcomingTextOnly ? guidanceInstruction : roadName ?? glanceAction}
          </Text>
          {roadName || upcomingTextOnly ? null : (
            <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} numberOfLines={2} accessible={false} style={[styles.navigationProviderInstruction, guidance.softText]}>
              {guidanceInstruction}
            </Text>
          )}
        </View>
      </View>
      {showFollowing && followingStep ? (
        <View style={[styles.navigationNextPreview, fullWidth && styles.navigationNextPreviewCompact, guidance.strip, isNight && guidance.stripNight]}>
          {followingTextOnly ? null : (
            <View style={styles.navigationNextGlyph} testID="navigation-following-maneuver">
              <NavigationManeuverGlyph
                maneuver={followingStep.maneuver}
                size={fullWidth ? 20 : 30}
                color="#FFFFFF"
                secondaryColor="rgba(255,255,255,0.55)"
              />
            </View>
          )}
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNextLabel, guidance.softText]}>Then</Text>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} numberOfLines={followingTextOnly ? 2 : 1} style={[styles.navigationNextInstruction, guidance.text]} accessibilityLabel={followingStep.instruction}>{followingTextOnly ? followingStep.instruction : navigationInstructionRoad(followingStep.instruction) ?? followingStep.instruction}</Text>
        </View>
      ) : null}
      <NavigationRoadAhead alerts={roadAlerts} unit={unitSystem} />
      {notice ? (
        <View
          style={[styles.navigationNoticeRow, isNight && night.notice, notice === ROUTE_UPDATED_NOTICE && styles.navigationNoticeRowInfo, isNight && notice === ROUTE_UPDATED_NOTICE && night.noticeInfo]}
          accessible
          accessibilityRole={notice === ROUTE_UPDATED_NOTICE ? undefined : 'alert'}
          accessibilityLiveRegion="polite"
          accessibilityLabel={notice}
        >
          <Ionicons
            name={notice === ROUTE_UPDATED_NOTICE ? 'checkmark-circle-outline' : 'warning-outline'}
            size={16}
            color={notice === ROUTE_UPDATED_NOTICE ? palette.accent : palette.warning}
          />
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNotice, isNight && night.secondaryText]}>{notice}</Text>
        </View>
      ) : null}
      {queuedHazardNotice ? (
        // The reporting flow already announces transitions to VoiceOver.
        // Keep this persistent, readable state inside the banner's measured layout.
        <View
          testID="navigation-queued-hazard-reports"
          pointerEvents="none"
          style={[styles.navigationNoticeRow, styles.navigationNoticeRowInfo, isNight && night.notice, isNight && night.noticeInfo]}
          accessible
          accessibilityLabel={queuedHazardNotice}
        >
          <Ionicons name="cloud-upload-outline" size={16} color={palette.warning} />
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNotice, isNight && night.secondaryText]}>{queuedHazardNotice}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Bottom-left above the trip card, as in Google Maps (PWA: #navSpeedBadge). */
export function NavigationSpeedBadge({ bottom, top, navigationSpeedMps, unitSystem }: {
  bottom: number;
  top?: number;
  navigationSpeedMps: number | null;
  unitSystem: UnitSystem;
}): React.JSX.Element {
  const { night: isNight } = useNavigationPalette();
  return (
    <View
      style={[styles.navigationSpeedBadge, isNight && night.card, top === undefined ? { bottom } : [styles.navigationSpeedBadgeTop, { top }]]}
      accessible
      accessibilityLabel={navigationSpeedMps == null
        ? 'Current speed unavailable'
        : `Current speed ${formatNavigationSpeed(navigationSpeedMps, unitSystem)} ${navigationSpeedUnit(unitSystem)}`}
    >
      <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSpeedBadgeValue, isNight && night.primaryText]}>{formatNavigationSpeed(navigationSpeedMps, unitSystem)}</Text>
      <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSpeedBadgeUnit, isNight && night.mutedText]}>{navigationSpeedUnit(unitSystem)}</Text>
    </View>
  );
}

export function NavigationTripSummary({
  bottomPadding,
  arrivalLabel,
  remainingSeconds,
  remainingMeters,
  unitSystem,
  onHeight,
  trafficText = '',
  onEnd,
  tripDetails,
}: {
  bottomPadding: number;
  arrivalLabel: string;
  remainingSeconds: number;
  remainingMeters: number;
  unitSystem: UnitSystem;
  onHeight: React.Dispatch<React.SetStateAction<number>>;
  /** "+8 min traffic" when today's traffic is adding time. */
  trafficText?: string;
  /** End sits at the left of the trip card, away from the turn, as in Google Maps. */
  onEnd: () => void;
  /**
   * The card's expanded half (PWA: #navTripDetails): the turns left, Add
   * stop and Share ETA. Pass it only while parked; Ride Safe leaves it out,
   * which also folds the card away.
   */
  tripDetails?: {
    upcomingSteps: readonly Step[];
    destinationLabel: string;
    onAddStop: () => void;
    onShareEta: () => void;
    /** The stop on the way, if any: Add stop becomes Skip it. */
    stopLabel?: string | null;
    stopEditor?: {
      stops: readonly NavigationStop[];
      busy: boolean;
      canAdd: boolean;
      onMove: (index: number, direction: -1 | 1) => void;
      onRemove: (index: number) => void;
    };
    onSkipStop?: () => void;
    allowMusicControls?: boolean;
    onOpenNearbyRiders?: () => void;
  };
}): React.JSX.Element {
  const { night: isNight, palette } = useNavigationPalette();
  const [expanded, setExpanded] = React.useState(false);
  const open = expanded && Boolean(tripDetails);
  const compactIos = Platform.OS === 'ios';
  React.useEffect(() => { if (!tripDetails) setExpanded(false); }, [tripDetails]);
  const label = [styles.navigationSummaryLabel, isNight && night.mutedText];
  const value = [styles.navigationSummaryValue, isNight && night.primaryText];
  const divider = [styles.navigationSummaryDivider, isNight && night.divider];
  return (
    <View testID="navigation-summary" style={[styles.navigationSummary, isNight && night.card, { paddingBottom: bottomPadding }]} onLayout={measured(onHeight)}>
      {tripDetails ? (
        <Pressable
          testID="navigation-trip-toggle"
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={open ? 'Hide trip details' : 'Show trip details'}
          hitSlop={{ top: 8, bottom: 8, left: 40, right: 40 }}
          onPress={() => { haptics.select(); setExpanded((value) => !value); }}
          style={[styles.navigationSummaryHandleButton, compactIos && styles.navigationSummaryDetailsButton]}
        >
          {compactIos ? (
            <>
              <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSummaryDetailsButtonText, isNight && night.mutedText]}>{open ? 'Hide trip details' : 'Trip details'}</Text>
              <Ionicons name={open ? 'chevron-down' : 'chevron-up'} size={14} color={palette.textSecondary} />
            </>
          ) : <View style={[styles.navigationSummaryHandle, isNight && night.handle]} /> }
        </Pressable>
      ) : (
        <View style={[styles.navigationSummaryHandle, isNight && night.handle]} />
      )}
      {open && tripDetails ? (
        <View testID="navigation-trip-details" style={styles.navigationTripDetails}>
          <View style={styles.navigationTripActions}>
            {!tripDetails.stopEditor && tripDetails.stopLabel && tripDetails.onSkipStop ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Skip the stop at ${tripDetails.stopLabel}`} onPress={() => { setExpanded(false); haptics.select(); tripDetails.onSkipStop?.(); }} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
                <Ionicons name="play-skip-forward" size={22} color={palette.textPrimary} />
                <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Skip stop</Text>
              </Pressable>
            ) : !tripDetails.stopEditor || tripDetails.stopEditor.canAdd ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Add stop" onPress={() => { setExpanded(false); tripDetails.onAddStop(); }} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
                <Ionicons name="add" size={22} color={palette.textPrimary} />
                <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Add stop</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Share ETA" onPress={tripDetails.onShareEta} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
              <Ionicons name="share-outline" size={22} color={palette.textPrimary} />
              <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Share ETA</Text>
            </Pressable>
            {!compactIos ? (
            <Pressable accessibilityRole="button" accessibilityLabel="End navigation from trip details" onPress={() => { haptics.tap(); onEnd(); }} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
              <Ionicons name="close" size={22} color={palette.danger} />
              <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, { color: palette.danger }]}>End</Text>
            </Pressable>
            ) : null}
          </View>
          <ScrollView style={styles.navigationTripTurns} nestedScrollEnabled>
            {tripDetails.onOpenNearbyRiders && (
              <Pressable accessibilityRole="button" accessibilityLabel="Nearby riders"
                onPress={() => { setExpanded(false); tripDetails.onOpenNearbyRiders?.(); }}
                style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
                <Ionicons name="people-outline" size={20} color={palette.textPrimary} />
                <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Nearby riders</Text>
              </Pressable>
            )}
            {tripDetails.allowMusicControls && <NavigationMusicControls />}
            {tripDetails.stopEditor ? (
              <RouteStopList stops={tripDetails.stopEditor.stops} busy={tripDetails.stopEditor.busy}
                onMove={tripDetails.stopEditor.onMove} onRemove={tripDetails.stopEditor.onRemove} />
            ) : null}
            <Text style={[styles.navigationTripHeading, isNight && night.mutedText]} accessibilityRole="header">Turns</Text>
            {tripDetails.upcomingSteps.map((item, index) => (
              <View key={`${index}-${item.instruction}`} style={[styles.navigationTripTurn, index > 0 && styles.navigationTripTurnDivided]}>
                <Text style={[styles.navigationTripTurnText, isNight && night.primaryText]}>{item.instruction}</Text>
                <Text style={[styles.navigationTripTurnDistance, isNight && night.mutedText]}>{formatNavigationDistance(item.distanceMeters, unitSystem)}</Text>
              </View>
            ))}
            <View style={[styles.navigationTripTurn, tripDetails.upcomingSteps.length > 0 && styles.navigationTripTurnDivided]}>
              <Text style={[styles.navigationTripTurnText, styles.navigationTripArrive, isNight && night.primaryText]}>Arrive at {tripDetails.destinationLabel || 'your destination'}</Text>
            </View>
          </ScrollView>
        </View>
      ) : null}
      {compactIos ? (
        <View style={styles.navigationSummaryContent}>
          <Pressable accessibilityRole="button" accessibilityLabel="End navigation" onPress={() => { haptics.tap(); onEnd(); }}
            style={({ pressed }) => [styles.navigationEndButton, styles.navigationEndButtonLabeled, isNight && night.endButton, pressed && pressedFeedback]}>
            <Ionicons name="close" size={17} color={palette.textPrimary} />
            <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationEndButtonText, isNight && night.primaryText]}>End</Text>
          </Pressable>
          <View style={styles.navigationTripGlance}>
            <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSummaryTimeLeft, isNight && night.primaryText]}>
              {`${formatNavigationDuration(remainingSeconds).replaceAll(' ', '\u00a0')} left`}
            </Text>
            <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSummaryDetails, isNight && night.mutedText]}>
              {`${formatNavigationDistance(remainingMeters, unitSystem)} · Arrive ${arrivalLabel}`}
            </Text>
            {trafficText ? <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTraffic, styles.navigationSummaryDetailsAligned]} testID="navigation-traffic">{trafficText}</Text> : null}
          </View>
        </View>
      ) : (
      <View style={styles.navigationSummaryContent}>
        <Pressable accessibilityRole="button" accessibilityLabel="End navigation" onPress={() => { haptics.tap(); onEnd(); }} style={({ pressed }) => [styles.navigationEndButton, isNight && night.endButton, pressed && pressedFeedback]}>
          <Ionicons name="close" size={24} color={palette.textPrimary} />
        </Pressable>
        <View style={styles.navigationSummaryPrimary}>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationArrival, isNight && night.arrival]}>{arrivalLabel}</Text>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={label}>arrival</Text>
        </View>
        <View style={divider} />
        <View style={styles.navigationSummaryStat}>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={value}>{formatNavigationDuration(remainingSeconds)}</Text>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={label}>left</Text>
          {trafficText ? <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.navigationTraffic} testID="navigation-traffic">{trafficText}</Text> : null}
        </View>
        <View style={divider} />
        <View style={styles.navigationSummaryStat}>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={value}>{formatNavigationDistance(remainingMeters, unitSystem)}</Text>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={label}>away</Text>
        </View>
      </View>
      )}
    </View>
  );
}

/** Report, mute and overview/follow, to the right above the trip summary. */
/** An explicit public-session switch, separate from the microphone control. */
export function NavigationNearbySwitch({ bottom, live, canJoin, pending, onToggle }: {
  bottom: number;
  live: boolean;
  canJoin: boolean;
  pending: string | null;
  onToggle: () => void;
}): React.JSX.Element {
  const disabled = Boolean(pending) || (!live && !canJoin);
  const foreground = live ? colors.accentText : colors.textPrimary;
  const status = pending ? 'Joining…' : live ? 'On' : canJoin ? 'Off' : 'Park to join';
  return (
    <Pressable
      testID="navigation-nearby-switch"
      style={({ pressed }) => [styles.navigationNearbySwitch, { bottom }, live && styles.navigationActionButtonActive, pressed && styles.navigationActionButtonPressed]}
      accessibilityRole="switch"
      accessibilityLabel="Nearby Voice"
      accessibilityState={{ checked: live, disabled, busy: Boolean(pending) }}
      accessibilityHint={live ? 'Leaves Nearby Voice and stops sharing your nearby presence without ending directions' : 'Shares your nearby presence and joins when parked'}
      accessibilityValue={{ text: pending ?? status }}
      disabled={disabled}
      onPress={onToggle}
    >
      {pending ? <ActivityIndicator size="small" color={foreground} /> : <NearbyRidersIcon size={20} color={foreground} />}
      <View>
        <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNearbyLabel, { color: foreground }]}>Nearby</Text>
        <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNearbyStatus, { color: foreground }]}>{status}</Text>
      </View>
    </Pressable>
  );
}

export function NavigationControls({
  bottom,
  canReport,
  muted,
  following,
  onReport,
  onToggleMute,
  onOverviewOrFollow,
  onFindStops,
  voice,
}: {
  bottom: number;
  canReport: boolean;
  muted: boolean;
  following: boolean;
  onReport: () => void;
  onToggleMute: () => void;
  onOverviewOrFollow: () => void;
  /** Petrol, cafés or food on the way; parked only, like reporting. */
  onFindStops?: () => void;
  /**
   * Nearby Voice or group ride voice, while navigating (PWA: #navVoiceBtn):
   * a tap mutes or unmutes the microphone, a long press offers Leave
   * Nearby Voice. Allowed on the move: both only make the rider less exposed.
   */
  voice?: { muted: boolean; onToggleMute: () => void; onMore: () => void } | null;
}): React.JSX.Element {
  // iOS has a separate, labelled Re-centre action when following is paused.
  // Keep Overview available in the dock even if the rider has panned away.
  const showOverview = Platform.OS === 'ios' || following;
  return (
    <View style={[styles.navigationActions, { bottom }]}>
      {canReport && onFindStops && (
        <Pressable
          style={({ pressed }) => [styles.navigationActionButton, pressed && styles.navigationActionButtonPressed]}
          onPress={onFindStops}
          accessibilityRole="button"
          accessibilityLabel="Add stop"
          accessibilityHint="Search for a place or browse nearby stops"
        >
          <Ionicons name="add" size={18} color={colors.textPrimary} />
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.addStopControlLabel}>Add stop</Text>
        </Pressable>
      )}
      {canReport && (
        <Pressable
          style={({ pressed }) => [styles.navigationActionButton, pressed && styles.navigationActionButtonPressed]}
          onPress={() => { haptics.tap(); onReport(); }}
          accessibilityRole="button"
          accessibilityLabel="Report on the road"
        >
          <MaterialCommunityIcons name="alert-plus" size={24} color={colors.textPrimary} />
        </Pressable>
      )}
      {voice ? (
        <Pressable
          testID="navigation-voice"
          style={({ pressed }) => [styles.navigationActionButton, voice.muted && styles.navigationActionButtonDanger, pressed && styles.navigationActionButtonPressed]}
          onPress={() => { haptics.select(); voice.onToggleMute(); }}
          onLongPress={() => { haptics.tap(); voice.onMore(); }}
          delayLongPress={450}
          accessibilityRole="button"
          accessibilityState={{ selected: voice.muted }}
          accessibilityLabel={voice.muted ? 'Unmute your microphone' : 'Mute your microphone'}
          accessibilityHint="Hold for more voice options, such as leaving Nearby Voice"
          accessibilityActions={[{ name: 'longpress', label: 'More voice options' }]}
          onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'longpress') voice.onMore(); }}
        >
          <Ionicons name={voice.muted ? 'mic-off' : 'mic'} size={24} color={voice.muted ? '#FFFFFF' : colors.textPrimary} />
        </Pressable>
      ) : null}
      <Pressable
        style={({ pressed }) => [styles.navigationActionButton, muted && styles.navigationActionButtonActive, pressed && styles.navigationActionButtonPressed]}
        onPress={() => { haptics.select(); onToggleMute(); }}
        accessibilityRole="button"
        accessibilityState={{ selected: muted }}
        accessibilityLabel={muted ? 'Unmute navigation guidance' : 'Mute navigation guidance'}
        accessibilityHint={muted ? 'Restores spoken turn instructions' : 'Silences spoken turn instructions'}
      >
        <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={24} color={muted ? colors.accentText : colors.textPrimary} />
      </Pressable>
      <Pressable
        style={({ pressed }) => [styles.navigationActionButton, !showOverview && styles.navigationActionButtonActive, pressed && styles.navigationActionButtonPressed]}
        onPress={onOverviewOrFollow}
        accessibilityRole="button"
        accessibilityLabel={showOverview ? 'Show route overview' : 'Resume navigation follow mode'}
        accessibilityHint={showOverview ? 'Shows the full route on the map' : 'Keeps the map centred on your ride'}
      >
        <Ionicons
          name={showOverview ? 'map-outline' : 'navigate'}
          size={24}
          color={showOverview ? colors.textPrimary : colors.accentText}
        />
      </Pressable>
    </View>
  );
}

/** Replace the speedometer while the map is not following the rider. */
export function NavigationRecentreButton({ bottom, onPress }: { bottom: number; onPress: () => void }): React.JSX.Element {
  return (
    <Pressable
      testID="navigation-recentre"
      accessibilityRole="button"
      accessibilityLabel="Re-centre"
      accessibilityHint="Keeps the map centred on your ride"
      onPress={onPress}
      style={({ pressed }) => [styles.navigationRecentre, { bottom }, pressed && pressedFeedback]}
    >
      <Ionicons name="navigate" size={20} color={lightColors.guidance} />
      <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.navigationRecentreText}>Re-centre</Text>
    </Pressable>
  );
}
