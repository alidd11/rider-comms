// Turn-by-turn navigation's screen furniture (PWA: #navBanner, #navSpeedBadge,
// #navSummary and the navigation control dock). MapScreen owns the state;
// these only draw it.
import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { ROAD_REPORT_LABEL, RoadHazardIcon } from '../components/RoadHazardIcon';
import { ActivityIndicator, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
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
import { colors, darkColors, lightColors, MIN_TOUCH_TARGET, pressedFeedback, spacing } from '../theme';
import { GLANCE_TEXT_MAX_SCALE, navigationGuidancePanelColors, useNavigationPalette } from '../navigationTone';
import { NearbyRidersIcon } from '../components/NearbyRidersIcon';
import { NavigationManeuverGlyph } from '../components/NavigationManeuverGlyph';
import { iphoneBannerManeuver } from '../navigationManeuver';
import { NavigationRoadAhead } from '../components/NavigationRoadAhead';
import { MAP_ACTION_SIZE, NAVIGATION_ACTION_SIZE, NAVIGATION_SPEED_SIZE, styles } from './MapScreen.styles';
import { mapSheetSurface } from './mapSheetSurface';
import { MapControlGlow, selectMapNoticeTone, type MapNoticeTone } from './MapHeaderWarning';
import { ROUTE_UPDATED_NOTICE } from './useInAppNavigation';
import { haptics } from '../haptics';
import { RouteStopList } from './RouteStopList';
import { IOSMapControlTile } from './IOSMapControlTile';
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

export type NavigationMapControlNotice = {
  source: 'nearby' | 'hazard' | 'hazard-vote' | 'music';
  tone: Exclude<MapNoticeTone, 'positive'>;
  message: string;
  onRetry?: () => void;
  /** Queue feedback was already read aloud by the report flow. */
  passive?: boolean;
};

/** Show one control notice without taking over the navigation safety slot. */
export function selectNavigationMapControlNotice(
  ...notices: (NavigationMapControlNotice | null)[]
): NavigationMapControlNotice | null {
  return notices.find((notice) => notice?.tone === 'error')
    ?? notices.find((notice) => notice?.tone === 'warning') ?? null;
}

/** A vote belongs to its card, never to the global report launcher. */
export function mapControlNoticeTone(
  notice: NavigationMapControlNotice | null,
  tile: Exclude<NavigationMapControlNotice['source'], 'hazard-vote'>,
): NavigationMapControlNotice['tone'] | null {
  return notice?.source === tile ? notice.tone : null;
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
  controlNotice,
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
  controlNotice?: NavigationMapControlNotice | null;
  onMainHeight?: React.Dispatch<React.SetStateAction<number>>;
  onHeight: React.Dispatch<React.SetStateAction<number>>;
}): React.JSX.Element {
  const { night: isNight, palette } = useNavigationPalette();
  const fullWidth = topSafeInset !== undefined;
  const noticeInfo = notice === ROUTE_UPDATED_NOTICE;
  const ios = Platform.OS === 'ios';
  const upcomingManeuver = upcomingStep && (ios ? iphoneBannerManeuver(upcomingStep) : upcomingStep.maneuver);
  const followingManeuver = followingStep && (ios ? iphoneBannerManeuver(followingStep) : followingStep.maneuver);
  const upcomingTextOnly = ios && upcomingStep !== null && !upcomingManeuver;
  const followingTextOnly = ios && followingStep !== null && !followingManeuver;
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
              maneuver={upcomingManeuver ?? 'arrive'}
              size={fullWidth ? 52 : 66}
              color="#FFFFFF"
              secondaryColor="rgba(255,255,255,0.55)"
            />
          </View>
        )}
        <View style={styles.navigationBannerCopy}>
          <Text testID={fullWidth ? 'navigation-approach-distance' : undefined} maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationDistance, fullWidth && styles.navigationDistanceCompact, guidance.text]}>{formatNavigationDistance(distanceToStepEnd, unitSystem)}</Text>
          {/* As in Google and Apple Maps: the distance, then the road the
              turn leads onto in large type (the arrow shows the turn).
              Without a named road, the action and full instruction show. */}
          <Text
            testID={fullWidth && roadName && !upcomingTextOnly ? 'navigation-turn-road' : undefined}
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
                maneuver={followingManeuver ?? undefined}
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
          style={[styles.navigationNoticeRow, isNight && night.notice, noticeInfo && styles.navigationNoticeRowInfo, isNight && noticeInfo && night.noticeInfo]}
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
      {controlNotice ? (
        <View testID={controlNotice.passive ? 'navigation-queued-hazard-reports' : 'navigation-map-control-notice'}
          pointerEvents={controlNotice.onRetry ? 'box-none' : 'none'}
          style={[styles.navigationNoticeRow, isNight && night.notice,
            controlNotice.tone === 'warning' && styles.navigationNoticeRowInfo,
            isNight && controlNotice.tone === 'warning' && night.noticeInfo]}
          accessible={!controlNotice.onRetry} accessibilityLabel={controlNotice.message}
          accessibilityLiveRegion={controlNotice.passive ? undefined : 'polite'}>
          <Ionicons name={controlNotice.tone === 'error' ? 'alert-circle-outline' : 'warning-outline'} size={16}
            color={controlNotice.tone === 'error' ? palette.danger : palette.warning}
            accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationNotice, isNight && night.secondaryText]}>{controlNotice.message}</Text>
          {controlNotice.onRetry ? (
            <Pressable accessibilityRole="button" accessibilityLabel={controlNotice.source === 'nearby' ? 'Retry Nearby Voice' : 'Retry map action'} onPress={controlNotice.onRetry}
              style={[styles.navigationNoticeRetry, { minWidth: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET }]}>
              <Ionicons name="refresh" size={20} color={palette.textPrimary} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Preserve the established Music launcher position independently of its panel. */
export function navigationMusicButtonAnchor(top: number | undefined, bottom: number, leftHazard: boolean) {
  const inset = spacing.md + (NAVIGATION_SPEED_SIZE - MAP_ACTION_SIZE) / 2;
  // On short screens the pair moves left, clear of Hazard and the right rail.
  const fallbackBottom = bottom + (leftHazard ? NAVIGATION_SPEED_SIZE + NAVIGATION_ACTION_SIZE + 2 * spacing.sm : 0);
  return top === undefined
    ? { bottom: fallbackBottom, left: inset }
    : { top: top + NAVIGATION_SPEED_SIZE + spacing.sm, right: inset };
}

/** Navigation speed and optional media control share one vertical alignment. */
export function NavigationSpeedBadge({ bottom, top, navigationSpeedMps, unitSystem, showSpeed = true, musicControl, reserveMusicButton = Boolean(musicControl), leftHazard = false, centerMapRail = false }: {
  bottom: number;
  top?: number;
  navigationSpeedMps: number | null;
  unitSystem: UnitSystem;
  showSpeed?: boolean;
  musicControl?: React.ReactNode;
  reserveMusicButton?: boolean;
  leftHazard?: boolean;
  centerMapRail?: boolean;
}): React.JSX.Element {
  const { night: isNight } = useNavigationPalette();
  const fallbackBottom = navigationMusicButtonAnchor(undefined, bottom, leftHazard).bottom;
  return (
    <>
      {showSpeed ? (
        <View
          style={[styles.navigationSpeedBadge, isNight && night.card, top === undefined
            ? { bottom: (fallbackBottom ?? bottom) + (reserveMusicButton ? MAP_ACTION_SIZE + spacing.sm : 0),
              ...(centerMapRail ? { left: '50%', marginLeft: -NAVIGATION_SPEED_SIZE / 2 } : {}) }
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
        <View testID="navigation-music-dock" pointerEvents="box-none" style={[styles.navigationMusicDock, navigationMusicButtonAnchor(top, bottom, leftHazard)]}>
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
  iosPanel,
}: {
  iosPanel?: { safeLeft: number; safeRight: number; optionsRequest: number; maxDetailsHeight: number; muted: boolean; onToggleMute: () => void; onOverview: () => void };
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
   * stop and Share ETA.
   */
  tripDetails?: {
    upcomingSteps: readonly Step[];
    /** Same approach distance as the banner, before the upcoming turn. */
    distanceToUpcomingTurn?: number;
    destinationLabel: string;
    onAddStop: () => void;
    onShareEta: () => void;
    onShareRideRoute?: () => void;
    hostRouteLabel?: string;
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
  const optionsRequest = iosPanel?.optionsRequest;
  const seenOptionsRequest = React.useRef(optionsRequest);
  React.useEffect(() => {
    if (compactIos && optionsRequest !== undefined && optionsRequest !== seenOptionsRequest.current) {
      setExpanded(true);
    }
    seenOptionsRequest.current = optionsRequest;
  }, [compactIos, optionsRequest]);
  const snapDetails = React.useCallback((next: boolean) => {
    if (!canOpenRef.current || next === open) return;
    haptics.select();
    setExpanded(next);
  }, [open]);
  // The header owns panel swipes; the turns list and trip actions keep their
  // normal scroll and touch responders.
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
  const dockedIos = compactIos && Boolean(iosPanel);
  const Details = dockedIos ? ScrollView : View;
  const Turns = dockedIos ? View : ScrollView;
  // A provider step starts at the manoeuvre named in its instruction.
  // In the iPhone list, show how far the rider is from that manoeuvre, not
  // the length of the road that follows it. Keep the Android labels intact.
  let distanceToTurn = compactIos ? tripDetails?.distanceToUpcomingTurn : undefined;
  return (
    <View testID="navigation-summary" style={[
      styles.navigationSummary,
      compactIos && [mapSheetSurface.shape, mapSheetSurface.dock, styles.navigationSummaryFused],
      isNight && night.card,
      { paddingBottom: bottomPadding },
      compactIos && iosPanel && [styles.navigationSummaryDocked, {
        paddingLeft: iosPanel.safeLeft + spacing.md, paddingRight: iosPanel.safeRight + spacing.md,
      }],
    ]} onLayout={measured(onHeight)}>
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
            style={[styles.navigationSummaryHandleButton, compactIos && styles.navigationSummaryDetailsButton, dockedIos && styles.navigationSummaryDockedToggle]}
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
        <Details testID="navigation-trip-details"
          style={dockedIos ? { maxHeight: iosPanel?.maxDetailsHeight } : styles.navigationTripDetails}
          {...(dockedIos ? {
            contentContainerStyle: styles.navigationSummaryDockedDetailsContent,
            alwaysBounceVertical: false, alwaysBounceHorizontal: false, overScrollMode: 'auto' as const, showsVerticalScrollIndicator: true,
          } : {})}>
          <View style={styles.navigationTripActions}>
            {tripDetails && (!tripDetails.stopEditor && tripDetails.stopLabel && tripDetails.onSkipStop ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Skip the stop at ${tripDetails.stopLabel}`} onPress={() => { setExpanded(false); haptics.select(); tripDetails.onSkipStop?.(); }} style={({ pressed }) => [styles.navigationTripAction, compactIos && styles.navigationTripActionIos, isNight && night.endButton, pressed && pressedFeedback]}>
                <RiderActionGlyph action="skip" color={palette.textPrimary} />
                {!compactIos && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Skip stop</Text>}
              </Pressable>
            ) : !tripDetails.stopEditor || tripDetails.stopEditor.canAdd ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Add stop" onPress={() => { setExpanded(false); tripDetails.onAddStop(); }} style={({ pressed }) => [styles.navigationTripAction, compactIos && styles.navigationTripActionIos, isNight && night.endButton, pressed && pressedFeedback]}>
                <RiderActionGlyph action="add" color={palette.textPrimary} />
                {!compactIos && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Add stop</Text>}
              </Pressable>
            ) : null)}
            {tripDetails ? <Pressable accessibilityRole="button" accessibilityLabel="Share ETA" onPress={tripDetails.onShareEta} style={({ pressed }) => [styles.navigationTripAction, compactIos && styles.navigationTripActionIos, isNight && night.endButton, pressed && pressedFeedback]}>
              <RiderActionGlyph action="share" color={palette.textPrimary} />
              {!compactIos && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Share ETA</Text>}
            </Pressable> : null}
            <Pressable accessibilityRole="button" accessibilityLabel={compactIos ? 'End trip' : 'End navigation from trip details'} onPress={() => { haptics.tap(); onEnd(); }} style={({ pressed }) => [styles.navigationTripAction, compactIos && styles.navigationTripActionIos, isNight && night.endButton, pressed && pressedFeedback]}>
              {!compactIos && <RiderActionGlyph action="close" color={palette.danger} />}
              <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, { color: palette.danger }]}>{compactIos ? 'End trip' : 'End'}</Text>
            </Pressable>
          </View>
          {tripDetails?.hostRouteLabel ? (
            <Text style={[styles.navigationTripActionText, { color: palette.textPrimary }]}>
              {`Host’s route · ${tripDetails.hostRouteLabel}`}
            </Text>
          ) : null}
          {tripDetails?.onShareRideRoute ? (
            <Pressable accessibilityRole="button" onPress={tripDetails.onShareRideRoute}
              style={({ pressed }) => [styles.navigationTripAction, compactIos && styles.navigationTripActionIos, isNight && night.endButton, pressed && pressedFeedback]}>
              <Text style={[styles.navigationTripActionText, { color: palette.textPrimary }]}>Share route with ride</Text>
            </Pressable>
          ) : null}
          {compactIos && iosPanel ? (
            <View style={[styles.navigationTripActions, { marginTop: spacing.sm }]}>
              <Pressable accessibilityRole="button" accessibilityLabel="Show route overview"
                onPress={() => { setExpanded(false); iosPanel.onOverview(); }}
                style={({ pressed }) => [styles.navigationTripAction, compactIos && styles.navigationTripActionIos, isNight && night.endButton, pressed && pressedFeedback]}>
                <Ionicons name="map-outline" size={22} color={palette.textPrimary} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={iosPanel.muted ? 'Unmute navigation guidance' : 'Mute navigation guidance'}
                accessibilityState={{ selected: iosPanel.muted }} onPress={iosPanel.onToggleMute}
                style={({ pressed }) => [styles.navigationTripAction, compactIos && styles.navigationTripActionIos, isNight && night.endButton, pressed && pressedFeedback]}>
                <Ionicons name={iosPanel.muted ? 'volume-mute' : 'volume-high'} size={22} color={palette.textPrimary} />
              </Pressable>
            </View>
          ) : null}
          {tripDetails ? <Turns {...(dockedIos ? {} : { alwaysBounceVertical: false, alwaysBounceHorizontal: false,
            overScrollMode: 'auto' as const, style: styles.navigationTripTurns, nestedScrollEnabled: true })}>
            {tripDetails.onOpenNearbyRiders && (
              <Pressable accessibilityRole="button" accessibilityLabel="Nearby riders"
                onPress={() => { setExpanded(false); tripDetails.onOpenNearbyRiders?.(); }}
                style={({ pressed }) => [styles.navigationTripAction, compactIos && [styles.navigationTripActionIos, styles.navigationTripNearbyIos], isNight && night.endButton, pressed && pressedFeedback]}>
                <NearbyRidersIcon size={20} color={palette.textPrimary} />
                <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.navigationTripActionText, isNight && night.primaryText]}>Nearby riders</Text>
              </Pressable>
            )}
            {tripDetails.stopEditor ? (
              <RouteStopList stops={tripDetails.stopEditor.stops} busy={tripDetails.stopEditor.busy}
                onMove={tripDetails.stopEditor.onMove} onRemove={tripDetails.stopEditor.onRemove} />
            ) : null}
            <Text style={[styles.navigationTripHeading, isNight && night.mutedText]} accessibilityRole="header">Turns</Text>
            {tripDetails.upcomingSteps.map((item, index) => {
              const metres = distanceToTurn ?? item.distanceMeters;
              if (distanceToTurn !== undefined) distanceToTurn += item.distanceMeters;
              return (
                <View key={`${index}-${item.instruction}`} style={[styles.navigationTripTurn, index > 0 && styles.navigationTripTurnDivided]}>
                  <Text style={[styles.navigationTripTurnText, isNight && night.primaryText]}>{item.instruction}</Text>
                  <Text style={[styles.navigationTripTurnDistance, isNight && night.mutedText]}>{formatNavigationDistance(metres, unitSystem)}</Text>
                </View>
              );
            })}
            <View style={[styles.navigationTripTurn, tripDetails.upcomingSteps.length > 0 && styles.navigationTripTurnDivided]}>
              <Text style={[styles.navigationTripTurnText, styles.navigationTripArrive, isNight && night.primaryText]}>Arrive at {tripDetails.destinationLabel || 'your destination'}</Text>
            </View>
          </Turns> : null}
        </Details>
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
export function NavigationNearbySwitch({ bottom, live, canJoin, pending, onToggle, onBlocked, showStatusGlow = false, issueTone = null, iosMapTile = false, onVoiceOptions }: {
  bottom?: number;
  live: boolean;
  canJoin: boolean;
  pending: string | null;
  onToggle: () => void;
  onBlocked?: () => void;
  showStatusGlow?: boolean;
  issueTone?: MapNoticeTone | null;
  iosMapTile?: boolean;
  onVoiceOptions?: () => void;
}): React.JSX.Element {
  const { night } = useNavigationPalette();
  const blocked = !live && !canJoin;
  const disabled = Boolean(pending) || (blocked && !onBlocked);
  const foreground = live ? colors.accentText : colors.textPrimary;
  const status = pending ?? (live ? 'On' : canJoin ? 'Off' : 'Unavailable');
  if (iosMapTile) return (
    <IOSMapControlTile testID="navigation-nearby-switch" accessibilityRole="switch" accessibilityLabel="Nearby Voice"
      accessibilityState={{ checked: live, disabled, busy: Boolean(pending) }} accessibilityValue={{ text: status }}
      accessibilityHint={live ? 'Tap to leave Nearby Voice. Hold for voice options.' : blocked ? 'Nearby Voice needs active directions and the map in view' : 'Shares your nearby presence and joins Nearby Voice'}
      disabled={disabled} active={live} onPress={blocked && onBlocked ? onBlocked : onToggle}
      onLongPress={live ? onVoiceOptions : undefined}
      accessibilityActions={live && onVoiceOptions ? [{ name: 'longpress', label: 'More Nearby Voice options' }] : undefined}
      onAccessibilityAction={(event) => { if (live && event.nativeEvent.actionName === 'longpress') onVoiceOptions?.(); }}
      tone={showStatusGlow ? selectMapNoticeTone(issueTone, pending ? 'warning' : null, live ? 'positive' : null) : null}
      glowTestID="navigation-nearby-glow">
      {(color) => pending ? <ActivityIndicator size="small" color={color} /> : <NearbyRidersIcon size={24} color={color} />}
    </IOSMapControlTile>
  );
  return (
    <Pressable
      testID="navigation-nearby-switch"
      style={({ pressed }) => [styles.navigationActionButton, bottom !== undefined && [styles.navigationNearbySwitch, { bottom }], live && styles.navigationActionButtonActive, !pending && blocked && styles.navigationNearbyUnavailable, pressed && styles.navigationActionButtonPressed]}
      accessibilityRole="switch"
      accessibilityLabel="Nearby Voice"
      accessibilityState={{ checked: live, disabled, busy: Boolean(pending) }}
      accessibilityHint={live ? 'Leaves Nearby Voice and stops sharing your nearby presence without ending directions' : blocked && onBlocked ? 'Explains why joining is unavailable' : 'Shares your nearby presence and joins Nearby Voice'}
      accessibilityValue={{ text: status }}
      disabled={disabled}
      onPress={blocked && onBlocked ? onBlocked : onToggle}
    >
      {pending ? <ActivityIndicator size="small" color={foreground} /> : <NearbyRidersIcon size={24} color={foreground} />}
      {showStatusGlow ? <MapControlGlow tone={selectMapNoticeTone(issueTone, pending ? 'warning' : null, live ? 'positive' : null)}
        night={night} testID="navigation-nearby-glow" /> : null}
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
  hazardQueued = false,
}: {
  nearbyControl?: React.ReactNode;
  leftHazard?: boolean;
  hazardQueued?: boolean;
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
  const { night } = useNavigationPalette();
  const showOverview = following;
  const hazard = canReport ? (
    <Pressable
      testID="navigation-hazard"
      style={({ pressed }) => [styles.navigationActionButton, styles.navigationActionHazard, pressed && styles.navigationActionButtonPressed]}
      onPress={() => { haptics.tap(); onReport(); }}
      accessibilityRole="button"
      accessibilityLabel={ROAD_REPORT_LABEL}
    >
      <RoadHazardIcon size={24} />
      {hazardQueued ? <MapControlGlow tone="warning" night={night} testID="navigation-hazard-glow" /> : null}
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
