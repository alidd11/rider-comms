// Turn-by-turn navigation's screen furniture (PWA: #navBanner, #navSpeedBadge,
// #navSummary and the navigation control dock). MapScreen owns the state;
// these only draw it.
import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { RoadHazardIcon } from '../components/RoadHazardIcon';
import { ActivityIndicator, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
import { MAP_ACTION_SIZE, NAVIGATION_ACTION_SIZE, NAVIGATION_SPEED_SIZE, styles } from './MapScreen.styles';
import { mapSheetSurface } from './mapSheetSurface';
import { ROUTE_UPDATED_NOTICE } from './useInAppNavigation';
import { haptics } from '../haptics';
import { RouteStopList } from './RouteStopList';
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
  nearbyNotice,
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
  nearbyNotice?: string | null;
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
            style={[styles.navigationInstruction, roadName && !upcomingTextOnly ? styles.navigationRoad : null, fullWidth && upcomingTextOnly && styles.navigationTextOnlyInstruction, guidance.text]}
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
        <View style={[styles.navigationNextPreview, fullWidth && styles.navigationNextPreviewCompact, fullWidth && followingTextOnly && styles.navigationNextTextOnly, guidance.strip, isNight && guidance.stripNight]}>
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
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNextLabel, fullWidth && followingTextOnly && styles.navigationNextTextOnlyLabel, guidance.softText]}>Then</Text>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} numberOfLines={followingTextOnly ? 2 : 1} style={[styles.navigationNextInstruction, fullWidth && followingTextOnly && styles.navigationNextTextOnlyCopy, guidance.text]} accessibilityLabel={followingStep.instruction}>{followingTextOnly ? followingStep.instruction : navigationInstructionRoad(followingStep.instruction) ?? followingStep.instruction}</Text>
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
      {nearbyNotice ? (
        <View pointerEvents="none"
          style={[styles.navigationNoticeRow, styles.navigationNoticeRowInfo, isNight && night.noticeInfo]}
          accessible accessibilityLiveRegion="polite" accessibilityLabel={nearbyNotice}>
          <NearbyRidersIcon size={16} color={palette.textPrimary} />
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNotice, isNight && night.secondaryText]}>{nearbyNotice}</Text>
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

/** Navigation speed and optional media control share one vertical alignment. */
export function NavigationSpeedBadge({ bottom, top, navigationSpeedMps, unitSystem, showSpeed = true, musicControl, leftHazard = false }: {
  bottom: number;
  top?: number;
  navigationSpeedMps: number | null;
  unitSystem: UnitSystem;
  showSpeed?: boolean;
  musicControl?: React.ReactNode;
  leftHazard?: boolean;
}): React.JSX.Element {
  const { night: isNight } = useNavigationPalette();
  const musicInset = spacing.md + (NAVIGATION_SPEED_SIZE - MAP_ACTION_SIZE) / 2;
  // On short screens the pair moves left, clear of Hazard and the right rail.
  const fallbackBottom = bottom + (leftHazard ? NAVIGATION_SPEED_SIZE + NAVIGATION_ACTION_SIZE + 2 * spacing.sm : 0);
  return (
    <>
      {showSpeed ? (
        <View
          style={[styles.navigationSpeedBadge, isNight && night.card, top === undefined
            ? { bottom: fallbackBottom + (musicControl ? MAP_ACTION_SIZE + spacing.sm : 0) }
            : [styles.navigationSpeedBadgeTop, { top }]]}
          accessible
          accessibilityLabel={navigationSpeedMps == null
            ? 'Current speed unavailable'
            : `Current speed ${formatNavigationSpeed(navigationSpeedMps, unitSystem)} ${navigationSpeedUnit(unitSystem)}`}
        >
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSpeedBadgeValue, isNight && night.primaryText]}>{formatNavigationSpeed(navigationSpeedMps, unitSystem)}</Text>
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSpeedBadgeUnit, isNight && night.mutedText]}>{navigationSpeedUnit(unitSystem)}</Text>
        </View>
      ) : null}
      {musicControl ? (
        <View testID="navigation-music-dock" pointerEvents="box-none" style={[styles.navigationMusicDock, top === undefined
          ? { bottom: fallbackBottom, left: musicInset }
          : { top: top + NAVIGATION_SPEED_SIZE + spacing.sm, right: musicInset }]}>
          {musicControl}
        </View>
      ) : null}
    </>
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
  /** Ends guidance from the trip actions (or the Android compact summary). */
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
    onOpenNearbyRiders?: () => void;
  };
}): React.JSX.Element {
  const { night: isNight, palette } = useNavigationPalette();
  const [expanded, setExpanded] = React.useState(false);
  const compactIos = Platform.OS === 'ios';
  const fullDetailsAvailable = Boolean(tripDetails);
  const canOpen = compactIos || fullDetailsAvailable;
  const open = expanded && canOpen;
  const canOpenRef = React.useRef(canOpen);
  canOpenRef.current = canOpen;
  React.useEffect(() => { if (!fullDetailsAvailable) setExpanded(false); }, [fullDetailsAvailable]);
  const snapDetails = React.useCallback((next: boolean) => {
    if (!canOpenRef.current || next === open) return;
    haptics.select();
    setExpanded(next);
  }, [open]);
  // The header owns panel swipes; the turns list and trip actions keep their
  // normal scroll and touch responders. On iOS, Ride Safe leaves only End Trip available.
  const tripSwipe = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, { dx, dy }) =>
      canOpenRef.current && Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx),
    onPanResponderRelease: (_event, { dx, dy }) => {
      if (Math.abs(dy) >= 36 && Math.abs(dy) > Math.abs(dx)) snapDetails(dy < 0);
    },
  }), [snapDetails]);
  const label = [styles.navigationSummaryLabel, isNight && night.mutedText];
  const value = [styles.navigationSummaryValue, isNight && night.primaryText];
  const divider = [styles.navigationSummaryDivider, isNight && night.divider];
  return (
    <View testID="navigation-summary" style={[styles.navigationSummary, compactIos && [mapSheetSurface.shape, mapSheetSurface.dock, styles.navigationSummaryFused], isNight && night.card, { paddingBottom: bottomPadding }]} onLayout={measured(onHeight)}>
      {canOpen ? (
        <View testID="navigation-trip-swipe" {...tripSwipe.panHandlers}>
          <Pressable
            testID="navigation-trip-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={open ? 'Hide trip details' : 'Show trip details'}
            hitSlop={{ top: 8, bottom: 8, left: 40, right: 40 }}
            accessibilityValue={compactIos ? { text: `${formatNavigationDuration(remainingSeconds)} left. Arrival ${arrivalLabel}. ${formatNavigationDistance(remainingMeters, unitSystem)} remaining.${trafficText ? ` ${trafficText}` : ''}` } : undefined}
            accessibilityHint={open ? 'Collapses the trip panel' : fullDetailsAvailable ? 'Opens turns and trip actions' : 'Opens the End Trip action'}
            onPress={() => snapDetails(!open)}
            style={[styles.navigationSummaryHandleButton, compactIos && styles.navigationSummaryDetailsButton]}
          >
            {compactIos ? (
              <>
                <View testID="navigation-trip-grabber" style={[styles.navigationSummaryHandle, styles.navigationSummaryGrabber, isNight && night.handle]} />
                <View style={styles.navigationTripGlance}>
                  <View style={styles.navigationTripTime}>
                    <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationSummaryTimeLeft, isNight && night.primaryText]}>{formatNavigationDuration(remainingSeconds)}</Text>
                    <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={label}>Left</Text>
                  </View>
                  <View style={divider} />
                  <View style={styles.navigationSummaryStat}>
                    <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={value}>{arrivalLabel}</Text>
                    <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={label}>Arrival</Text>
                  </View>
                  <View style={divider} />
                  <View style={styles.navigationSummaryStat}>
                    <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={value}>{formatNavigationDistance(remainingMeters, unitSystem)}</Text>
                    <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={label}>Distance</Text>
                  </View>
                </View>
                {trafficText ? <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.navigationTraffic} testID="navigation-traffic">{trafficText}</Text> : null}
              </>
            ) : <View style={[styles.navigationSummaryHandle, isNight && night.handle]} /> }
          </Pressable>
        </View>
      ) : (
        <View style={[styles.navigationSummaryHandle, isNight && night.handle]} />
      )}
      {open ? (
        <View testID="navigation-trip-details" style={styles.navigationTripDetails}>
          <View style={styles.navigationTripActions}>
            {tripDetails && (!tripDetails.stopEditor && tripDetails.stopLabel && tripDetails.onSkipStop ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Skip the stop at ${tripDetails.stopLabel}`} onPress={() => { setExpanded(false); haptics.select(); tripDetails.onSkipStop?.(); }} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
                <RiderActionGlyph action="skip" color={palette.textPrimary} />
                {!compactIos && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Skip stop</Text>}
              </Pressable>
            ) : !tripDetails.stopEditor || tripDetails.stopEditor.canAdd ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Add stop" onPress={() => { setExpanded(false); tripDetails.onAddStop(); }} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
                <RiderActionGlyph action="add" color={palette.textPrimary} />
                {!compactIos && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Add stop</Text>}
              </Pressable>
            ) : null)}
            {tripDetails ? <Pressable accessibilityRole="button" accessibilityLabel="Share ETA" onPress={tripDetails.onShareEta} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
              <RiderActionGlyph action="share" color={palette.textPrimary} />
              {!compactIos && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Share ETA</Text>}
            </Pressable> : null}
            <Pressable accessibilityRole="button" accessibilityLabel={compactIos ? 'End trip' : 'End navigation from trip details'} onPress={() => { haptics.tap(); onEnd(); }} style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
              {!compactIos && <RiderActionGlyph action="close" color={palette.danger} />}
              <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, { color: palette.danger }]}>{compactIos ? 'End trip' : 'End'}</Text>
            </Pressable>
          </View>
          {tripDetails ? <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" style={styles.navigationTripTurns} nestedScrollEnabled>
            {tripDetails.onOpenNearbyRiders && (
              <Pressable accessibilityRole="button" accessibilityLabel="Nearby riders"
                onPress={() => { setExpanded(false); tripDetails.onOpenNearbyRiders?.(); }}
                style={({ pressed }) => [styles.navigationTripAction, isNight && night.endButton, pressed && pressedFeedback]}>
                <NearbyRidersIcon size={20} color={palette.textPrimary} />
                <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Nearby riders</Text>
              </Pressable>
            )}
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
          </ScrollView> : null}
        </View>
      ) : null}
      {!compactIos ? (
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
      ) : null}
    </View>
  );
}

/** Report, mute and overview/follow, to the right above the trip summary. */
/** An explicit public-session switch, separate from the microphone control. */
export function NavigationNearbySwitch({ bottom, live, canJoin, pending, onToggle, onBlocked }: {
  bottom?: number;
  live: boolean;
  canJoin: boolean;
  pending: string | null;
  onToggle: () => void;
  onBlocked?: () => void;
}): React.JSX.Element {
  const blocked = !live && !canJoin;
  const disabled = Boolean(pending) || (blocked && !onBlocked);
  const foreground = live ? colors.accentText : colors.textPrimary;
  const status = pending ?? (live ? 'On' : canJoin ? 'Off' : 'Park to join');
  return (
    <Pressable
      testID="navigation-nearby-switch"
      style={({ pressed }) => [styles.navigationActionButton, bottom !== undefined && [styles.navigationNearbySwitch, { bottom }], live && styles.navigationActionButtonActive, !pending && blocked && styles.navigationNearbyUnavailable, pressed && styles.navigationActionButtonPressed]}
      accessibilityRole="switch"
      accessibilityLabel="Nearby Voice"
      accessibilityState={{ checked: live, disabled, busy: Boolean(pending) }}
      accessibilityHint={live ? 'Leaves Nearby Voice and stops sharing your nearby presence without ending directions' : blocked && onBlocked ? 'Explains why joining is unavailable' : 'Shares your nearby presence and joins when parked'}
      accessibilityValue={{ text: status }}
      disabled={disabled}
      onPress={blocked && onBlocked ? onBlocked : onToggle}
    >
      {pending ? <ActivityIndicator size="small" color={foreground} /> : <NearbyRidersIcon size={24} color={foreground} />}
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
  voice,
  nearbyControl,
  leftHazard = false,
}: {
  nearbyControl?: React.ReactNode;
  leftHazard?: boolean;
  bottom: number;
  canReport: boolean;
  muted: boolean;
  following: boolean;
  onReport: () => void;
  onToggleMute: () => void;
  onOverviewOrFollow: () => void;
  /**
   * Nearby Voice or group ride voice, while navigating (PWA: #navVoiceBtn):
   * a tap mutes or unmutes the microphone, a long press offers Leave
   * Nearby Voice. Allowed on the move: both only make the rider less exposed.
   */
  voice?: { muted: boolean; onToggleMute: () => void; onMore: () => void } | null;
}): React.JSX.Element {
  const showOverview = following;
  const hazard = canReport ? (
    <Pressable
      testID="navigation-hazard"
      style={({ pressed }) => [styles.navigationActionButton, styles.navigationActionHazard, pressed && styles.navigationActionButtonPressed]}
      onPress={() => { haptics.tap(); onReport(); }}
      accessibilityRole="button"
      accessibilityLabel="Report on the road"
    >
      <RoadHazardIcon size={24} />
    </Pressable>
  ) : null;
  return (
    <>
      {leftHazard && hazard ? (
        <View testID="navigation-hazard-left" pointerEvents="box-none"
          style={[styles.navigationHazardLeft, { bottom: bottom + NAVIGATION_SPEED_SIZE + spacing.sm }]}>
          {hazard}
        </View>
      ) : null}
      <View testID="navigation-actions" pointerEvents="box-none" style={[styles.navigationActions, { bottom }]}>
        {!leftHazard ? hazard : null}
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
        {nearbyControl}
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
          accessibilityLabel={showOverview ? 'Show route overview' : Platform.OS === 'ios' ? 'Re-centre' : 'Resume navigation follow mode'}
          accessibilityHint={showOverview ? 'Shows the full route on the map' : 'Keeps the map centred on your ride'}
        >
          <Ionicons
            name={showOverview ? 'map-outline' : 'navigate'}
            size={24}
            color={showOverview ? colors.textPrimary : colors.accentText}
          />
        </Pressable>
      </View>
    </>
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
