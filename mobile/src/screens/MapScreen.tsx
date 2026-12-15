// The public presence response intentionally returns rider IDs, not other
// riders' exact coordinates. The map therefore plots only coordinates the
// current rider is allowed to know: their own fix, selected destinations,
// aggregate hazard reports, and fresh private-ride coordinates explicitly
// shared by current ride members. Public nearby riders remain a count rather
// than being placed at invented bearings.
//
// Public map and private ride hosting share this one mounted screen. The
// bottom Map and Ride tabs switch the route's segment parameter rather than
// mounting a second map instance, which keeps map billing/state predictable
// and matches the PWA's tab-owned interaction model.
import * as React from 'react';
import { ROAD_REPORT_HINT, ROAD_REPORT_LABEL, RoadHazardIcon } from '../components/RoadHazardIcon';
import { AccessibilityInfo, ActivityIndicator, BackHandler, Platform, View, Text, Pressable, Alert, Linking, Share, StatusBar, StyleSheet, useColorScheme, useWindowDimensions } from 'react-native';
import { useFocusEffect, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Location from 'expo-location';
import MapView, { Marker, Polyline } from 'react-native-maps';
import type { RootStackParamList, TabParamList } from '../navigation';
import { HIDDEN_TAB_BAR_STYLE, TAB_BAR_STYLE } from '../navigation/tabBarStyle';
import { useAuth } from '../auth/AuthContext';
import { colors as adaptiveColors, darkColors, spacing, MIN_TOUCH_TARGET, pressedFeedback } from '../theme';
import { BOTTOM_BAR_HEIGHT, HUD_ACTION_HEIGHT, MAP_ACTION_SIZE, NAVIGATION_SPEED_SIZE, NAVIGATION_SUMMARY_BASE_HEIGHT, styles as defaultStyles, nightStyles } from './MapScreen.styles';
import { RideBar } from '../ride/RideBar';
import { saveGuidedRideHistory } from '../ride/rideHistory';
import { useRide } from '../ride/RideContext';
import { ProximityVoice } from '../voice/ProximityVoice';
import { LaunchCover } from './LaunchCover';
import { HostPanel } from '../ride/HostPanel';
import { useSharedDestination } from './useSharedDestination';
import { resolveFreshRouteOrigin, useMapDeviceLocation } from './useMapDeviceLocation';
import { useDeferredMapLink } from '../navigation/SupportInboxLink';
import { useSettings } from '../settings/SettingsContext';
import { MapDrawer } from './MapDrawer';
import type { PlaceSearchHandle } from './PlaceSearchBar';
import { NavigationMusicControls } from './NavigationMusicControls';
import { IOSMapControlTile, IOSMapHazardTile, IOSMapStatusTile, iosMapTilePosition } from './IOSMapControlTile';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { useFriends } from '../friends/FriendsContext';
import { newPlaceSearchSession, type PlaceResult } from '../api/places';
import { HazardReportSheet } from './HazardReportSheet';
import type { HazardReport } from '@rider-comms/shared';
import { useRoutePreviewHazards } from './useRoutePreviewHazards';
import { useBrowseMapLocation } from './useBrowseMapLocation';
import { useBrowseMapRecentre } from './useBrowseMapRecentre';
import { HazardDetailCard } from '../components/HazardDetailCard';
import { useTripLiveActivity } from './useNavigationLiveActivity';
import { NavigationTurnMarker } from './NavigationTurnMarker';
import { simplifyRoutePath } from '../navigationRoadEvents';
import { isNavigationGpsNotice } from '../navigationGpsHealth';
import { buildNavigationProviderUrl, openNavigationUrl } from '../navigationLinks';
import type { NavigationTarget } from '../navigationLinks';
import { useMovementSafety, useMovementPace } from '../safety/MovementSafetyContext';
import { useVoiceMute } from '../voice/VoiceMuteContext';
import { useDarkOutside } from './useDarkOutside';
import { NavigationRouteOverlay } from './NavigationRouteOverlay';
import { useMapActionIssues } from './useMapActionIssues';
import { MapControlGlow, MapHeaderEdgeGlow, MapHeaderWarning, MAP_HEADER_BUTTON_SIZE, mapNoticeColor, selectMapNoticeTone, type MapNoticeTone } from './MapHeaderWarning';
import { MapSelfRiderCard, useMapSelfRiderCard } from './MapSelfRiderCard';
import { NearbyRidersIcon } from '../components/NearbyRidersIcon';
import { navigationProviderLabel } from '../navigationPreference';
import { formatNavigationDistance } from '../navigationGuidance';
import { RiderAvatar } from '../components/RiderAvatar';
import { HazardMarker, NavigationPuckMarker, SmoothSelfMarker, SmoothRideMemberMarker, riderPuckScale, selfMarkerLocationLabel } from './mapMarkers';
import { RegroupChip, RegroupMarker, isRegroupSpot, regroupTitle } from './RegroupPoint';
import { AnnouncementBanner, useAnnouncement } from './AnnouncementBanner';
import { RidingHud } from './RidingHud';
import { NavigationBanner, NavigationControls, NavigationNearbySwitch, NavigationRecentreButton, NavigationSpeedBadge, NavigationTripSummary, mapControlNoticeTone, selectNavigationMapControlNotice, type NavigationMapControlNotice } from './NavigationOverlay';
import { GLANCE_TEXT_MAX_SCALE, NavigationNightContext } from '../navigationTone';
import { ArrivalCard, DestinationCard, RoutePreviewSheet, RoutePreviewTopBar } from './MapPlaceCards';
import type { RouteAvoidance } from '../routeOptionsPreference';
import { MAX_SHARED_RIDE_ROUTE_POINTS, NAV_OFF_ROUTE_MAX_ACCURACY_M, RIDE_LOCATION_FRESH_MS, navigationManeuverArrow, regroupAnnouncement, rideBatteryAnnouncements, rideDropAnnouncements, routeTrafficDelayText, navigationEtaShareText, routeShareText, routeTrafficLines, type RouteStyle, rideMemberLastSeenAgo, type RegroupPoint, type RideBatteryState, type RideDropState } from '@rider-comms/shared';
import { speakNavigationPrompt } from '../audio/navigationSpeech';
import { useRideProfiles } from './useRideProfiles';
import { queuedReportsText, useHazardReports } from './useHazardReports';
import { StopsOnTheWaySheet } from './StopsOnTheWaySheet';
import { useNavigationSummary } from './useNavigationSummary';
import { usePresence } from './usePresence';
import { isRouteDestination, useInAppNavigation } from './useInAppNavigation';
import { IOS_ROUTE_STOP_LIMIT } from './navigationStopPolicy';
import { RouteStopPins } from './RouteStopPins';
import { RoutePreviewMapLabels } from './RoutePreviewMapLabels';
import { haptics } from '../haptics';
import { canDropPin, droppedPinPlace } from '../search/droppedPin';
import { mapFeaturePlace } from '../search/mapPlaceSelection';
import { CURATED_ROUTES } from '../routes/curatedRoutes';

const RIDE_MARKER_REFRESH_MS = 10_000;
const DEFAULT_REGION = {
  latitude: 51.5074,
  longitude: -0.1278,
  latitudeDelta: 0.16,
  longitudeDelta: 0.16,
};
const FOCUSED_REGION_DELTA = 0.025;

type Segment = 'public' | 'host';

/** The route line, as Google Maps draws it: the chosen way wide blue on a
 * darker edge, other ways grey, traffic orange and red (PWA: ROUTE_LINE in
 * 17-navigation.js). */
const ROUTE_LINE = {
  chosen: { fill: '#1A73E8', casing: '#0B4FB3', width: 9, casingWidth: 13 },
  other: { fill: '#A9B4BA', casing: '#7F8C93', width: 7, casingWidth: 10 },
  traffic: { slow: '#F29900', jam: '#D93025' },
} as const;

// Publish the retained voice retry into the existing guidance banner, not
// a second floating card. The ref keeps the action current without a loop
// when ProximityVoice creates a new retry handler on each render.
function NavigationVoiceIssue({ message, warning, onRetry, onIssue }: {
  message: string;
  warning: boolean;
  onRetry: () => void;
  onIssue: React.Dispatch<React.SetStateAction<NavigationMapControlNotice | null>>;
}): null {
  const retry = React.useRef(onRetry);
  retry.current = onRetry;
  React.useEffect(() => {
    onIssue({ source: 'nearby', tone: warning ? 'warning' : 'error', message, onRetry: () => retry.current() });
    return () => onIssue(null);
  }, [message, warning, onIssue]);
  return null;
}

export function MapScreen(): React.JSX.Element {
  const mapFocused = useIsFocused();
  const colorScheme = useColorScheme();
  const { client, riderId } = useAuth();
  const { activeRide, rideLocations, rideLocationsUnreachable, roster, shareRideLocation, setRegroupPoint, setSharedRideRoute } = useRide();
  const regroup = activeRide?.regroup ?? null;
  const hostRoute = Platform.OS === 'ios' ? activeRide?.sharedRoute ?? null : null;
  const [regroupError, setRegroupError] = React.useState(false);
  const [regroupSaving, setRegroupSaving] = React.useState(false);
  const { shareLocation, setShareLocation, unitSystem, navigationProvider, routeAvoidance, setRouteAvoidance, spokenDirections, avatarId, displayName, riderVehicle } = useSettings();
  const cyclingRoute = Platform.OS === 'ios' && riderVehicle === 'pedal_bike';
  // An external handoff can't preserve our verified motorway constraint.
  const mustRouteInApp = cyclingRoute || (Platform.OS === 'ios' && routeAvoidance.highways);
  const { lockedForSafety, movementState, locationAccess, refreshTracking } = useMovementSafety();
  const movementPace = useMovementPace();
  const announcement = useAnnouncement(React.useCallback(() => client.getCurrentAnnouncement(), [client]));
  const { muted: voiceMuted, toggleMuted: toggleVoiceMuted, voiceConnected } = useVoiceMute();
  const [rideBarHeight, setRideBarHeight] = React.useState(0);
  // The Where to drawer (PWA: #mapDrawer) and its resting height.
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const drawerSearchRef = React.useRef<PlaceSearchHandle>(null);
  const [drawerPeek, setDrawerPeek] = React.useState(0);
  const { incomingRequests, unreadMessageCount } = useFriends();
  const insets = useSafeAreaInsets();
  const { height: viewportHeight } = useWindowDimensions();
  const route = useRoute<RouteProp<TabParamList, 'Map'>>();
  const navigation = useNavigation<BottomTabNavigationProp<TabParamList, 'Map'>>();
  // The Menu is a root stack screen; Map sits in the tabs inside it.
  const rootNavigation = navigation.getParent<NativeStackNavigationProp<RootStackParamList>>();
  const [segment, setSegment] = React.useState<Segment>(route.params?.segment ?? 'public');
  const [scenicRouteIssue, setScenicRouteIssue] = React.useState<string | null>(null);
  const [directionsIssue, setDirectionsIssue] = React.useState<{ targetKey: string; message: string } | null>(null);
  const directionsRequest = React.useRef(0);
  const scenicRequest = React.useRef(0);
  const [error, setError] = React.useState<string | null>(null);
  const mapActionScope = React.useRef({ key: '', enabled: false });
  const { begin: beginActionIssue, issueFor: mapActionIssueFor } = useMapActionIssues(mapActionScope);
  const [tripNearbyOpen, setTripNearbyOpen] = React.useState(false);
  const [voiceNoticeTone, setVoiceNoticeTone] = React.useState<MapNoticeTone | null>(null);
  const [musicNotice, setMusicNotice] = React.useState<{ message: string; warning: boolean } | null>(null);
  const musicIssue = musicNotice?.message ?? null;
  const setMusicIssue = React.useCallback((message: string | null, warning = false) => {
    setMusicNotice(current => current?.message === message && current.warning === warning
      ? current : message ? { message, warning } : null);
  }, []);
  const [inlineWarningHeight, setInlineWarningHeight] = React.useState(0);
  const [nearbyRouteHint, setNearbyRouteHint] = React.useState(false);
  const [destinationSearchRequest, setDestinationSearchRequest] = React.useState(0);
  const { currentLocation, currentLocationRef, currentLocationAccuracy, currentLocationAccuracyRef, beginRequest, isRequestCurrent,
    publishFix, publishRequestedFix, latestFix, searchLocation } = useMapDeviceLocation();
  const [selectedPlace, setSelectedPlace] = React.useState<PlaceResult | null>(null);
  const [destinationEta, setDestinationEta] = React.useState<{ distanceMeters: number; durationSeconds: number } | null>(null);
  const [destinationEtaUnavailable, setDestinationEtaUnavailable] = React.useState(false);
  const destinationEtaRequestId = React.useRef(0);
  const [navigationTarget, setNavigationTarget] = React.useState<NavigationTarget | null>(null);
  const [navigationBannerHeight, setNavigationBannerHeight] = React.useState(166);
  const [musicStripeHeight, setMusicStripeHeight] = React.useState(0);
  const [navigationBannerMainHeight, setNavigationBannerMainHeight] = React.useState(0);
  const [navigationSummaryHeight, setNavigationSummaryHeight] = React.useState(NAVIGATION_SUMMARY_BASE_HEIGHT);
  const [iosTripOptionsRequest, setIosTripOptionsRequest] = React.useState(0);
  const [reduceMotionEnabled, setReduceMotionEnabled] = React.useState(false);
  const [mapReady, setMapReady] = React.useState(false);
  const [puckScale, setPuckScale] = React.useState(() => Platform.OS === 'ios' ? riderPuckScale(DEFAULT_REGION.latitudeDelta) : 1);
  const rideProfiles = useRideProfiles(client, riderId, roster);
  const [markerNow, setMarkerNow] = React.useState(() => Date.now());
  const mapRef = React.useRef<MapView | null>(null);
  const centredOnFirstFix = React.useRef(false);

  React.useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotionEnabled(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotionEnabled);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);


  const ownRideLocation = rideLocations.find((location) => location.riderId === riderId);

  const focusCoordinate = React.useCallback((target: { lat: number; lon: number }, delta = FOCUSED_REGION_DELTA) => {
    mapRef.current?.animateToRegion({
      latitude: target.lat,
      longitude: target.lon,
      latitudeDelta: delta,
      longitudeDelta: delta,
    }, 450);
  }, []);

  const requestCurrentLocation = React.useCallback(async (
    showSettingsPrompt = true,
    accuracy: Location.Accuracy = Location.Accuracy.Balanced,
    refreshMovementTracking = true,
    permissionMode: 'request' | 'check' = 'request',
    preferRecentFix = false,
    onSettingsRecovery?: () => void,
  ): Promise<{ lat: number; lon: number; accuracyMeters: number; recordedAt: number } | null> => {
    const run = beginRequest();
    if (!isRequestCurrent(run)) return null;
    try {
      // Passive refresh must not put up a system prompt if permission changed.
      const permission = permissionMode === 'check'
        ? await Location.getForegroundPermissionsAsync()
        : await Location.requestForegroundPermissionsAsync();
      if (!isRequestCurrent(run)) return null;
      if (!permission.granted) {
        if (!permission.canAskAgain && showSettingsPrompt) {
          onSettingsRecovery?.();
          Alert.alert(
            'Location is blocked',
            'Allow location in your device settings to search nearby and use location-based map tools. Your position stays private unless sharing is enabled.',
            [
              { text: 'Not now', style: 'cancel' },
              { text: 'Open settings', onPress: () => void Linking.openSettings() },
            ]
          );
        }
        return null;
      }
      const recent = preferRecentFix
        ? await Location.getLastKnownPositionAsync({ maxAge: 5_000, requiredAccuracy: 50 }).catch(() => null)
        : null;
      if (!isRequestCurrent(run)) return null;
      const result = recent ?? await Location.getCurrentPositionAsync({ accuracy });
      if (!isRequestCurrent(run)) return null;
      const next = {
        lat: result.coords.latitude,
        lon: result.coords.longitude,
        accuracyMeters: result.coords.accuracy ?? Number.POSITIVE_INFINITY,
        recordedAt: result.timestamp,
      };
      if (!publishRequestedFix(next, run)) return null;
      if (refreshMovementTracking) await refreshTracking();
      return isRequestCurrent(run) ? (Platform.OS === 'ios' ? latestFix() : next) : null;
    } catch {
      return null;
    }
    // refreshTracking forwards to the provider's latest start function through
    // a ref, so an earlier copy is never stale; listing it would recreate this
    // callback (and re-run everything keyed on it) on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beginRequest, isRequestCurrent, latestFix, publishRequestedFix]);

  React.useEffect(() => {
    let cancelled = false;
    const run = beginRequest();
    void Location.getForegroundPermissionsAsync().then((permission) => {
      if (!cancelled && isRequestCurrent(run) && permission.granted) {
        void requestCurrentLocation(false, Location.Accuracy.Balanced, true, 'check');
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [beginRequest, isRequestCurrent, requestCurrentLocation]);

  React.useEffect(() => {
    if (!mapReady || segment !== 'public' || !currentLocation || centredOnFirstFix.current || navigationTarget || selectedPlace) return;
    centredOnFirstFix.current = true;
    focusCoordinate(currentLocation);
  }, [currentLocation, focusCoordinate, mapReady, navigationTarget, segment, selectedPlace]);

  // Dark basemap from sunset to sunrise, even with the phone in light mode.
  const darkOutside = useDarkOutside(currentLocation);
  const mapIsDark = colorScheme === 'dark' || darkOutside;
  const mapChromeNight = Platform.OS === 'ios' && (segment === 'public' || lockedForSafety) && mapIsDark;
  const colors = mapChromeNight ? darkColors : adaptiveColors;
  const styles = mapChromeNight ? nightStyles : defaultStyles;

  const hasCurrentLocation = currentLocation !== null;
  const [stopsSheetOpen, setStopsSheetOpen] = React.useState(false);
  // Report confirmations are spoken too, like other riding prompts, since
  // riders often report from the riding display without looking down.
  const hazardSpeech = React.useRef({ speak: spokenDirections });
  const announceHazardReport = React.useCallback((text: string) => {
    AccessibilityInfo.announceForAccessibility(text);
    if (hazardSpeech.current.speak) speakNavigationPrompt(text);
  }, []);
  const requestCurrentLocationForHazardReport = React.useCallback(
    (onSettingsRecovery?: () => void) => requestCurrentLocation(true, Location.Accuracy.Balanced, true, 'request', false, onSettingsRecovery),
    [requestCurrentLocation],
  );
  const {
    hazards,
    selectedHazardId,
    setSelectedHazardId,
    selectedHazard,
    reportSheetOpen,
    openReportSheet,
    closeReportSheet,
    handleReport,
    handleVote,
    reportNotice: hazardReportNotice,
    queuedReportCount,
  } = useHazardReports(client, hasCurrentLocation, currentLocationRef, requestCurrentLocationForHazardReport, announceHazardReport, riderId, beginActionIssue);

  const {
    activeRoute,
    navigationDestination,
    navigationStepIndex,
    navigationLoading,
    navigationNotice,
    navigationMuted,
    setNavigationMuted,
    navigationFollowing,
    navigationSpeedMps,
    navigationPuck,
    navigationRouteLine,
    navigationTrafficLines,
    currentNavigationStep,
    fitRoute,
    focusNavigationCamera,
    finishInAppNavigation,
    navigationArrival,
    dismissNavigationArrival,
    startInAppNavigation,
    startCuratedNavigation,
    curatedRemainingStops,
    curatedStopPins,
    stopFollowingRoute,
    resumeFollowingRoute,
    routePreview,
    routePreviewStopIssue,
    dismissRoutePreviewStopIssue,
    chooseRoutePreview,
    startRoutePreview,
    closeRoutePreview,
    replanRoutePreview,
    setRoutePreviewStyle,
    removeRoutePreviewStop,
    findStopsOnTheWay,
    addNavigationStop,
    skipNavigationStop,
    navigationStop,
    navigationStops,
    editingRouteStops,
    moveRouteStop,
    removeRouteStop,
  } = useInAppNavigation(
    client,
    mapRef,
    mapReady,
    reduceMotionEnabled,
    insets,
    spacing,
    viewportHeight,
    navigationBannerHeight,
    navigationSummaryHeight,
    unitSystem,
    currentLocation,
    currentLocationAccuracyRef,
    requestCurrentLocation,
    publishFix,
    setSelectedPlace,
    setNavigationTarget,
    setSelectedHazardId,
    routeAvoidance,
    spokenDirections,
    lockedForSafety,
    cyclingRoute ? 'cycle' : 'drive',
  );

  const [activeVoiceIssue, setActiveVoiceIssue] = React.useState<NavigationMapControlNotice | null>(null);
  const canJoinNearbyOnMap = !lockedForSafety && (Platform.OS !== 'ios'
    || (mapFocused && Boolean(activeRoute)));
  const { publicLive, ridersInZone, nearbyJoinStatus, nearbyResumeVersion, handleNearbyToggle } = usePresence(
    client,
    activeRide,
    shareLocation,
    setShareLocation,
    !canJoinNearbyOnMap,
    riderId,
    requestCurrentLocation,
    setError,
    Platform.OS !== 'ios' || Boolean(activeRoute),
    beginActionIssue,
  );
  const nearbyTogglePending = nearbyJoinStatus !== null;
  const nearbyDuringGuidance = React.useRef(false);
  const guidanceWasActive = React.useRef(false);
  React.useEffect(() => {
    if (activeRoute && !guidanceWasActive.current) nearbyDuringGuidance.current = false;
    guidanceWasActive.current = Boolean(activeRoute);
    if (activeRoute && publicLive) nearbyDuringGuidance.current = true;
  }, [activeRoute, publicLive]);
  const tripNearbyAvailable = Platform.OS === 'ios' && publicLive && canJoinNearbyOnMap;
  const tripNearbyAllowed = React.useRef(tripNearbyAvailable);
  tripNearbyAllowed.current = tripNearbyAvailable;
  const openTripNearby = React.useCallback(() => {
    if (tripNearbyAllowed.current) setTripNearbyOpen(true);
  }, []);
  const closeTripNearby = React.useCallback(() => setTripNearbyOpen(false), []);
  React.useEffect(() => {
    if (!tripNearbyAvailable) closeTripNearby();
  }, [closeTripNearby, tripNearbyAvailable]);

  const hasStopRoute = Boolean(activeRoute || routePreview);
  const manualStops = activeRoute ? navigationStops : routePreview?.stops ?? [];
  // Reserve the short Then row so the badge stays still when it appears.
  // Reserve room for the longest right rail so alerts and controls don't
  // collide when Nearby Voice connects and adds the microphone button.
  const speedTopCandidate = Math.max(navigationBannerHeight + musicStripeHeight, navigationBannerMainHeight + 40) + spacing.sm;
  const rightRailHeight = 2 * (MAP_ACTION_SIZE + spacing.sm);
  const speedTop = Platform.OS === 'ios' && navigationBannerMainHeight > 0
    && speedTopCandidate + NAVIGATION_SPEED_SIZE + MAP_ACTION_SIZE + rightRailHeight
      + spacing.md + 2 * spacing.sm + navigationSummaryHeight <= viewportHeight ? speedTopCandidate : undefined;

  const allowsExtraStops = Platform.OS !== 'ios' || manualStops.length < IOS_ROUTE_STOP_LIMIT;
  const canAddRouteStop = allowsExtraStops && !editingRouteStops && !navigationLoading && !lockedForSafety;
  React.useEffect(() => {
    if (lockedForSafety || !hasStopRoute || segment !== 'public') setStopsSheetOpen(false);
  }, [hasStopRoute, lockedForSafety, segment]);
  const stopSearchDestination = activeRoute ? navigationDestination : routePreview?.target ?? null;
  const findNamedStops = React.useCallback(async (query: string) => {
    const { suggestions } = await client.suggestPlaces(query, currentLocationRef.current, newPlaceSearchSession());
    return suggestions.flatMap(({ id, name, address, mapCoordinate }) =>
      mapCoordinate && Number.isFinite(mapCoordinate.lat) && Number.isFinite(mapCoordinate.lon)
        && !isRouteDestination({ ...mapCoordinate, name }, stopSearchDestination)
        ? [{ id, name, address, lat: mapCoordinate.lat, lon: mapCoordinate.lon }]
        : [],
    );
  }, [client, currentLocationRef, stopSearchDestination]);

  // During turn-by-turn guidance the selected rider avatar must follow the
  // device's live high-accuracy fix, not the slower ride-location round trip.
  // Other riders still use the consented private-ride location feed below.
  // Ride markers age with the clock, and so does the arrival time while
  // the rider waits at lights with no new fix.
  const navigatingNow = Boolean(activeRoute);
  React.useEffect(() => {
    if (!rideLocations.length && !navigatingNow) return;
    setMarkerNow(Date.now());
    const timer = setInterval(() => setMarkerNow(Date.now()), RIDE_MARKER_REFRESH_MS);
    return () => clearInterval(timer);
  }, [rideLocations.length, navigatingNow]);
  const iosBrowsingMap = Platform.OS === 'ios' && mapFocused && segment === 'public' && !activeRoute;
  const canSaveGuidedRide = iosBrowsingMap && Boolean(riderId && navigationArrival && navigationArrival.seconds >= 60);
  const browseFix = useBrowseMapLocation(iosBrowsingMap);
  React.useEffect(() => {
    if (!browseFix) return;
    publishFix({ lat: browseFix.lat, lon: browseFix.lon, accuracyMeters: browseFix.accuracy, recordedAt: browseFix.timestamp }, true);
  }, [browseFix, publishFix]);
  const canSaveGuidedRideRef = React.useRef({ allowed: canSaveGuidedRide, riderId, navigationArrival });
  canSaveGuidedRideRef.current = { allowed: canSaveGuidedRide, riderId, navigationArrival };
  const recentrePermissionError = 'Allow location access in iPhone settings to centre the map.';
  const recentreLocationError = 'Can’t confirm your location yet. Try again in a moment.';
  function clearRecentreFailure() {
    setError(current => current === recentrePermissionError || current === recentreLocationError ? null : current);
  }
  function markRecentreFailure(reason: 'permission' | 'location') {
    setError(reason === 'permission' ? recentrePermissionError : recentreLocationError);
  }
  const browseRecentre = useBrowseMapRecentre(iosBrowsingMap && !routePreview && !navigationTarget && !selectedPlace && !navigationArrival, browseFix, (fix) => {
    centredOnFirstFix.current = true;
    clearRecentreFailure();
    const location = publishFix({ lat: fix.lat, lon: fix.lon, accuracyMeters: fix.accuracy, recordedAt: fix.timestamp });
    if (location) focusCoordinate(location);
    if (locationAccess !== 'granted') void refreshTracking();
  }, markRecentreFailure);
  const mapFix = latestFix();
  const guidanceRecentre = useBrowseMapRecentre(
    Platform.OS === 'ios' && mapFocused && Boolean(activeRoute && currentNavigationStep),
    mapFix ? { lat: mapFix.lat, lon: mapFix.lon, accuracy: mapFix.accuracyMeters, timestamp: mapFix.recordedAt } : null,
    (fix) => {
      if (!activeRoute || !currentNavigationStep) return;
      clearRecentreFailure();
      resumeFollowingRoute();
      focusNavigationCamera(fix, activeRoute, navigationStepIndex, null, navigationSpeedMps, 0, 'recentre');
    },
    markRecentreFailure, NAV_OFF_ROUTE_MAX_ACCURACY_M,
  );
  const selfMapLocation = Platform.OS === 'ios'
    ? currentLocation
    : activeRoute && currentLocation
      ? currentLocation
      : ownRideLocation
        ? { lat: ownRideLocation.lat, lon: ownRideLocation.lon }
        : currentLocation;
  const ownRideLocationFresh = Boolean(
    ownRideLocation && markerNow - ownRideLocation.updatedAt <= RIDE_LOCATION_FRESH_MS,
  );
  const selfMapStatus = publicLive || (shareRideLocation && ownRideLocationFresh)
    ? 'online'
    : ownRideLocation && !ownRideLocationFresh
      ? 'stale'
      : 'none';

  // A shared invite prefills Join without switching away from guidance.
  const [inviteCode, setInviteCode] = React.useState<string | null>(null);
  const openRideInvite = React.useCallback((code: string) => {
    setInviteCode(code);
    setSegment('host');
    setDrawerOpen(false);
  }, []);
  const deferIncomingMapSelection = Boolean(activeRoute || navigationArrival) || lockedForSafety || !mapFocused;
  const openSupportInbox = React.useCallback(() => rootNavigation?.navigate('MemberInbox', { fromSupportLink: true }), [rootNavigation]);
  useDeferredMapLink(route.name === 'Map', deferIncomingMapSelection, openRideInvite, rootNavigation ? openSupportInbox : undefined);

  // The tab bar gives the map the whole screen during turn-by-turn
  // navigation (and while moving, see Tabs in navigation/index.tsx).
  React.useEffect(() => {
    navigation.setOptions({ tabBarStyle: activeRoute || lockedForSafety ? HIDDEN_TAB_BAR_STYLE : TAB_BAR_STYLE });
  }, [activeRoute, lockedForSafety, navigation]);

  // Reacts to the "Group Ride" tab bar shortcut (see navigation/index.tsx),
  // which navigates here with a fresh `at` nonce each press so a repeat tap
  // back to the same segment still switches even if the user had since
  // flipped the in-screen toggle to something else.
  React.useEffect(() => {
    if (route.params?.segment) {
      setSegment(route.params.segment);
      setDrawerOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.at]);

  const clearSharedDestinationParams = React.useCallback(() => {
    navigation.setParams({ lat: undefined, lon: undefined, label: undefined });
  }, [navigation]);
  const openSharedDestination = React.useCallback((target: NavigationTarget) => {
    closeRoutePreview();
    setSegment('public');
    setDrawerOpen(false);
    setSelectedPlace(null);
    setSelectedHazardId(null);
    setNavigationTarget(target);
  }, [closeRoutePreview, setSelectedHazardId]);
  useSharedDestination(route.params ?? {}, deferIncomingMapSelection, clearSharedDestinationParams, openSharedDestination);

  React.useEffect(() => {
    const id = route.params?.curatedRouteId;
    if (!id) return;
    const curated = CURATED_ROUTES.find((item) => item.id === id);
    // Consume the one-shot selection. Otherwise later Map tab presses could
    // accidentally restart the previous scenic route.
    navigation.setParams({ curatedRouteId: undefined });
    const unavailable = 'The selected scenic route is no longer in the reviewed catalogue.';
    setScenicRouteIssue(Platform.OS === 'ios' && !curated ? unavailable : null);
    const request = ++scenicRequest.current;
    if (curated) {
      // This selection came from Routes rather than a live map button, so
      // report it in the existing scenic banner without lighting another control.
      void startCuratedNavigation(curated, Platform.OS === 'ios' ? (message) => {
        if (request === scenicRequest.current && !lockedForSafety) setScenicRouteIssue(message);
      } : undefined);
    }
    else if (Platform.OS !== 'ios') Alert.alert('Route unavailable', unavailable);
    // A new selection supplies an `at` nonce even if the Map tab is already mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.at, route.params?.curatedRouteId]);

  React.useEffect(() => {
    if (!mapReady || segment !== 'public') return;
    const target = navigationTarget ?? selectedPlace;
    if (target) focusCoordinate(target);
  }, [focusCoordinate, mapReady, navigationTarget, segment, selectedPlace]);

  const {
    upcomingNavigationStep,
    followingNavigationStep,
    navigationRoadAlerts,
    navigationGuidanceInstruction,
    navigationGlanceAction,
    navigationRoadName,
    distanceToCurrentStepEnd,
    remainingNavigationMeters,
    remainingNavigationSeconds,
  } = useNavigationSummary(
    activeRoute,
    navigationStepIndex,
    navigationDestination,
    currentLocation,
    navigationNotice,
    hazards,
    currentLocationAccuracy,
  );
  const visibleMapHazards = React.useMemo(() => {
    if (!activeRoute) return hazards;
    const visibleIds = new Set(navigationRoadAlerts.map((alert) => alert.hazard.id));
    if (selectedHazardId) visibleIds.add(selectedHazardId);
    return hazards.filter((hazard) => visibleIds.has(hazard.id));
  }, [activeRoute, hazards, navigationRoadAlerts, selectedHazardId]);

  const selectedDestination: NavigationTarget | null = navigationTarget ?? (selectedPlace
    ? { lat: selectedPlace.lat, lon: selectedPlace.lon, label: selectedPlace.name }
    : null);
  const selectedIsRegroup = isRegroupSpot(regroup, selectedDestination);
  const selectedDestinationSubtitle = selectedIsRegroup
    ? 'Regroup point · set by the host'
    : navigationTarget
      ? `${navigationTarget.lat.toFixed(5)}, ${navigationTarget.lon.toFixed(5)}`
      : selectedPlace?.address ?? '';
  const selectedDestinationProvider = cyclingRoute ? 'Cycling directions in Rider Comms' : mustRouteInApp || navigationProvider === 'in_app'
    ? 'In Rider Comms'
    : `Open in ${navigationProviderLabel(navigationProvider)}`;

  const navigationArrivalLabel = new Date(Date.now() + remainingNavigationSeconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const shareActiveRideRoute = React.useCallback(() => {
    if (!activeRide?.isHost || !activeRoute || !navigationDestination) return;
    const compact = (point: { lat: number; lon: number }) => ({
      lat: Number(point.lat.toFixed(5)), lon: Number(point.lon.toFixed(5)),
    });
    const route = {
      points: simplifyRoutePath(activeRoute.coordinates, MAX_SHARED_RIDE_ROUTE_POINTS).map(compact),
      destination: { ...compact(navigationDestination), label: navigationDestination.label ?? '' },
    };
    Alert.alert('Share route with this ride?', 'Current ride members can see the route and its starting location. You can clear it from Group Ride.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Share route', onPress: () => {
        void setSharedRideRoute(route).then((ok) => {
          if (ok) haptics.success();
          else Alert.alert('Route not shared', 'Check your connection or ride membership, then try again.');
        });
      } },
    ]);
  }, [activeRide, activeRoute, navigationDestination, setSharedRideRoute]);

  // The Android Ride Safe lock keeps the expanded trip controls out of view.
  const tripDetails = React.useMemo(() => (activeRoute && !lockedForSafety ? {
    upcomingSteps: activeRoute.steps.slice(navigationStepIndex + 1),
    distanceToUpcomingTurn: distanceToCurrentStepEnd,
    onOpenNearbyRiders: tripNearbyAvailable ? openTripNearby : undefined,
    destinationLabel: navigationDestination?.label ?? '',
    onShareRideRoute: Platform.OS === 'ios' && activeRide?.isHost && navigationDestination ? shareActiveRideRoute : undefined,
    hostRouteLabel: hostRoute && !activeRide?.isHost ? hostRoute.destination.label || 'Group Ride destination' : undefined,
    onAddStop: () => setStopsSheetOpen(true),
    stopLabel: navigationStop?.label ?? null,
    stopEditor: Platform.OS === 'ios' ? {
      stops: navigationStops,
      busy: editingRouteStops,
      onMove: (index: number, direction: -1 | 1) => { void moveRouteStop(index, direction); },
      onRemove: (index: number) => { void removeRouteStop(index); },
      canAdd: canAddRouteStop,
    } : undefined,
    onSkipStop: () => { void skipNavigationStop(); },
    onShareEta: () => {
      const message = navigationEtaShareText(navigationDestination?.label ?? '', navigationArrivalLabel, remainingNavigationMeters, unitSystem);
      void Share.share({ message }).then(() => haptics.success()).catch(() => undefined);
    },
  } : undefined), [activeRoute, lockedForSafety, navigationStepIndex, distanceToCurrentStepEnd, navigationDestination, navigationArrivalLabel, navigationStop, navigationStops, editingRouteStops, canAddRouteStop, moveRouteStop, removeRouteStop, remainingNavigationMeters, skipNavigationStop, unitSystem, tripNearbyAvailable, openTripNearby, activeRide?.isHost, hostRoute, shareActiveRideRoute]);
  useTripLiveActivity(
    activeRoute && currentNavigationStep
      ? {
        maneuver: upcomingNavigationStep ? upcomingNavigationStep.maneuver : 'arrive',
        instruction: navigationGuidanceInstruction,
        distanceLabel: formatNavigationDistance(distanceToCurrentStepEnd, unitSystem),
        arrivalLabel: navigationArrivalLabel,
        progress: activeRoute.distanceMeters > 0 ? 1 - remainingNavigationMeters / activeRoute.distanceMeters : 0,
        gpsUnavailable: isNavigationGpsNotice(navigationNotice),
      }
      : null,
    activeRide ? { riderCount: roster.length, regroupLabel: regroup?.label } : null,
    navigationNotice === 'You’ve arrived.',
    // Within ~250 m of the turn, show every distance change.
    distanceToCurrentStepEnd < 250,
  );

  React.useEffect(() => {
    navigation.setOptions({ tabBarStyle: activeRoute ? { display: 'none' } : undefined });
    return () => navigation.setOptions({ tabBarStyle: undefined });
  }, [activeRoute, navigation]);

  async function centreOnCurrentLocation(): Promise<void> {
    if (Platform.OS === 'ios') {
      await (activeRoute ? guidanceRecentre : browseRecentre).recentre();
      return;
    }
    const location = currentLocation ?? await requestCurrentLocation(true);
    if (!location) return;
    if (activeRoute && currentNavigationStep) {
      resumeFollowingRoute();
      focusNavigationCamera(location, activeRoute, navigationStepIndex);
      return;
    }
    focusCoordinate(location);
  }

  hazardSpeech.current.speak = spokenDirections && !(activeRoute && navigationMuted);

  // A new regroup point from the host is spoken to members with headsets
  // (shared regroupAnnouncement), unless spoken directions are off or the
  // rider has muted navigation. The chip and flag show it on screen too.
  const lastRegroup = React.useRef<{ rideId: string | null; point: RegroupPoint | null | undefined }>({ rideId: null, point: undefined });
  React.useEffect(() => {
    const rideId = activeRide?.rideId ?? null;
    const known = lastRegroup.current.rideId === rideId ? lastRegroup.current.point : undefined;
    lastRegroup.current = { rideId, point: rideId ? regroup : undefined };
    const announcement = regroupAnnouncement(known, regroup, activeRide?.isHost === true);
    if (announcement && spokenDirections && !(activeRoute && navigationMuted)) speakNavigationPrompt(announcement);
    // Only a change to the ride or its regroup point should speak.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRide?.rideId, regroup?.setAt]);

  // A rider whose position stops updating mid-ride (no signal, flat
  // battery, a fall) is called out once, and again when they're back
  // (shared rideDropAnnouncements). Checked only when a fresh set of
  // positions arrives, so this rider's own lost signal never reads as
  // everyone else dropping.
  const rideDrops = React.useRef<{ rideId: string | null; state: RideDropState; battery: RideBatteryState }>({ rideId: null, state: {}, battery: {} });
  React.useEffect(() => {
    const rideId = activeRide?.rideId ?? null;
    if (rideDrops.current.rideId !== rideId) rideDrops.current = { rideId, state: {}, battery: {} };
    if (!rideId) return;
    const names = Object.fromEntries(Object.entries(rideProfiles).map(([id, profile]) => [id, profile.displayName]));
    const others = rideLocations.filter((location) => location.riderId !== riderId);
    const step = rideDropAnnouncements(rideDrops.current.state, others, names, Date.now());
    rideDrops.current.state = step.state;
    // A rider whose phone is nearly flat is called out once too (shared
    // rideBatteryAnnouncements), so the group knows why they may go quiet.
    const battery = rideBatteryAnnouncements(rideDrops.current.battery, others, names);
    rideDrops.current.battery = battery.state;
    const said = [...step.announcements, ...battery.announcements];
    if (said.length === 0) return;
    const message = said.join(' ');
    AccessibilityInfo.announceForAccessibility(message);
    if (spokenDirections && !(activeRoute && navigationMuted)) speakNavigationPrompt(message);
    // Only a new set of positions should be checked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideLocations, activeRide?.rideId]);

  const previewRoutes = routePreview?.routes;
  const previewRouteIndex = routePreview?.index ?? 0;
  const previewLines = React.useMemo(() => previewRoutes?.map((route) =>
    route.coordinates.map((point) => ({ latitude: point.lat, longitude: point.lon }))) ?? [], [previewRoutes]);
  const previewSelectedRoute = previewRoutes?.[previewRouteIndex];
  const previewTrafficLines = React.useMemo(() => previewSelectedRoute
    ? routeTrafficLines(previewSelectedRoute.coordinates, previewSelectedRoute.traffic).map((stretch) => ({
        speed: stretch.speed,
        coordinates: stretch.coordinates.map((point) => ({ latitude: point.lat, longitude: point.lon })),
      }))
    : [], [previewSelectedRoute]);
  const routeLineCoordinates = React.useMemo(
    () => navigationRouteLine?.map((coordinate) => ({ latitude: coordinate.lat, longitude: coordinate.lon })) ?? null,
    [navigationRouteLine],
  );
  const maneuverArrowPath = React.useMemo(() => {
    if (!activeRoute || Platform.OS === 'ios') return null;
    const arrow = navigationManeuverArrow(
      activeRoute.steps[navigationStepIndex]?.coordinates ?? [],
      activeRoute.steps[navigationStepIndex + 1]?.coordinates,
    );
    return arrow ? arrow.path.map((point) => ({ latitude: point.lat, longitude: point.lon })) : null;
  }, [activeRoute, navigationStepIndex]);

  // Picking another place replaces the arrival card.
  const hasSelectedDestination = selectedDestination !== null;
  React.useEffect(() => {
    if (hasSelectedDestination) dismissNavigationArrival();
  }, [dismissNavigationArrival, hasSelectedDestination]);

  // A failed regroup attempt's message belongs to that place only.
  React.useEffect(() => {
    setRegroupError(false);
  }, [selectedDestination?.lat, selectedDestination?.lon]);

  /** Shows the regroup point in the destination card (one tap to route). */
  function showRegroupPoint(): void {
    if (!regroup) return;
    closeRoutePreview();
    setSegment('public');
    setSelectedHazardId(null);
    setSelectedPlace(null);
    setNavigationTarget({ lat: regroup.lat, lon: regroup.lon, label: regroupTitle(regroup) });
  }

  async function toggleRegroupPoint(destination: NavigationTarget, clear: boolean): Promise<void> {
    setRegroupSaving(true);
    setRegroupError(false);
    const saved = await setRegroupPoint(clear ? null : {
      lat: destination.lat,
      lon: destination.lon,
      label: destination.label ?? '',
    });
    setRegroupSaving(false);
    setRegroupError(!saved);
  }

  // Press and hold the map to drop a pin there and get directions, like
  // other map apps; it works without place search (web: dropPin).
  function dropPin(coordinate: { latitude: number; longitude: number }): void {
    if (!canDropPin(lockedForSafety, Boolean(activeRoute))) return;
    haptics.select();
    selectPlace(droppedPinPlace(coordinate.latitude, coordinate.longitude));
  }

  function selectPlace(place: PlaceResult): void {
    closeRoutePreview();
    setNavigationTarget(null);
    setSelectedHazardId(null);
    setSelectedPlace(place);
    focusCoordinate(place);
  }

  // A rider picking a destination could not previously tell how far or how
  // long the drive was until after committing to "Start route" -- fetch a
  // quick driving-time estimate for the destination card itself so that
  // decision can be made up front, same as other map apps' own
  // place cards. currentLocationRef (not the state value) keeps this from
  // refetching on every GPS tick; the request id guards against a stale
  // response landing after the destination changed or was dismissed.
  React.useEffect(() => {
    const requestId = ++destinationEtaRequestId.current;
    if (!selectedDestination) {
      setDestinationEta(null);
      return;
    }
    const target = selectedDestination;
    setDestinationEta(null);
    setDestinationEtaUnavailable(false);
    void (async () => {
      try {
        // A best-effort estimate must not prompt for location just for browsing.
        const origin = currentLocationRef.current ?? await (Platform.OS === 'ios'
          ? requestCurrentLocation(false, Location.Accuracy.Balanced, false, 'check')
          : requestCurrentLocation(true));
        if (requestId !== destinationEtaRequestId.current) return;
        if (!origin) {
          setDestinationEtaUnavailable(true);
          return;
        }
        const from = { lat: origin.lat, lon: origin.lon };
        const route = cyclingRoute ? await client.getCyclingRoute(from, target)
          : await client.getDrivingRoute(from, target, routeAvoidance);
        if (requestId === destinationEtaRequestId.current) {
          setDestinationEta({ distanceMeters: route.distanceMeters, durationSeconds: route.durationSeconds });
        }
      } catch {
        if (requestId === destinationEtaRequestId.current) setDestinationEtaUnavailable(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDestination?.lat, selectedDestination?.lon, client, cyclingRoute, routeAvoidance.highways, routeAvoidance.tolls, routeAvoidance.ferries]);

  /** Only save a preview preference once a route matching it is offered. */
  async function toggleRoutePreviewAvoid(key: keyof RouteAvoidance): Promise<string | null> {
    if (Platform.OS === 'ios' && key === 'ferries' && !routeAvoidance.ferries) {
      return 'Apple Maps routing doesn’t support avoiding ferries. The routes shown and your settings are unchanged.';
    }
    const previous = routeAvoidance;
    const next = { ...previous, [key]: !previous[key] };
    if (await replanRoutePreview(next)) {
      setRouteAvoidance(next);
      return null;
    }
    const message = key === 'highways' && next.highways
      ? 'We couldn’t verify a route without motorways. The route and your setting are unchanged.'
      : 'No route was found with that setting. The route and your setting are unchanged.';
    if (Platform.OS === 'ios') return message;
    Alert.alert('No route found', message);
    return null;
  }

  function toggleNearbyDuringNavigation(): void {
    if (nearbyTogglePending || activeRide) return;
    if (publicLive) {
      void handleNearbyToggle();
      return;
    }
    if (!canJoinNearbyOnMap) return;
    Alert.alert(
      'Join Nearby Voice?',
      'This shares your nearby presence so nearby riders can connect. Your directions will keep going.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Join', onPress: () => void handleNearbyToggle() },
      ],
    );
  }

  /** Hold the navigation voice button: mute, or leave Nearby Voice, without
   * ending the route. */
  function openNavigationVoiceOptions(): void {
    const buttons: Parameters<typeof Alert.alert>[2] = [
      { text: voiceMuted ? 'Unmute microphone' : 'Mute microphone', onPress: toggleVoiceMuted },
      ...(publicLive ? [{ text: 'Leave Nearby Voice', style: 'destructive' as const, onPress: () => void handleNearbyToggle() }] : []),
      { text: 'Cancel', style: 'cancel' as const },
    ];
    Alert.alert(
      publicLive ? 'Nearby Voice' : 'Group ride voice',
      publicLive ? 'Your route keeps going whatever you choose.' : 'Your route keeps going. Leave the ride from the ride screen.',
      buttons,
    );
  }

  /** Fastest, Twisty or No motorways, for this trip only. */
  async function chooseRoutePreviewStyle(style: RouteStyle): Promise<string | null> {
    if (await setRoutePreviewStyle(style)) return null;
    if (Platform.OS === 'ios') return 'No route was found with that style. The routes shown are unchanged.';
    Alert.alert('No route found', 'There’s no way there like that. The routes shown are unchanged.');
    return null;
  }

  function shareRoutePreview(): void {
    if (!routePreview) return;
    const route = routePreview.routes[routePreview.index];
    if (!route) return;
    const arrival = new Date(Date.now() + route.durationSeconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const message = routeShareText(routePreview.target.label ?? '', arrival, route.distanceMeters, unitSystem, route.summary ?? '');
    void Share.share({ message }).then(() => haptics.success()).catch(() => undefined);
  }

  const directionsTargetKey = (target: NavigationTarget) =>
    JSON.stringify([target.lat, target.lon, target.label, navigationProvider]);
  const selectedDirectionsKey = selectedDestination ? directionsTargetKey(selectedDestination) : null;
  React.useEffect(() => {
    if (!mapFocused || lockedForSafety || segment !== 'public') {
      directionsRequest.current++;
      setDirectionsIssue(null);
      scenicRequest.current++;
      setScenicRouteIssue(null);
      dismissRoutePreviewStopIssue();
    }
  }, [mapFocused, lockedForSafety, segment, dismissRoutePreviewStopIssue]);
  React.useEffect(() => {
    setDirectionsIssue(current => current && current.targetKey !== selectedDirectionsKey ? null : current);
  }, [selectedDirectionsKey]);

  async function openDirections(target: NavigationTarget): Promise<void> {
    const request = ++directionsRequest.current;
    setDirectionsIssue(null);
    const targetKey = directionsTargetKey(target);
    const showFailure = (title: string, message: string) => {
      if (Platform.OS !== 'ios') {
        Alert.alert(title, message);
      } else if (request === directionsRequest.current) {
        setDirectionsIssue({ targetKey, message });
      }
    };
    if (mustRouteInApp || navigationProvider === 'in_app') {
      // Parked: the ways there first. On the move: straight onto the fastest.
      await startInAppNavigation(target, {
        preview: !lockedForSafety,
        ...(Platform.OS === 'ios' ? {
          resolveOrigin: () => resolveFreshRouteOrigin(latestFix(), () => requestCurrentLocation(
            !lockedForSafety, Location.Accuracy.High, true, lockedForSafety ? 'check' : 'request',
          )),
        } : { origin: currentLocationRef.current }),
        onFailure: lockedForSafety ? undefined : (message) => showFailure('Couldn’t start navigation', message),
      });
      return;
    }
    const url = buildNavigationProviderUrl(target, navigationProvider);
    if (!url) {
      showFailure('Location unavailable', 'This destination has invalid coordinates.');
      return;
    }
    if (!(await openNavigationUrl(url, Linking))) {
      showFailure('Couldn’t open directions', `Couldn’t open ${navigationProviderLabel(navigationProvider)} on this device.`);
    }
  }

  useFocusEffect(React.useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (segment === 'host') {
        navigation.setParams({ segment: 'public', at: Date.now() });
        return true;
      }
      // A keyboard normally consumes its own Back; close the inline search
      // before collapsing an expanded drawer or leaving the map.
      if (Platform.OS === 'android' && drawerSearchRef.current?.closeInlineSearch()) return true;
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [drawerOpen, navigation, segment]));

  React.useLayoutEffect(() => {
    // Unlike a modal, the Android panel can stay mounted when another tab
    // gains focus. Discard its unfinished query and place lookup immediately.
    if (Platform.OS === 'android' && !mapFocused) drawerSearchRef.current?.closeInlineSearch();
  }, [mapFocused]);

  // The drawer steps aside while navigating, while Ride Safe locks the
  // controls, and while a place or hazard card owns the bottom of the map.
  const friendsAttention = incomingRequests.length + unreadMessageCount;
  // The route preview's hazards: the whole of each way, not only the 40
  // miles round the rider that the map's reports cover (PWA:
  // loadRoutePreviewHazards).
  const routeHazardReports = useRoutePreviewHazards(client, routePreview?.routes);
  const previewHazards = React.useMemo(() => {
    const byId = new Map<string, HazardReport>();
    [...routeHazardReports, ...hazards].forEach((report) => byId.set(report.id, report));
    return [...byId.values()];
  }, [hazards, routeHazardReports]);

  const canInspectMapHazards = !activeRoute && !routePreview && !lockedForSafety;
  const showMapHeader = segment === 'public' && !lockedForSafety && !activeRoute && !routePreview;
  const canOpenMapPlace = Platform.OS === 'ios' && mapFocused && showMapHeader
    && !drawerOpen && !reportSheetOpen && !selectedHazard && !navigationArrival && !navigationLoading;
  const hideMapPlaceWhileMoving = lockedForSafety && Boolean(selectedPlace?.id.startsWith('map-feature:'));

  const inlineMapWarnings = Platform.OS === 'ios' && mapFocused && showMapHeader;
  const actionIssueScopeKey = JSON.stringify([
    riderId, mapFocused, segment, Boolean(activeRoute), navigationDestination?.lat, navigationDestination?.lon,
  ]);
  const actionIssueScopeEnabled = Platform.OS === 'ios' && mapFocused && segment === 'public'
    && (showMapHeader || Boolean(activeRoute && currentNavigationStep));
  if (mapActionScope.current.key !== actionIssueScopeKey || mapActionScope.current.enabled !== actionIssueScopeEnabled) {
    mapActionScope.current = { key: actionIssueScopeKey, enabled: actionIssueScopeEnabled };
  }
  const nearbyActionIssue = mapActionIssueFor('nearby-join');
  const reportActionIssue = mapActionIssueFor('hazard-report');
  const voteActionIssue = mapActionIssueFor('hazard-vote');
  const actionControlNotice = selectNavigationMapControlNotice(
    nearbyActionIssue ? { ...nearbyActionIssue, source: 'nearby' } : null,
    reportActionIssue ? { ...reportActionIssue, source: 'hazard' } : null,
    voteActionIssue ? { ...voteActionIssue, source: 'hazard-vote' } : null,
  );
  const mapHeaderTop = insets.top + spacing.sm;
  const canShowNearbyRouteHint = inlineMapWarnings && !activeRide && !selectedDestination && !selectedHazard
    && !reportSheetOpen && !navigationArrival && !drawerOpen;
  const showScenicRouteIssue = inlineMapWarnings && !error && !voiceNoticeTone && !selectedDestination && !selectedHazard
    && !drawerOpen && !reportSheetOpen && !navigationArrival && scenicRouteIssue;
  const showNearbyRouteHint = canShowNearbyRouteHint && nearbyRouteHint && !error && !voiceNoticeTone && !showScenicRouteIssue;
  const openNearbyRouteSearch = () => {
    if (!canShowNearbyRouteHint) return;
    setNearbyRouteHint(false);
    setDrawerOpen(false);
    setDestinationSearchRequest(current => current + 1);
  };
  React.useEffect(() => {
    if (!canShowNearbyRouteHint) setNearbyRouteHint(false);
  }, [canShowNearbyRouteHint]);
  const selfMapApproximate = Platform.OS === 'ios' && (currentLocationAccuracy ?? 0) > 80;
  const movingForSelfCard = Platform.OS !== 'ios'
    && (movementState === 'moving' || movementPace === 'above-stop-speed');
  const selfRiderCard = useMapSelfRiderCard(canOpenMapPlace && Boolean(selfMapLocation)
    && !movingForSelfCard && !selectedDestination && !error && !voiceNoticeTone && !showNearbyRouteHint && !showScenicRouteIssue && !musicIssue);
  const canShowMusicIssue = inlineMapWarnings && !error && !voiceNoticeTone && !showNearbyRouteHint && !showScenicRouteIssue;
  const showMusicIssue = canShowMusicIssue && musicIssue;
  const showAnnouncement = !showScenicRouteIssue && !showMusicIssue && !selfRiderCard.open && segment === 'public' && !lockedForSafety && !activeRoute && !selectedDestination && !selectedHazard
    && (Platform.OS !== 'ios' || (inlineMapWarnings && !error && !voiceNoticeTone && !showNearbyRouteHint));
  const showIosActionIssue = inlineMapWarnings && !error && !voiceNoticeTone
    && !showScenicRouteIssue && !showMusicIssue && !showNearbyRouteHint && !selectedDestination && !selectedHazard
    && !drawerOpen && !reportSheetOpen && !navigationArrival && !selfRiderCard.open
    && !(showAnnouncement && announcement.announcement) ? actionControlNotice : null;
  const showIosHazardQueue = !showIosActionIssue && inlineMapWarnings && queuedReportCount > 0 && !error && !voiceNoticeTone
    && !showScenicRouteIssue && !showMusicIssue && !showNearbyRouteHint && !selectedDestination && !selectedHazard
    && !drawerOpen && !reportSheetOpen && !navigationArrival && !selfRiderCard.open
    && !(showAnnouncement && announcement.announcement);
  const recentreFailed = error === recentrePermissionError || error === recentreLocationError;
  const recentreGlow = browseRecentre.pending ? 'warning' : recentreFailed ? 'error' : null;
  // The remaining shared error source is Nearby presence. Associate its
  // banner with Voice rather than tinting the unrelated map controls.
  const nearbyIssueTone = selectMapNoticeTone(error && !recentreFailed ? 'error' : null, voiceNoticeTone);
  const nearbyGlow = selectMapNoticeTone(nearbyIssueTone, showNearbyRouteHint || nearbyTogglePending ? 'warning' : null, publicLive ? 'positive' : null);
  const mapNoticeTone = selectMapNoticeTone(
    error && !inlineMapWarnings && !activeRoute && !lockedForSafety ? 'error' : null,
    showAnnouncement && announcement.announcement ? (announcement.announcement.tone === 'warning' ? 'warning' : 'positive') : null,
  );
  const mapNoticeNight = mapIsDark;
  const belowMapHeader = mapHeaderTop + Math.max(MAP_HEADER_BUTTON_SIZE, inlineMapWarnings ? inlineWarningHeight : 0) + spacing.sm;
  const drawerVisible = segment === 'public' && !lockedForSafety && !activeRoute && !routePreview && !selectedDestination && !selectedHazard && !navigationArrival;
  // Moving off with the route preview open: go, on the route it shows.
  React.useEffect(() => {
    if (lockedForSafety && routePreview) startRoutePreview();
  }, [lockedForSafety, routePreview, startRoutePreview]);
  const bottomInset = drawerVisible && drawerPeek > 0 ? drawerPeek : insets.bottom;
  // Bottom controls sit above the drawer, and above the ride bar while a
  // group ride is showing.
  const bottomBarOffset = activeRide && rideBarHeight > 0 && !(drawerVisible && drawerOpen) ? rideBarHeight : bottomInset + spacing.sm;

  const musicBrowsing = Platform.OS === 'ios' && mapFocused && segment === 'public' && !lockedForSafety && !drawerOpen
    && !reportSheetOpen && !selectedHazard && !selectedDestination && !activeRoute && !routePreview && !navigationArrival;
  const musicGuiding = Platform.OS === 'ios' && mapFocused && !reportSheetOpen && !stopsSheetOpen && !tripNearbyOpen;
  const canShowGuidanceMusicIssue = musicGuiding && !lockedForSafety;
  const mapControlsBottom = bottomBarOffset + (lockedForSafety ? HUD_ACTION_HEIGHT : BOTTOM_BAR_HEIGHT) + spacing.sm;
  // The active iPhone panel paints through the home-indicator area. Its
  // measured height already includes that inset, so don't add it to the rail.
  const iosTripBottomPadding = Math.max(insets.bottom, spacing.xs);
  const iosGuidance = Boolean(activeRoute && currentNavigationStep);
  const locatePending = iosGuidance ? guidanceRecentre.pending : browseRecentre.pending;
  const showIosGuidanceNotice = Platform.OS === 'ios' && iosGuidance && mapFocused;
  const navigationControlNotice = !showIosGuidanceNotice ? null : selectNavigationMapControlNotice(
    activeVoiceIssue,
    error && !recentreFailed ? { source: 'nearby', tone: 'error', message: error } : null,
    actionControlNotice,
    canShowGuidanceMusicIssue && musicNotice ? { source: 'music', tone: musicNotice.warning ? 'warning' : 'error', message: musicNotice.message } : null,
    queuedReportCount > 0 ? { source: 'hazard', tone: 'warning', message: queuedReportsText(queuedReportCount), passive: true } : null,
  );
  const iosBrowseControls = Platform.OS === 'ios' && mapFocused && segment === 'public' && !activeRoute && !lockedForSafety
    && !drawerOpen && !selectedDestination && !selectedHazard && !routePreview && !navigationArrival && !reportSheetOpen;
  const iosGuidanceControls = Platform.OS === 'ios' && mapFocused && iosGuidance && segment === 'public'
    && !reportSheetOpen && !stopsSheetOpen && !tripNearbyOpen;
  const iosControlRail = iosBrowseControls || iosGuidanceControls;
  const iosRailBottom = iosGuidance ? navigationSummaryHeight + spacing.sm : bottomInset + spacing.sm;
  const showIosGroupTile = Boolean(iosControlRail && activeRide);
  const openIosTripOptions = () => { haptics.tap(); setIosTripOptionsRequest((previous) => previous + 1); };


  return (
    <NavigationNightContext.Provider value={mapChromeNight}>
    <View style={styles.container}>
      {mapFocused && mapChromeNight && !(activeRoute && currentNavigationStep) ? <StatusBar barStyle="light-content" /> : null}
      {segment === 'public' || lockedForSafety ? (
        <View style={styles.mapFill}>
          <MapView
            ref={mapRef}
            style={styles.map}
            initialRegion={DEFAULT_REGION}
            loadingEnabled
            loadingBackgroundColor={colors.background}
            loadingIndicatorColor={colors.accent}
            mapType="standard"
            userInterfaceStyle={mapIsDark ? 'dark' : 'light'}
            showsCompass={false}
            showsMyLocationButton={false}
            showsTraffic={Boolean(activeRoute)}
            showsBuildings={Platform.OS !== 'ios' || !activeRoute}
            showsPointsOfInterests={Platform.OS !== 'ios' || !activeRoute}
            {...(Platform.OS === 'ios' ? { iosPlaceSelectionEnabled: canOpenMapPlace } : {})}
            onPoiClick={Platform.OS === 'ios' ? (event) => {
              if (!canOpenMapPlace) return;
              const place = mapFeaturePlace(event.nativeEvent);
              if (!place) return;
              haptics.select();
              selectPlace(place);
            } : undefined}
            toolbarEnabled={false}
            rotateEnabled={Boolean(activeRoute)}
            pitchEnabled={Boolean(activeRoute)}
            onPanDrag={() => {
              if (!activeRoute) return;
              stopFollowingRoute();
            }}
            onMapReady={() => setMapReady(true)}
            onRegionChangeComplete={Platform.OS === 'ios' ? ({ latitudeDelta }) => setPuckScale(riderPuckScale(latitudeDelta)) : undefined}
            onLongPress={(event) => dropPin(event.nativeEvent.coordinate)}
          >
            {selfMapLocation && (activeRoute ? (
              <NavigationPuckMarker
                key={`self-rider-${avatarId}-nav`}
                now={navigationPuck?.now ?? selfMapLocation}
                target={navigationPuck?.target ?? selfMapLocation}
                glideMs={navigationPuck?.glideMs ?? 0}
                routeGlide={navigationPuck?.routeGlide}
                coneDegrees={navigationPuck?.coneDegrees ?? null}
                avatarId={avatarId}
                displayName={displayName}
                description={shareRideLocation ? 'Your live group-ride location' : 'Your location'}
                reduceMotion={reduceMotionEnabled}
                scale={puckScale}
              />
            ) : (
              // Turn-by-turn navigation already drives the marker above via
              // its own, more frequent watchPosition subscription tightly
              // coupled to the adaptive nav camera -- SmoothSelfMarker's own
              // independent glide would fight it, so this smoothed version
              // only ever renders outside of active navigation.
              <SmoothSelfMarker
                key={`self-rider-${avatarId}-${selfMapStatus}-map`}
                location={selfMapLocation}
                avatarId={avatarId}
                displayName={displayName}
                shareRideLocation={shareRideLocation}
                status={selfMapStatus}
                approximate={selfMapApproximate}
                selected={selfRiderCard.open}
                onPress={selfRiderCard.show}
                scale={puckScale}
              />
            ))}
            {rideLocations
              .filter((location) => location.riderId !== riderId)
              .map((location) => {
                const profile = rideProfiles[location.riderId];
                // Stopped updating (lost signal, phone locked): grey, with
                // how long ago, for up to the 10 minutes the server keeps it.
                const lastSeen = rideMemberLastSeenAgo(location.updatedAt, markerNow);
                const markerStatus = lastSeen ? 'stale' : 'online';
                return (
                  <SmoothRideMemberMarker
                    key={`ride-location-${location.riderId}-${profile?.avatarId ?? 'ember'}-${markerStatus}-${lastSeen ?? ''}-${location.batteryLow ? 'battery-low' : ''}`}
                    location={{ lat: location.lat, lon: location.lon }}
                    avatarId={profile?.avatarId ?? 'ember'}
                    displayName={profile?.displayName ?? 'Ride member'}
                    status={markerStatus}
                    lastSeen={lastSeen}
                    batteryLow={location.batteryLow === true}
                  />
                );
              })}
            {hostRoute && !activeRoute && !routePreview ? (
              <>
                <Polyline testID="shared-group-route" coordinates={hostRoute.points.map(({ lat, lon }) => ({ latitude: lat, longitude: lon }))}
                  strokeColor={colors.accent} strokeWidth={5} lineDashPattern={[6, 4]} />
                <Marker coordinate={{ latitude: hostRoute.destination.lat, longitude: hostRoute.destination.lon }}
                  title={hostRoute.destination.label || 'Group Ride destination'} description="Route shared by the host" />
              </>
            ) : null}
            {navigationTarget && (
              <Marker
                coordinate={{ latitude: navigationTarget.lat, longitude: navigationTarget.lon }}
                title={navigationTarget.label ?? 'Shared destination'}
                pinColor={colors.accent}
              />
            )}
            {selectedPlace && (
              <Marker
                coordinate={{ latitude: selectedPlace.lat, longitude: selectedPlace.lon }}
                title={selectedPlace.name}
                description={selectedPlace.address}
                pinColor={colors.accent}
              />
            )}
            {/* The route preview: every way there, the chosen one blue and
                on top, the others grey; a tap on a line chooses it. */}
            {!activeRoute && routePreview ? [...routePreview.routes.keys()]
              .sort((a, b) => Number(a === routePreview.index) - Number(b === routePreview.index))
              .map((index) => {
                const chosen = index === routePreview.index;
                const coordinates = previewLines[index]!;
                const line = chosen ? ROUTE_LINE.chosen : ROUTE_LINE.other;
                return (
                  <React.Fragment key={`route-preview-${index}`}>
                    <Polyline coordinates={coordinates} strokeColor={line.casing} strokeWidth={line.casingWidth} lineCap="round" lineJoin="round" zIndex={chosen ? 6 : 4} />
                    <Polyline
                      testID={`route-preview-line-${index}`}
                      coordinates={coordinates}
                      strokeColor={line.fill}
                      strokeWidth={line.width}
                      lineCap="round"
                      lineJoin="round"
                      zIndex={chosen ? 6 : 5}
                      tappable={!chosen && !navigationLoading && !lockedForSafety}
                      onPress={navigationLoading || lockedForSafety ? undefined : () => chooseRoutePreview(index)}
                    />
                  </React.Fragment>
                );
              }) : null}
            {/* Traffic on the chosen route. */}
            {!activeRoute && routePreview ? previewTrafficLines.map((stretch, index) => (
              <Polyline
                key={`route-preview-traffic-${index}`}
                coordinates={stretch.coordinates}
                strokeColor={ROUTE_LINE.traffic[stretch.speed]}
                strokeWidth={ROUTE_LINE.chosen.width}
                lineCap="round"
                lineJoin="round"
                zIndex={6}
              />
            )) : null}
            {!activeRoute && routePreview ? (
              <RoutePreviewMapLabels preview={routePreview} locked={navigationLoading || lockedForSafety} onChoose={chooseRoutePreview} />
            ) : null}
            {Platform.OS === 'ios' ? <RouteStopPins stops={manualStops} /> : null}
            {activeRoute && routeLineCoordinates && (
              <>
                {Platform.OS === 'ios' ? (
                  <RouteStopPins stops={curatedStopPins} testIdPrefix="curated-route-stop-pin" />
                ) : curatedRemainingStops.map((stop, index) => (
                  <Marker
                    key={`curated-stop-${index}-${stop.lat}-${stop.lon}`}
                    coordinate={{ latitude: stop.lat, longitude: stop.lon }}
                    title={`Planned stop ${index + 1}: ${stop.label}`}
                    pinColor={colors.accent}
                  />
                ))}
                {Platform.OS === 'ios'
                  ? <NavigationRouteOverlay coordinates={routeLineCoordinates} traffic={navigationTrafficLines} night={mapIsDark} />
                  : (
                    <>
                      <Polyline
                        coordinates={routeLineCoordinates}
                        strokeColor={ROUTE_LINE.chosen.casing}
                        strokeWidth={ROUTE_LINE.chosen.casingWidth}
                        lineCap="round"
                        lineJoin="round"
                        zIndex={5}
                      />
                      <Polyline
                        coordinates={routeLineCoordinates}
                        strokeColor={ROUTE_LINE.chosen.fill}
                        strokeWidth={ROUTE_LINE.chosen.width}
                        lineCap="round"
                        lineJoin="round"
                        zIndex={6}
                      />
                      {navigationTrafficLines.map((stretch, index) => (
                        <Polyline
                          key={`navigation-traffic-${index}`}
                          testID="navigation-traffic-line"
                          coordinates={stretch.coordinates.map((point) => ({ latitude: point.lat, longitude: point.lon }))}
                          strokeColor={ROUTE_LINE.traffic[stretch.speed]}
                          strokeWidth={ROUTE_LINE.chosen.width}
                          lineCap="round"
                          lineJoin="round"
                          zIndex={7}
                        />
                      ))}
                    </>
                  )}
                {Platform.OS === 'ios' ? (
                  <NavigationTurnMarker
                    step={upcomingNavigationStep}
                    distanceMeters={distanceToCurrentStepEnd}
                    gpsUnavailable={!currentLocation || isNavigationGpsNotice(navigationNotice)}
                  />
                ) : maneuverArrowPath ? (
                  <>
                    <Polyline coordinates={maneuverArrowPath} strokeColor="#0B1216" strokeWidth={13} lineCap="round" lineJoin="round" zIndex={8} />
                    <Polyline coordinates={maneuverArrowPath} strokeColor="#FFFFFF" strokeWidth={8} lineCap="round" lineJoin="round" zIndex={9} />
                  </>
                ) : null}
                {navigationDestination ? (
                  <Marker
                    coordinate={{ latitude: navigationDestination.lat, longitude: navigationDestination.lon }}
                    title={navigationDestination.label ? `Destination: ${navigationDestination.label}` : 'Route destination'}
                    anchor={{ x: 0.5, y: 0.92 }}
                    tracksViewChanges={false}
                  >
                    <View style={styles.navigationDestinationMarker}>
                      <MaterialCommunityIcons name="flag-checkered" size={23} color={colors.accentText} />
                    </View>
                  </Marker>
                ) : null}
              </>
            )}
            {regroup ? <RegroupMarker point={regroup} onPress={showRegroupPoint} /> : null}
            {visibleMapHazards.map((hazard) => (
              <HazardMarker
                key={hazard.id}
                hazard={hazard}
                selected={canInspectMapHazards && selectedHazardId === hazard.id}
                onPress={canInspectMapHazards ? () => setSelectedHazardId((current) => (current === hazard.id ? null : hazard.id)) : undefined}
              />
            ))}
          </MapView>
        </View>
      ) : (
        <View style={styles.hostFill}>
          <HostPanel
            inviteCode={inviteCode}
            backToMenu={route.params?.fromMenu === true}
            onBack={() => {
              const toMenu = route.params?.fromMenu === true;
              navigation.setParams({ segment: 'public', at: Date.now(), fromMenu: undefined });
              // Opened from the menu: go back to it, over the map.
              if (toMenu) rootNavigation?.navigate('Menu');
            }}
          />
        </View>
      )}

      {showMapHeader && (
        <View pointerEvents="box-none" style={[styles.searchSlot, styles.searchRow, inlineMapWarnings && styles.mapHeaderAboveNotice, { top: mapHeaderTop }]}>
          {/* The menu (Ride, Friends, Routes, Settings, plan, help). Friend
              requests and unread messages show as a count on the avatar. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={friendsAttention > 0 ? `Open menu, ${friendsAttention} new from friends` : 'Open menu'}
            accessibilityHint="Ride, friends, routes, settings and help"
            testID="open-menu"
            onPress={() => rootNavigation?.navigate('Menu')}
            style={({ pressed }) => [styles.menuButton, pressed && styles.menuButtonPressed]}
          >
            <RiderAvatar avatarId={avatarId} size={46} mapMarker={false} status="none" />
            <View style={styles.menuHint} pointerEvents="none">
              <Ionicons name="menu" size={12} color={colors.textPrimary} />
            </View>
            {friendsAttention > 0 ? (
              <View style={styles.menuBadge} testID="menu-badge">
                <Text style={styles.menuBadgeText}>{friendsAttention > 99 ? '99+' : friendsAttention}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      )}

      {selfRiderCard.open && (
        <MapSelfRiderCard displayName={displayName} locationLabel={selfMarkerLocationLabel(selfMapApproximate, shareRideLocation)}
          top={mapHeaderTop} night={mapNoticeNight} onHeight={setInlineWarningHeight}
          onDismiss={selfRiderCard.dismiss} onProfile={() => {
            selfRiderCard.dismiss();
            rootNavigation?.navigate('RideHistory', { fromMap: true });
          }} />
      )}

      {mapFocused && mapNoticeTone && <MapHeaderEdgeGlow tone={mapNoticeColor(mapNoticeTone, mapNoticeNight)} testID="map-notice-glow" />}

      {error && inlineMapWarnings ? (
        <MapHeaderWarning fused showGlow={false} night={mapNoticeNight} message={error} top={mapHeaderTop} action="dismiss"
          onAction={() => setError(null)} onHeight={setInlineWarningHeight} />
      ) : null}

      {showScenicRouteIssue && (
        <MapHeaderWarning fused showGlow={false} night={mapNoticeNight} message={showScenicRouteIssue} top={mapHeaderTop}
          action="dismiss" onAction={() => setScenicRouteIssue(null)} onHeight={setInlineWarningHeight} />
      )}

      {showMusicIssue && (
        <MapHeaderWarning fused showGlow={false} night={mapNoticeNight} message={showMusicIssue} top={mapHeaderTop}
          warning={musicNotice?.warning} onHeight={setInlineWarningHeight} />
      )}

      {showNearbyRouteHint && (
        <MapHeaderWarning fused showGlow={false} warning night={mapNoticeNight}
          message="Start navigation to use Nearby Voice." top={mapHeaderTop}
          onHeight={setInlineWarningHeight} />
      )}

      {showIosActionIssue ? (
        <MapHeaderWarning fused showGlow={false} night={mapNoticeNight} message={showIosActionIssue.message}
          warning={showIosActionIssue.tone === 'warning'} top={mapHeaderTop} onHeight={setInlineWarningHeight} />
      ) : null}

      {showIosHazardQueue ? (
        <MapHeaderWarning fused showGlow={false} warning night={mapNoticeNight} message={queuedReportsText(queuedReportCount)}
          top={mapHeaderTop} onHeight={setInlineWarningHeight} />
      ) : null}

      {error && !activeRoute && !inlineMapWarnings && (
        <View
          style={[styles.mapError, { top: insets.top + spacing.sm + MIN_TOUCH_TARGET + spacing.sm }]}
          accessibilityLiveRegion="assertive"
          accessibilityRole="alert"
        >
          <Ionicons name="warning-outline" size={20} color={colors.danger} />
          <Text style={styles.mapErrorText}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss map message"
            accessibilityHint="Hides this message without changing your map or ride settings"
            style={({ pressed }) => [styles.mapErrorDismiss, pressed && pressedFeedback]}
            onPress={() => setError(null)}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
      )}

      {segment === 'public' && regroup && !activeRoute && !selectedDestination && !selectedHazard && (
        <RegroupChip
          point={regroup}
          from={currentLocation}
          unitSystem={unitSystem}
          // Keep the regroup chip clear of the avatar and open player.
          top={belowMapHeader + (musicBrowsing ? musicStripeHeight : 0)}
          onPress={showRegroupPoint}
        />
      )}

      {/* Staff announcement: only when the rider is not moving or navigating. */}
      {showAnnouncement && announcement.announcement && (
        <AnnouncementBanner
          announcement={announcement.announcement}
          // Android retains the compact announcement below the regroup chip.
          fused={inlineMapWarnings}
          onHeight={inlineMapWarnings ? setInlineWarningHeight : undefined}
          top={inlineMapWarnings ? mapHeaderTop : belowMapHeader + (regroup ? MIN_TOUCH_TARGET + spacing.sm : 0)}
          night={mapNoticeNight}
          showGlow={false}
          onClose={announcement.close}
        />
      )}

      {(Platform.OS !== 'ios' || lockedForSafety) && segment === 'public' && !selectedDestination
        && !activeRoute && !navigationArrival && queuedReportCount > 0 && (
        <View
          pointerEvents="none"
          style={[styles.queuedReports, { bottom: bottomBarOffset + (lockedForSafety ? HUD_ACTION_HEIGHT : BOTTOM_BAR_HEIGHT) + spacing.sm }]}
          testID="queued-hazard-reports"
        >
          <Ionicons name="cloud-upload-outline" size={16} color={colors.warning} />
          <Text style={styles.queuedReportsText} maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE}>{queuedReportsText(queuedReportCount)}</Text>
        </View>
      )}

      {!iosBrowseControls && segment === 'public' && !selectedDestination && !activeRoute && !routePreview && !navigationArrival
        && (Platform.OS !== 'ios' || lockedForSafety) && (
        <View pointerEvents="box-none" style={[styles.mapActions, { bottom: mapControlsBottom }]}>
          <Pressable
            style={({ pressed }) => [styles.mapActionButton, pressed && styles.mapActionButtonPressed]}
            onPress={() => void centreOnCurrentLocation()}
            accessibilityRole="button"
            accessibilityLabel="Centre on my location"
            accessibilityHint={browseRecentre.pending ? 'Getting a fresh location' : 'Moves the map back to your current position'}
            accessibilityState={{ busy: browseRecentre.pending, disabled: browseRecentre.pending }}
            disabled={browseRecentre.pending}
          >
            {browseRecentre.pending ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="navigate" size={22} color={colors.accent} />}
            {inlineMapWarnings ? <MapControlGlow tone={recentreGlow} night={mapNoticeNight} testID="map-centre-glow" /> : null}
          </Pressable>
        </View>
      )}


      {iosControlRail ? (
        <>
          {!activeRide ? (
            <View testID="ios-map-voice-position" pointerEvents="box-none" style={iosMapTilePosition(iosRailBottom, 'left', true, insets.left)}>
              {iosGuidance ? (
                <NavigationNearbySwitch iosMapTile live={publicLive} canJoin={canJoinNearbyOnMap} pending={nearbyJoinStatus}
                  onToggle={toggleNearbyDuringNavigation} onVoiceOptions={openNavigationVoiceOptions}
                  showStatusGlow={!lockedForSafety && (!navigationControlNotice || navigationControlNotice.source === 'nearby')}
                  issueTone={mapControlNoticeTone(navigationControlNotice, 'nearby')} />
              ) : (
                <IOSMapControlTile testID="nearby-route-hint-button" accessibilityLabel="Nearby Voice"
                  accessibilityState={{ expanded: showNearbyRouteHint }} accessibilityHint="Explains how to start a route for Nearby Voice"
                  disabled={!canShowNearbyRouteHint}
                  onPress={() => {
                    haptics.tap();
                    if (error || voiceNoticeTone) openNearbyRouteSearch();
                    else { setDrawerOpen(false); setNearbyRouteHint(visible => !visible); }
                  }}
                  tone={showIosActionIssue ? mapControlNoticeTone(showIosActionIssue, 'nearby') : inlineMapWarnings && !showIosHazardQueue ? nearbyGlow : null} glowTestID="map-nearby-glow">
                  {(color) => <NearbyRidersIcon size={24} color={color} />}
                </IOSMapControlTile>
              )}
            </View>
          ) : null}
          <View testID="ios-map-hazard-position" pointerEvents="box-none" style={iosMapTilePosition(iosRailBottom, 'left', false, insets.left)}>
            <IOSMapHazardTile
              testID={iosGuidance ? 'navigation-hazard' : 'map-hazard'}
              accessibilityLabel={ROAD_REPORT_LABEL} accessibilityHint={ROAD_REPORT_HINT}
              accessibilityState={{ disabled: lockedForSafety }} disabled={lockedForSafety}
              onPress={() => { haptics.tap(); void openReportSheet(); }}
              tone={mapControlNoticeTone(navigationControlNotice ?? showIosActionIssue, 'hazard')
                ?? (showIosHazardQueue ? 'warning' : null)}
              glowTestID={iosGuidance ? 'navigation-hazard-glow' : 'map-hazard-glow'} />
          </View>
          <View testID="ios-map-locate-position" pointerEvents="box-none" style={iosMapTilePosition(iosRailBottom, 'right', false, insets.right)}>
            <IOSMapControlTile
              accessibilityLabel={iosGuidance ? 'Re-centre' : 'Centre on my location'}
              accessibilityHint={iosGuidance ? 'Moves the map back to your ride. Hold for route options.' : browseRecentre.pending ? 'Getting a fresh location' : 'Moves the map back to your current position'}
              accessibilityState={{ busy: locatePending, disabled: !iosGuidance && locatePending }}
              disabled={!iosGuidance && browseRecentre.pending} onPress={() => void centreOnCurrentLocation()}
              onLongPress={iosGuidance ? openIosTripOptions : undefined}
              accessibilityActions={iosGuidance ? [{ name: 'longpress', label: 'Open route options' }] : undefined}
              onAccessibilityAction={(event) => { if (iosGuidance && event.nativeEvent.actionName === 'longpress') openIosTripOptions(); }}
              tone={!iosGuidance && inlineMapWarnings && !showIosActionIssue ? recentreGlow : null} glowTestID="map-centre-glow">
              {(color) => locatePending ? <ActivityIndicator size="small" color={color} /> : <RiderActionGlyph action="location" color={color} size={24} />}
            </IOSMapControlTile>
          </View>
          <NavigationMusicControls playbackOnly={Boolean(activeRoute)} canControl={!lockedForSafety}
            onHeaderIssue={setMusicIssue}
            showStatusGlow={iosGuidance ? !navigationControlNotice || navigationControlNotice.source === 'music'
              : !musicIssue || Boolean(showMusicIssue)}
            topDock={{
              stripeTop: iosGuidance ? navigationBannerHeight : belowMapHeader,
              button: iosMapTilePosition(iosRailBottom, 'right', true, insets.right),
              safeLeft: insets.left, safeRight: insets.right, onHeight: setMusicStripeHeight,
            }} />
        </>
      ) : null}

      {Platform.OS !== 'ios' && segment === 'public' && !selectedDestination && !activeRoute && !routePreview && !navigationArrival && !lockedForSafety && (
        <View style={[styles.mapBottomBar, { bottom: bottomBarOffset }]} testID="map-bottom-bar">
          <Pressable
            style={({ pressed }) => [styles.mapHazardButton, pressed && styles.mapActionButtonPressed]}
            onPress={() => void openReportSheet()} accessibilityRole="button" accessibilityLabel={ROAD_REPORT_LABEL}
            accessibilityHint={ROAD_REPORT_HINT}>
            <RoadHazardIcon size={26} />
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.mapLiveButton, publicLive && styles.mapLiveButtonActive, pressed && styles.mapActionButtonPressed]}
            onPress={() => { haptics.tap(); void handleNearbyToggle(); }}
            accessibilityRole="switch" accessibilityState={{ checked: publicLive, busy: nearbyTogglePending, disabled: nearbyTogglePending }}
            accessibilityLabel={publicLive ? `Leave nearby${ridersInZone.length ? `, ${ridersInZone.length} ${ridersInZone.length === 1 ? 'rider' : 'riders'} nearby` : ''}` : 'Go live nearby'}
            accessibilityHint={publicLive ? 'Stops sharing your nearby presence' : 'Shows you to nearby riders and turns on Nearby Voice'}
            accessibilityValue={nearbyJoinStatus ? { text: nearbyJoinStatus } : undefined}
            disabled={nearbyTogglePending} testID="go-live-button">
            {nearbyTogglePending ? <ActivityIndicator color={publicLive ? '#04210F' : '#04161D'} /> : <NearbyRidersIcon size={24} color={publicLive ? '#04210F' : '#04161D'} />}
          </Pressable>
        </View>
      )}

      {segment === 'public' && lockedForSafety && !activeRoute && (
        <RidingHud
          top={insets.top + spacing.sm}
          bottom={bottomBarOffset}
          inRide={Boolean(activeRide)}
          rosterCount={roster.length}
          unitSystem={unitSystem}
          voiceConnected={voiceConnected}
          voiceMuted={voiceMuted}
          onToggleMute={toggleVoiceMuted}
          onReport={() => void openReportSheet()}
        />
      )}

      {Platform.OS !== 'ios' && activeRoute && currentNavigationStep && (
        <NavigationControls bottom={navigationSummaryHeight + spacing.md}
          canReport={!lockedForSafety}
          muted={navigationMuted}
          following={navigationFollowing}
          onReport={() => void openReportSheet()}
          onToggleMute={() => setNavigationMuted((current) => !current)}
          voice={voiceConnected || publicLive || activeRide ? { muted: voiceMuted, onToggleMute: toggleVoiceMuted, onMore: openNavigationVoiceOptions } : null}
          onOverviewOrFollow={() => {
            if (navigationFollowing) fitRoute(activeRoute);
            else void centreOnCurrentLocation();
          }}
        />
      )}

      <StopsOnTheWaySheet
        key={`${(activeRoute ? navigationDestination : routePreview?.target)?.lat ?? ''},${(activeRoute ? navigationDestination : routePreview?.target)?.lon ?? ''}`}
        visible={stopsSheetOpen && hasStopRoute && !lockedForSafety && segment === 'public'}
        onClose={() => setStopsSheetOpen(false)}
        findStops={findStopsOnTheWay}
        findPlaceStops={Platform.OS === 'ios' ? findNamedStops : undefined}
        includedStops={Platform.OS === 'ios' ? manualStops : undefined}
        onConfirmStop={Platform.OS === 'ios' ? (place) => {
          if (!canAddRouteStop || !hasStopRoute || segment !== 'public') return Promise.resolve(false);
          return addNavigationStop(place, { inlineFailure: true });
        } : undefined}
        onChoose={(place) => {
          if (!canAddRouteStop || !hasStopRoute || segment !== 'public') return;
          setStopsSheetOpen(false);
          void addNavigationStop(place);
        }}
      />

      <HazardReportSheet
        visible={reportSheetOpen}
        confirmBeforeSending={!activeRoute && !lockedForSafety}
        onClose={closeReportSheet}
        onReport={handleReport}
      />

      {segment === 'public' && canInspectMapHazards && selectedHazard && (
        <HazardDetailCard
          fused={Platform.OS === 'ios'}
          hazard={selectedHazard}
          bottomInset={insets.bottom + spacing.sm}
          onDismiss={() => setSelectedHazardId(null)}
          onVote={handleVote}
          notice={hazardReportNotice?.text ?? null}
        />
      )}

      {segment === 'public' && !activeRoute && navigationArrival && !selectedDestination && !selectedHazard && (
        <ArrivalCard
          key={navigationArrival.endedAt}
          bottom={insets.bottom + spacing.sm}
          arrival={navigationArrival}
          unitSystem={unitSystem}
          onDone={dismissNavigationArrival}
          onSaveRide={canSaveGuidedRide && riderId ? () => {
            const current = canSaveGuidedRideRef.current;
            return current.allowed && current.riderId === riderId && current.navigationArrival === navigationArrival
              ? saveGuidedRideHistory(riderId, navigationArrival, nearbyDuringGuidance.current)
              : Promise.resolve(false);
          } : undefined}
        />
      )}

      {segment === 'public' && !activeRoute && !lockedForSafety && routePreview && (
        <>
          <RoutePreviewTopBar
            key={`${routePreview.target.lat}:${routePreview.target.lon}`}
            top={insets.top + spacing.sm}
            preview={routePreview}
            avoidance={routeAvoidance}
            ferryAvoidanceSupported={Platform.OS !== 'ios'}
            motorwayAvoidanceSupported={Platform.OS === 'ios'}
            replanning={navigationLoading}
            onBack={closeRoutePreview}
            onChangeDestination={() => {
              // Another destination: back to search.
              closeRoutePreview();
              setNavigationTarget(null);
              setSelectedPlace(null);
              setDrawerOpen(true);
            }}
            onStyle={chooseRoutePreviewStyle}
            onToggleAvoid={toggleRoutePreviewAvoid}
            onAddStop={allowsExtraStops ? () => { if (canAddRouteStop) setStopsSheetOpen(true); } : undefined}
            allowsMultipleStops={Platform.OS === 'ios'}
          />
          <RoutePreviewSheet
            fused={Platform.OS === 'ios'}
            bottom={Platform.OS === 'ios' ? insets.bottom + spacing.sm : 0}
            preview={routePreview}
            unitSystem={unitSystem}
            replanning={navigationLoading}
            ride={activeRide ? {
              count: Math.max(1, roster.length),
              avatars: roster.slice(0, 3).map((id, index) => (
                <View key={id} style={index > 0 ? styles.routePreviewRideAvatarOverlap : undefined}>
                  <RiderAvatar avatarId={rideProfiles[id]?.avatarId ?? null} size={26} mapMarker={false} status="none" />
                </View>
              )),
            } : null}
            hazards={previewHazards}
            onRemoveStop={() => { void removeRoutePreviewStop(); }}
            stopEditor={Platform.OS === 'ios' ? {
              issue: mapFocused && !lockedForSafety ? routePreviewStopIssue : null,
              onDismiss: dismissRoutePreviewStopIssue,
              onMove: (index, direction) => { void moveRouteStop(index, direction); },
              onRemove: (index) => { void removeRouteStop(index); },
            } : undefined}
            onChoose={chooseRoutePreview}
            onStart={startRoutePreview}
            onShare={shareRoutePreview}
          />
        </>
      )}

      {segment === 'public' && !activeRoute && !routePreview && selectedDestination && !selectedHazard && !hideMapPlaceWhileMoving && (
        <DestinationCard
          fused={Platform.OS === 'ios' && !lockedForSafety}
          bottom={insets.bottom + spacing.sm}
          destination={selectedDestination}
          subtitle={selectedDestinationSubtitle}
          phone={lockedForSafety ? undefined : selectedPlace?.phone}
          website={lockedForSafety ? undefined : selectedPlace?.website}
          isRegroup={selectedIsRegroup}
          eta={destinationEta}
          etaUnavailable={destinationEtaUnavailable}
          routeAction={Platform.OS === 'ios' && !lockedForSafety ? 'directions' : 'start'}
          unitSystem={unitSystem}
          providerLabel={selectedDestinationProvider}
          loading={navigationLoading}
          isHost={activeRide?.isHost === true}
          regroupSaving={regroupSaving}
          regroupError={regroupError}
          onDismiss={() => {
            directionsRequest.current++;
            setDirectionsIssue(null);
            closeRoutePreview();
            setNavigationTarget(null);
            setSelectedPlace(null);
          }}
          directionsIssue={mapFocused && !lockedForSafety && directionsIssue?.targetKey === selectedDirectionsKey
            ? directionsIssue?.message : undefined}
          onDismissDirectionsIssue={() => setDirectionsIssue(null)}
          onStartRoute={() => void openDirections(selectedDestination)}
          onToggleRegroup={() => void toggleRegroupPoint(selectedDestination, selectedIsRegroup)}
        />
      )}

      {activeRoute && currentNavigationStep && (
        <NavigationNightContext.Provider value={mapChromeNight || (darkOutside && colorScheme !== 'dark')}>
          {Platform.OS === 'ios' && mapFocused ? <StatusBar barStyle="light-content" /> : null}
          <NavigationBanner
            top={insets.top + spacing.sm}
            topSafeInset={Platform.OS === 'ios' ? insets.top : undefined}
            upcomingStep={upcomingNavigationStep}
            followingStep={followingNavigationStep}
            distanceToStepEnd={distanceToCurrentStepEnd}
            unitSystem={unitSystem}
            roadName={navigationRoadName}
            glanceAction={navigationGlanceAction}
            guidanceInstruction={navigationGuidanceInstruction}
            roadAlerts={navigationRoadAlerts}
            notice={navigationNotice ?? (showIosGuidanceNotice && recentreFailed ? error : null)}
            controlNotice={navigationControlNotice}
            onHeight={setNavigationBannerHeight}
            onMainHeight={Platform.OS === 'ios' ? setNavigationBannerMainHeight : undefined}
          />
          {iosGuidanceControls && activeRide && navigationBannerMainHeight > 0 ? (
            <IOSMapStatusTile
              style={{ position: 'absolute', left: insets.left + spacing.md, top: navigationBannerHeight + musicStripeHeight + spacing.sm, zIndex: 10 }}
              label={rideLocationsUnreachable ? 'Group ride · positions out of date'
                : roster.length > 0 ? `Group ride · ${roster.length} ${roster.length === 1 ? 'rider' : 'riders'}` : 'Group ride'}>
              {(color) => rideLocationsUnreachable
                ? <Ionicons name="cloud-offline-outline" size={24} color={color} />
                : <RiderActionGlyph action="groupRide" color={color} />}
            </IOSMapStatusTile>
          ) : null}
          {Platform.OS === 'ios' || navigationFollowing ? (
            <NavigationSpeedBadge
              top={speedTop}
              bottom={Platform.OS === 'ios' ? iosRailBottom : navigationSummaryHeight + spacing.md}
              centerMapRail={Platform.OS === 'ios'}
              navigationSpeedMps={navigationSpeedMps}
              unitSystem={unitSystem}
              showSpeed={navigationFollowing}
            />
          ) : (
            <NavigationRecentreButton
              bottom={navigationSummaryHeight + spacing.md}
              onPress={() => void centreOnCurrentLocation()}
            />
          )}
          {Platform.OS !== 'ios' && !activeRide ? (
            <NavigationNearbySwitch
              bottom={navigationSummaryHeight + spacing.md + NAVIGATION_SPEED_SIZE + spacing.sm}
              live={publicLive}
              canJoin={canJoinNearbyOnMap}
              pending={nearbyJoinStatus}
              onToggle={toggleNearbyDuringNavigation}
            />
          ) : null}
          <NavigationTripSummary
            bottomPadding={Platform.OS === 'ios' ? iosTripBottomPadding : Math.max(insets.bottom, spacing.sm)}
            iosPanel={Platform.OS === 'ios' ? {
              safeLeft: insets.left, safeRight: insets.right,
              optionsRequest: iosTripOptionsRequest, muted: navigationMuted,
              maxDetailsHeight: Math.max(MIN_TOUCH_TARGET, Math.min(224,
                viewportHeight - navigationBannerHeight - iosTripBottomPadding - NAVIGATION_SUMMARY_BASE_HEIGHT
                - 2 * (MAP_ACTION_SIZE + spacing.sm) - spacing.md)),
              onToggleMute: () => setNavigationMuted((current) => !current),
              onOverview: () => fitRoute(activeRoute),
            } : undefined}
            arrivalLabel={navigationArrivalLabel}
            remainingSeconds={remainingNavigationSeconds}
            remainingMeters={remainingNavigationMeters}
            unitSystem={unitSystem}
            onHeight={setNavigationSummaryHeight}
            trafficText={activeRoute ? routeTrafficDelayText(activeRoute.durationSeconds, activeRoute.typicalDurationSeconds) : ''}
            onEnd={() => {
              setDrawerOpen(false);
              setStopsSheetOpen(false);
              finishInAppNavigation(false);
            }}
            tripDetails={tripDetails}
          />
        </NavigationNightContext.Provider>
      )}

      {drawerVisible && (
        <MapDrawer
          near={Platform.OS === 'ios' ? searchLocation : currentLocation}
          onRequestLocation={async () => { await requestCurrentLocation(true); }}
          onSelectPlace={selectPlace}
          onRouteToPlace={(place) => {
            selectPlace(place);
            void openDirections({ lat: place.lat, lon: place.lon, label: place.name });
          }}
          onGroupRide={() => navigation.navigate('Map', { segment: 'host', at: Date.now() })}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          onPeekHeight={setDrawerPeek}
          destinationSearchRequest={destinationSearchRequest}
          searchHandleRef={drawerSearchRef}
          bottomInset={insets.bottom}
        />
      )}

      {/* Faded, not unmounted, while the drawer is open: the ride bar holds
          the group voice connection. */}
      <View
        style={showIosGroupTile ? StyleSheet.absoluteFill : [styles.rideBarSlot, (segment === 'public' || lockedForSafety) && styles.rideBarSlotFloating, { paddingBottom: bottomInset + spacing.sm }, drawerVisible && drawerOpen && styles.rideBarHidden]}
        pointerEvents={drawerVisible && drawerOpen ? 'none' : 'box-none'}
        onLayout={showIosGroupTile ? undefined : (event) => setRideBarHeight(event.nativeEvent.layout.height)}
      >
        <RideBar controlsVisible={!activeRoute && !showIosGroupTile} rideDetailsVisible={!lockedForSafety && segment === 'host'}
          mapVoiceTile={showIosGroupTile ? iosMapTilePosition(iosRailBottom, 'left', true, insets.left) : undefined} />
      </View>
      <ProximityVoice
        enabled={publicLive}
        peerIds={ridersInZone}
        key={riderId ?? 'signed-out'}
        presenceResumeVersion={nearbyResumeVersion}
        showHeaderDetails={showMapHeader}
        showTripPeople={tripNearbyAvailable && tripNearbyOpen}
        onCloseTripPeople={closeTripNearby}
        onHeaderIssueTone={setVoiceNoticeTone}
        renderHeaderIssue={showIosGuidanceNotice ? (issue) => (
          <NavigationVoiceIssue {...issue} onIssue={setActiveVoiceIssue} />
        ) : inlineMapWarnings ? ({ message, warning, onRetry }) => error ? null : (
          <MapHeaderWarning fused showGlow={false} night={mapNoticeNight} message={message} top={mapHeaderTop} action="retry" warning={warning}
            onAction={onRetry} onHeight={setInlineWarningHeight} />
        ) : undefined}
        summary={segment === 'public' && !activeRoute && ridersInZone.length > 0 && !selectedPlace && !selectedHazard && !error ? (
          <View
            style={styles.nearbyCount}
            accessible
            accessibilityRole="text"
            accessibilityLabel={`${ridersInZone.length} ${ridersInZone.length === 1 ? 'rider' : 'riders'} nearby. Exact locations are private.`}
          >
            <MaterialCommunityIcons name="account-multiple" size={16} color={colors.accent} />
            <Text style={styles.nearbyCountText}>
              {ridersInZone.length} {ridersInZone.length === 1 ? 'rider' : 'riders'} nearby · exact locations private
            </Text>
          </View>
        ) : undefined}
      />
      <LaunchCover mapReady={mapReady} hasFix={Boolean(currentLocation)} />
    </View>
    </NavigationNightContext.Provider>
  );
}
