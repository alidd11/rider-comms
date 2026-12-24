import type { MapDeviceFix } from './useMapDeviceLocation';
import * as React from 'react';
import { Alert, Platform } from 'react-native';
import * as Location from 'expo-location';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import type MapView from 'react-native-maps';
import { ApiError } from '../api/client';
import type { PlaceAlongRoute, RiderCommsClient } from '../api/client';
import type { NavigationTarget } from '../navigationLinks';
import {
  distanceToPathMeters,
  lookAheadCoordinateOnPath,
  metersBetween,
  remainingDistanceOnPathMeters,
  type InAppNavigationRoute,
} from '../api/directions';
import {
  navigationPromptStageForDistance,
  navigationStepStartPrompt,
  navigationPromptText,
} from '../navigationGuidance';
import {
  combineNavigationCameraPaths,
  navigationCameraAltitudeMeters,
  navigationCameraProfile,
  navigationCameraZoomForDock,
  NAVIGATION_SUMMARY_BASE_HEIGHT,
  navigationCentreAheadMeters,
  navigationMetresPerPoint,
  navigationRiderScreenOffset,
  nextNavigationCameraCorrection,
  offsetAlongHeading,
  stabilizeNavigationHeading,
} from '../navigationCamera';
import {
  NAV_GPS_CHECK_INTERVAL_MS,
  NAV_GPS_STALE_AFTER_MS,
  NavigationGpsTracker,
  isNavigationGpsNotice,
  navigationGpsNotice,
} from '../navigationGpsHealth';
import { speakNavigationPrompt, stopNavigationPrompt } from '../audio/navigationSpeech';
import { acquireNavigationAudioSession, releaseNavigationAudioSession } from '../audio/audioSession';
import { watchNavigationLocation, type NavigationLocationWatch } from '../navigationLocationStream';
import {
  buildNavigationPathIndex,
  PUCK_MAX_PREDICTION_METERS,
  PUCK_MAX_PREDICTION_SECONDS,
  routeTrafficLines,
  matchFixToPath,
  navigationOffRouteGraceMs,
  navigationPathAhead,
  navigationFixAgeSeconds,
  navigationPuckConeDegrees,
  navigationPuckTravelHeading,
  navigationRouteStatus,
  NAV_OFF_ROUTE_MAX_ACCURACY_M,
  navigationTripSeconds,
  recordNavigationTripFix,
  routeAheadPath,
  routeChoices,
  routeIndexForStyle,
  routeStyleAvoidsMotorways,
  stopsOnTheWay,
  FASTER_ROUTE_CHECK_MS,
  fasterRouteAnnouncement,
  fasterRouteSavingSeconds,
  startNavigationTrip,
  type NavigationTrip,
  type RouteChoice,
  type RouteStyle,
  type StopOnTheWay,
  predictNavigationPuck,
  navigationArrival as arrivedAtDestination,
} from '@rider-comms/shared';
import { bearingDegrees } from './mapMarkers';
import { makeNavigationPuckGlide, type NavigationPuckGlide } from '../navigationPuckGlide';
import type { UnitSystem } from '../settings/SettingsContext';
import { DEFAULT_ROUTE_AVOIDANCE, type RouteAvoidance } from '../routeOptionsPreference';
import { IOS_ROUTE_STOP_LIMIT } from './navigationStopPolicy';
import type { CuratedRoute } from '../routes/curatedRoutes';
import {
  advanceCuratedStops,
  initialCuratedStops,
  CURATED_STOP_MAX_GPS_ACCURACY_METERS,
  CURATED_STOP_REACHED_METERS,
  type CuratedNavigationStop,
} from '../routes/curatedNavigation';

/** Along-route suggestions may use a different provider's pin for the same
 * place. Match exact coordinates, or the same name with small pin drift,
 * without hiding other branches of that business along the route. */
export function isRouteDestination(place: { lat: number; lon: number; name: string }, target: NavigationTarget | null): boolean {
  if (!target) return false;
  if (place.lat === target.lat && place.lon === target.lon) return true;
  const label = target.label?.trim().toLowerCase();
  return Boolean(label && place.name.trim().toLowerCase() === label && metersBetween(place, target) <= 20);
}

const NAV_STEP_ARRIVAL_RADIUS_M = 30;
/** Avoid repeated route requests while parked at the finish with missed stops. */
const CURATED_FINISH_REPLAN_COOLDOWN_MS = 30_000;
/** Shown briefly after a successful reroute; styled as information, not a warning. */
export const ROUTE_UPDATED_NOTICE = 'Route updated.';
export const FOREGROUND_ONLY_NAVIGATION_NOTICE = 'Keep Rider Comms open for directions. Guidance pauses when the screen locks.';
const ROUTE_UPDATED_NOTICE_MS = 4000;
/** The puck and camera glide to where the rider will be when the next fix
 * is due (fixes arrive about once a second), so motion never stops. */
export const NAV_PUCK_GLIDE_MS = 1000;
const IOS_RECENTRE_CHECK_MS = 700;
const IOS_RECENTRE_MAX_MS = 2200;
const IOS_RECENTRE_POLL_MS = 250;

/** Where to draw the navigation puck: now, and at the end of its glide. */
export interface NavigationPuckPlacement {
  now: { lat: number; lon: number };
  target: { lat: number; lon: number };
  glideMs: number;
  /** Interpolate on the existing route geometry, not across its corners. */
  routeGlide?: NavigationPuckGlide;
  /** Screen direction of the cone around the puck; null hides it. */
  coneDegrees: number | null;
}

/** What the arrival card shows once the rider reaches the destination. */
export interface NavigationArrival {
  label: string | null;
  seconds: number;
  distanceMeters: number;
  endedAt: number;
  recordedDistance: number | null;
}

/** Room under the trip for the route preview card, and above it for the
 * from/to bar and the riding-style chips. */
const ROUTE_PREVIEW_SHEET_PADDING = 300;
const ROUTE_PREVIEW_TOP_PADDING = 210;

function withoutAlternatives(route: InAppNavigationRoute): InAppNavigationRoute {
  if (!('alternatives' in route)) return route;
  const { alternatives: _others, ...rest } = route;
  return rest;
}

type NavigationMode = 'drive' | 'cycle';
type TripRouting = { mode: NavigationMode; avoidance: RouteAvoidance };

function routeErrorMessage(error: unknown): string | undefined {
  const code = error instanceof ApiError && error.body && typeof error.body === 'object'
    ? (error.body as Record<string, unknown>).error : error instanceof Error ? error.message : null;
  if (code === 'apple_no_motorway_free_route') return 'No route without motorways was found. No motorway route was substituted.';
  if (code === 'apple_motorway_verification_unavailable') return 'We couldn’t verify a route without motorways. No motorway route was substituted.';
  if (code === 'apple_no_cycling_route' || code === 'apple_cycling_unavailable') return 'No cycling route is available. We won’t switch to driving directions.';
  return undefined;
}

type RouteStartOptions = {
  preview?: boolean;
  origin?: { lat: number; lon: number } | null;
  resolveOrigin?: () => Promise<{ lat: number; lon: number } | null>;
  onFailure?: (message: string) => void;
};
export type RoutePreviewStopAction = { index: number; action: 'earlier' | 'later' | 'remove' };
export type RoutePreviewStopIssue = RoutePreviewStopAction & { message: string };

/** The ways there, shown before Start (RoutePreviewSheet). */
export interface RoutePreview {
  target: NavigationTarget;
  /** Fastest, Twisty or No motorways, for this trip (shared RouteStyle). */
  style: RouteStyle;
  mode?: NavigationMode;
  routes: InAppNavigationRoute[];
  /** Shared routeChoices for routes: time, tag (Fastest, Twisty, +6 min). */
  choices: RouteChoice[];
  /** The one Start will follow. */
  index: number;
  /** A stop added before Start (petrol, a café): every way goes through it. */
  stop?: NavigationStop | null;
  /** Ordered rider-added stops, excluding the final destination. */
  stops?: readonly NavigationStop[];
}

export interface InAppNavigation {
  activeRoute: InAppNavigationRoute | null;
  navigationDestination: NavigationTarget | null;
  navigationStepIndex: number;
  navigationLoading: boolean;
  navigationNotice: string | null;
  navigationMuted: boolean;
  setNavigationMuted: React.Dispatch<React.SetStateAction<boolean>>;
  navigationFollowing: boolean;
  navigationSpeedMps: number | null;
  navigationPuck: NavigationPuckPlacement | null;
  /** The route line to draw: what is still to ride, or all of it (null when not navigating). */
  navigationRouteLine: readonly { lat: number; lon: number }[] | null;
  navigationTrafficLines: ReadonlyArray<{ speed: 'slow' | 'jam'; coordinates: { lat: number; lon: number }[] }>;
  currentNavigationStep: InAppNavigationRoute['steps'][number] | null;
  fitRoute: (nextRoute: InAppNavigationRoute) => void;
  focusNavigationCamera: (
    here: { lat: number; lon: number },
    routeForCamera: InAppNavigationRoute,
    stepIndex: number,
    gpsHeading?: number | null,
    speedMps?: number | null,
    glideMs?: number,
    transition?: 'recentre',
  ) => void;
  finishInAppNavigation: (arrived?: boolean) => void;
  /** Set on arrival until the rider dismisses it or starts another route. */
  navigationArrival: NavigationArrival | null;
  dismissNavigationArrival: () => void;
  /** Plans the way there. Parked, it opens the route preview (the ways
   * there, then Start); with `preview: false` it starts on the fastest. */
  startInAppNavigation: (target: NavigationTarget, options?: RouteStartOptions) => Promise<void>;
  /** The ways there before Start, as in Google Maps and Waze. */
  routePreview: RoutePreview | null;
  routePreviewStopIssue: RoutePreviewStopIssue | null;
  dismissRoutePreviewStopIssue: () => void;
  chooseRoutePreview: (index: number) => void;
  startRoutePreview: () => void;
  closeRoutePreview: () => void;
  /** Asks again with these avoid settings (motorways, tolls, ferries);
   * false, with the routes shown left as they were, when none comes back. */
  replanRoutePreview: (avoidance: RouteAvoidance) => Promise<boolean>;
  /** Asks again for a riding style (Fastest, Twisty, No motorways), for this
   * trip only; false, with the routes left as they were, when none comes back. */
  setRoutePreviewStyle: (style: RouteStyle) => Promise<boolean>;
  /** Takes the stop added before Start back out; false if no way comes back. */
  removeRoutePreviewStop: () => Promise<boolean>;
  startCuratedNavigation: (route: CuratedRoute, onFailure?: (message: string) => void) => Promise<void>;
  curatedRemainingStops: CuratedNavigationStop[];
  curatedStopPins: readonly (CuratedNavigationStop & { badge: 'S' | number })[];
  stopFollowingRoute: () => void;
  resumeFollowingRoute: () => void;
  /** The stop on the way the route goes through, if any. */
  navigationStop: NavigationStop | null;
  navigationStops: readonly NavigationStop[];
  editingRouteStops: boolean;
  moveRouteStop: (index: number, direction: -1 | 1) => Promise<boolean>;
  removeRouteStop: (index: number) => Promise<boolean>;
  findStopsOnTheWay: (query: string) => Promise<StopOnTheWay<PlaceAlongRoute>[]>;
  addNavigationStop: (place: { lat: number; lon: number; name: string }, options?: { inlineFailure: boolean }) => Promise<boolean>;
  /** Drops the stop on the way (not wanted after all) and routes on from here. */
  skipNavigationStop: () => Promise<boolean>;
}

/**
 * Owns active in-app turn-by-turn navigation: requesting/rerouting the
 * route, the GPS watcher that advances steps and drives the adaptive
 * camera, and the voice-prompt announcements. This is the most
 * interdependent slice of MapScreen (map ref, camera state refs, GPS
 * subscription) -- extracted as a single cohesive move rather than split
 * further, to avoid restructuring the callback wiring between pieces that
 * depend tightly on each other's timing.
 */
export const NAVIGATION_KEEP_AWAKE_TAG = 'rider-comms-navigation';
/** Within this of a stop on the way, the rider has reached it. */
const NAV_STOP_REACHED_RADIUS_M = 80;

export interface NavigationStop { lat: number; lon: number; label: string }

export function useInAppNavigation(
  client: RiderCommsClient,
  mapRef: React.RefObject<MapView | null>,
  mapReady: boolean,
  reduceMotionEnabled: boolean,
  insets: { top: number; bottom: number },
  spacing: { sm: number; md: number },
  viewportHeight: number,
  navigationBannerHeight: number,
  navigationSummaryHeight: number,
  unitSystem: UnitSystem,
  currentLocation: { lat: number; lon: number } | null,
  currentLocationAccuracyRef: React.RefObject<number | null>,
  requestCurrentLocation: (showSettingsPrompt: boolean, accuracy?: Location.Accuracy) => Promise<{ lat: number; lon: number; accuracyMeters?: number | null } | null>,
  publishFix: (fix: MapDeviceFix) => unknown,
  setSelectedPlace: (place: null) => void,
  setNavigationTarget: (target: null) => void,
  setSelectedHazardId: (id: null) => void,
  routeAvoidance: RouteAvoidance = DEFAULT_ROUTE_AVOIDANCE,
  spokenDirections = true,
  mode: NavigationMode = 'drive',
): InAppNavigation {
  const stopEditPending = React.useRef(false);
  const [editingRouteStops, setEditingRouteStops] = React.useState(false);
  // Settings → Voice and sound: each new route starts muted or not.
  const spokenDirectionsRef = React.useRef(spokenDirections);
  spokenDirectionsRef.current = spokenDirections;
  // Read through a ref so a settings change doesn't rebuild the route callbacks.
  const routeAvoidanceRef = React.useRef(routeAvoidance);
  routeAvoidanceRef.current = routeAvoidance;
  const modeRef = React.useRef(mode);
  modeRef.current = mode;
  const activeTripRouting = React.useRef<TripRouting | null>(null);
  const previewReplanning = React.useRef(false);
  const nextTripRouting = React.useCallback((): TripRouting => ({ mode: modeRef.current, avoidance: routeAvoidanceRef.current }), []);
  const [activeRoute, setActiveRoute] = React.useState<InAppNavigationRoute | null>(null);
  const [routePreview, setRoutePreview] = React.useState<(RoutePreview & { origin: { lat: number; lon: number }; stop: NavigationStop | null; routing: TripRouting }) | null>(null);
  const routePlanRequest = React.useRef(0);
  React.useEffect(() => () => { routePlanRequest.current += 1; }, []);
  const routePreviewRef = React.useRef(routePreview);
  const [routePreviewStopIssue, setRoutePreviewStopIssue] = React.useState<RoutePreviewStopIssue | null>(null);
  const previewStopIssueVersion = React.useRef(0);
  const dismissRoutePreviewStopIssue = React.useCallback(() => {
    previewStopIssueVersion.current += 1;
    setRoutePreviewStopIssue(null);
  }, []);
  routePreviewRef.current = routePreview;
  // Set once planRoutePreview exists (below), for adding a stop before Start.
  const planRoutePreviewRef = React.useRef<(avoidance: RouteAvoidance, style: RouteStyle, stops?: readonly NavigationStop[]) => Promise<boolean>>(async () => false);
  // Keep the screen awake for a rider glancing down while navigating.
  const navigating = activeRoute !== null;
  React.useEffect(() => {
    if (!navigating) return;
    activateKeepAwakeAsync(NAVIGATION_KEEP_AWAKE_TAG).catch(() => {});
    return () => { deactivateKeepAwake(NAVIGATION_KEEP_AWAKE_TAG).catch(() => {}); };
  }, [navigating]);
  const [navigationDestination, setNavigationDestination] = React.useState<NavigationTarget | null>(null);
  const [navigationStepIndex, setNavigationStepIndex] = React.useState(0);
  const [navigationLoading, setNavigationLoading] = React.useState(false);
  const [navigationNotice, setNavigationNotice] = React.useState<string | null>(null);
  const [foregroundOnlyRoute, setForegroundOnlyRoute] = React.useState<InAppNavigationRoute | null>(null);
  const [navigationMuted, setNavigationMuted] = React.useState(false);
  const [navigationFollowing, setNavigationFollowing] = React.useState(true);
  const [navigationSpeedMps, setNavigationSpeedMps] = React.useState<number | null>(null);
  const [navigationPuck, setNavigationPuck] = React.useState<NavigationPuckPlacement | null>(null);
  /** The route still to ride (PWA: trimNavigationRouteLine); null draws all of it. */
  const [routeLineAhead, setRouteLineAhead] = React.useState<{ lat: number; lon: number }[] | null>(null);
  // How far along the route the drawn line now starts (the ridden part is
  // dropped), so the traffic colours drop away with it.
  const [routeLineFromMeters, setRouteLineFromMeters] = React.useState<number | null>(null);
  const navOffRouteSince = React.useRef<number | null>(null);
  const curatedFinishReplanAt = React.useRef<number | null>(null);
  // When the rider stopped close to the destination (shared navigationArrival).
  const arrivalStoppedSince = React.useRef<number | null>(null);
  const navRerouting = React.useRef(false);
  // Ignore late route results once their trip or request is superseded.
  const navRouteUpdate = React.useRef(0);
  const beginNavRouteUpdate = React.useCallback((blocksProgress = false) => {
    if (blocksProgress) navRerouting.current = true;
    return ++navRouteUpdate.current;
  }, []);
  // A stop on the way (petrol found along the route); every route asked for
  // goes through it until the rider gets there.
  const navigationStopsRef = React.useRef<readonly NavigationStop[]>([]);
  const [navigationStops, setNavigationStopsState] = React.useState<readonly NavigationStop[]>([]);
  const setNavigationStops = React.useCallback((stops: readonly NavigationStop[]) => {
    navigationStopsRef.current = stops;
    setNavigationStopsState(stops);
  }, []);
  const navigationStop = navigationStops[0] ?? null;
  const setNavigationStop = React.useCallback((stop: NavigationStop | null) => {
    setNavigationStops(stop ? [stop] : []);
  }, [setNavigationStops]);
  // The stop, as the last argument of a route request, only when there is one.
  const curatedStopsRef = React.useRef<CuratedNavigationStop[]>([]);
  const [curatedOrder, setCuratedOrder] = React.useState<readonly CuratedNavigationStop[]>([]);
  const [curatedRemainingStops, setCuratedRemainingStops] = React.useState<CuratedNavigationStop[]>([]);
  const updateCuratedStops = React.useCallback((stops: CuratedNavigationStop[]) => {
    curatedStopsRef.current = stops;
    setCuratedRemainingStops(stops);
  }, []);
  // A petrol stop comes before the remaining curated stops, without replacing
  // the itinerary. This is the backend's ordered `waypoints` contract.
  const routeStops = React.useCallback((): [NavigationStop | null, NavigationStop[]] => {
    const [next, ...remaining] = navigationStopsRef.current;
    return [next ?? null, [...remaining, ...curatedStopsRef.current]];
  }, []);
  // Preserve the three-argument request when there are no stops. When
  // present, the first manual stop is the via and the remaining ordered
  // stops precede any still-unreached curated checkpoints.
  const getRouteThroughStops = React.useCallback((
    origin: { lat: number; lon: number },
    target: NavigationTarget,
    via: NavigationStop | null,
    planned: readonly NavigationStop[],
    routing = activeTripRouting.current ?? nextTripRouting(),
  ): Promise<InAppNavigationRoute> => {
    if (routing.mode === 'cycle') return client.getCyclingRoute(origin, target, via, planned);
    const { avoidance } = routing;
    if (planned.length) return client.getDrivingRoute(origin, target, avoidance, via, planned);
    if (via) return client.getDrivingRoute(origin, target, avoidance, via);
    return client.getDrivingRoute(origin, target, avoidance);
  }, [client, nextTripRouting]);
  // Where the rider is and how long is left there, from the latest fix, for
  // the faster-route check.
  const latestRouteProgress = React.useRef<{ route: InAppNavigationRoute; here: { lat: number; lon: number }; remainingSeconds: number } | null>(null);
  const navigationFollowingRef = React.useRef(true);
  // Read inside the GPS watchPositionAsync callback below instead of closing
  // over the state values directly, so that effect's own dependency array
  // doesn't need navigationStepIndex/navigationMuted -- without this, the
  // whole location subscription would tear down and re-subscribe on every
  // single maneuver step and every mute toggle, instead of only when
  // navigation actually starts or stops.
  const navigationStepIndexRef = React.useRef(0);
  const navigationMutedRef = React.useRef(false);
  const navigationCameraHeading = React.useRef<number | null>(null);
  // The map's rotation as last set by the app (heading-up follow, or north
  // up for the overview), for the puck's direction cone.
  const mapHeadingRef = React.useRef(0);
  // Time and distance since the route started (reroutes included).
  const tripRef = React.useRef<{ trip: NavigationTrip; label: string | null } | null>(null);
  const [navigationArrival, setNavigationArrival] = React.useState<NavigationArrival | null>(null);
  // Learned per device: how far the map SDK's real perspective is from the
  // shared camera model (Apple Maps and Google Maps differ).
  const navigationCameraCorrection = React.useRef(1);
  const navigationCameraFitTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const iosRecentreUntil = React.useRef(0);
  const cameraFitGeneration = React.useRef(0);
  const [navGpsTracker] = React.useState(() => new NavigationGpsTracker());
  const latestIosNavigationFixAt = React.useRef(0);
  const latestIosSpeedFixAt = React.useRef(0);
  const committedIosRoute = React.useRef<InAppNavigationRoute | null>(null);
  const announcedNavigationStep = React.useRef<{ route: InAppNavigationRoute; index: number } | null>(null);
  const navigationPromptProgress = React.useRef<{ route: InAppNavigationRoute; targetIndex: number; stage: number } | null>(null);
  const finalNavigationPrompt = React.useRef<{ route: InAppNavigationRoute; index: number } | null>(null);

  const currentNavigationStep = activeRoute?.steps[navigationStepIndex] ?? null;

  const navigationTopOcclusion = navigationBannerHeight + (Platform.OS === 'ios' ? 0 : insets.top + spacing.sm);
  const fitRoute = React.useCallback((nextRoute: Pick<InAppNavigationRoute, 'coordinates'>, bottomPadding?: number, topPadding?: number) => {
    const map = mapRef.current;
    if (!mapReady || !map || nextRoute.coordinates.length < 2) return;
    navigationFollowingRef.current = false;
    iosRecentreUntil.current = 0;
    cameraFitGeneration.current += 1;
    if (navigationCameraFitTimer.current) {
      clearTimeout(navigationCameraFitTimer.current);
      navigationCameraFitTimer.current = null;
    }
    setNavigationFollowing(false);
    navigationCameraHeading.current = null;
    mapHeadingRef.current = 0;
    const ios = Platform.OS === 'ios';
    // Set orientation first without an animation. A partial camera animation
    // after fitting inherits the previous zoom and can overwrite route bounds.
    if (ios) map.setCamera({ heading: 0, pitch: 0 });
    map.fitToCoordinates(
      nextRoute.coordinates.map((coordinate) => ({ latitude: coordinate.lat, longitude: coordinate.lon })),
      {
        // At least what the banner and trip summary cover, so the route's
        // ends aren't drawn underneath them.
        edgePadding: {
          top: topPadding ?? Math.max(170, navigationTopOcclusion + 24),
          right: 64,
          bottom: bottomPadding ?? Math.max(180, navigationSummaryHeight + 24),
          left: 64,
        },
        animated: !ios || !reduceMotionEnabled,
      }
    );
    if (!ios) map.animateCamera({ heading: 0, pitch: 0 }, { duration: 250 });
  }, [mapRef, mapReady, navigationTopOcclusion, navigationSummaryHeight, reduceMotionEnabled]);

  const focusNavigationCamera = React.useCallback((
    here: { lat: number; lon: number },
    routeForCamera: InAppNavigationRoute,
    stepIndex: number,
    gpsHeading?: number | null,
    speedMps?: number | null,
    glideMs = 0,
    transition?: 'recentre',
  ) => {
    const recentre = transition === 'recentre' && Platform.OS === 'ios';
    const now = Date.now();
    // MapKit owns the one-shot animation; a GPS tick must not restart it.
    // The caller can still update the puck and route progress on every fix.
    if (Platform.OS === 'ios' && now < iosRecentreUntil.current) return;
    const step = routeForCamera.steps[stepIndex];
    if (!step || step.coordinates.length === 0) return;

    const upcomingStep = routeForCamera.steps[stepIndex + 1];
    const followingStep = routeForCamera.steps[stepIndex + 2];
    const cameraPath = combineNavigationCameraPaths(
      step.coordinates,
      upcomingStep?.coordinates,
      followingStep?.coordinates,
    );
    if (cameraPath.length === 0) return;

    const maneuverDistance = remainingDistanceOnPathMeters(here, step.coordinates);
    const defaultProfile = navigationCameraProfile({
      speedMps,
      maneuverDistanceMeters: maneuverDistance,
      maneuver: upcomingStep?.maneuver,
    });
    const pitchProfile = Platform.OS === 'ios' && (!Number.isFinite(speedMps) || Number(speedMps) < 7)
      ? { ...defaultProfile, pitch: Math.min(38, defaultProfile.pitch) }
      : defaultProfile;
    const profile = Platform.OS === 'ios' ? {
      ...pitchProfile,
      zoom: navigationCameraZoomForDock({ zoom: pitchProfile.zoom, viewportHeight,
        topOcclusion: navigationTopOcclusion, bottomOcclusion: navigationSummaryHeight,
        collapsedDockHeight: NAVIGATION_SUMMARY_BASE_HEIGHT + Math.max(insets.bottom, spacing.sm) }),
    } : pitchProfile;

    const headingTarget = lookAheadCoordinateOnPath(
      here,
      cameraPath,
      Math.min(70, Math.max(35, profile.lookAheadMeters * 0.35)),
    );
    const routeHeading = bearingDegrees(here, headingTarget);
    const movingSpeed = Number.isFinite(speedMps) ? Number(speedMps) : null;
    const candidateHeading = recentre && navigationCameraHeading.current !== null ? navigationCameraHeading.current : movingSpeed !== null
      && movingSpeed > 2.5
      && Number.isFinite(gpsHeading)
      && (gpsHeading ?? -1) >= 0
      ? Number(gpsHeading)
      : routeHeading;
    const heading = stabilizeNavigationHeading(
      navigationCameraHeading.current,
      candidateHeading,
      movingSpeed,
    );
    navigationCameraHeading.current = heading;

    if (!mapReady || !navigationFollowingRef.current) return;
    // Centre straight ahead along the camera heading so the rider stays
    // centred left-to-right and lands in the clear band between the banner
    // and the trip summary. The control dock sits at the right edge, clear
    // of a centred rider, so only the summary bounds the bottom.
    const topOcclusion = navigationTopOcclusion;
    const aheadMeters = navigationCameraCorrection.current * navigationCentreAheadMeters({
      viewportHeight,
      topOcclusion,
      bottomOcclusion: navigationSummaryHeight,
      zoom: profile.zoom,
      pitch: profile.pitch,
      latitude: here.lat,
    });
    const centre = offsetAlongHeading(here.lat, here.lon, heading, aheadMeters);
    const camera = {
      center: { latitude: centre.lat, longitude: centre.lng },
      heading,
      pitch: profile.pitch,
      // Google Maps (Android) reads zoom; Apple Maps (iPhone) reads altitude.
      zoom: profile.zoom,
      altitude: navigationCameraAltitudeMeters({
        viewportHeight,
        zoom: profile.zoom,
        pitch: profile.pitch,
        latitude: here.lat,
      }),
    };
    // While moving, glide with the puck to its next predicted position.
    const gliding = glideMs > 0 && movingSpeed !== null && movingSpeed > 1.5;
    const transitionDuration = gliding ? glideMs : movingSpeed !== null && movingSpeed <= 1.5 ? 650 : 500;
    const settleDuration = recentre ? IOS_RECENTRE_CHECK_MS : transitionDuration;
    if (recentre) iosRecentreUntil.current = reduceMotionEnabled ? 0 : now + IOS_RECENTRE_MAX_MS;
    const generation = ++cameraFitGeneration.current;
    mapHeadingRef.current = heading;
    if (reduceMotionEnabled) {
      mapRef.current?.setCamera(camera);
    } else {
      mapRef.current?.animateCamera(camera, { duration: transitionDuration });
    }
    // Once the camera settles, check where the map really drew the rider
    // and nudge the learned correction towards the target.
    if (navigationCameraFitTimer.current) clearTimeout(navigationCameraFitTimer.current);
    const measureAnchor = () => {
      navigationCameraFitTimer.current = null;
      if (generation !== cameraFitGeneration.current || !navigationFollowingRef.current) return;
      const pointForCoordinate = mapRef.current?.pointForCoordinate;
      if (typeof pointForCoordinate !== 'function') return;
      void pointForCoordinate.call(mapRef.current, { latitude: here.lat, longitude: here.lon }).then((point) => {
        if (generation !== cameraFitGeneration.current || !navigationFollowingRef.current || !Number.isFinite(point?.y)) return;
        const metresPerPoint = navigationMetresPerPoint(profile.zoom, here.lat);
        navigationCameraCorrection.current = nextNavigationCameraCorrection(navigationCameraCorrection.current, {
          targetOffset: navigationRiderScreenOffset(viewportHeight, topOcclusion, navigationSummaryHeight),
          measuredOffset: point.y - viewportHeight / 2,
          flatOffset: metresPerPoint > 0 ? aheadMeters / metresPerPoint : Number.NaN,
          pitch: profile.pitch,
        });
      }).catch(() => {});
    };

    // The iOS map suppresses region events during animateCamera. Read the
    // actual camera instead; a large reframe often outlasts the JS duration.
    const checkRecentre = () => {
      if (generation !== cameraFitGeneration.current || !navigationFollowingRef.current) return;
      const remaining = iosRecentreUntil.current - Date.now();
      if (remaining <= 0) { measureAnchor(); return; }
      navigationCameraFitTimer.current = setTimeout(checkRecentre, Math.min(remaining, IOS_RECENTRE_POLL_MS));
      const map = mapRef.current;
      if (typeof map?.getCamera !== 'function') return;
      void map.getCamera().then((actual) => {
        if (generation !== cameraFitGeneration.current || !navigationFollowingRef.current || !actual?.center || !iosRecentreUntil.current || Date.now() >= iosRecentreUntil.current) return;
        const distance = metersBetween({ lat: centre.lat, lon: centre.lng }, { lat: actual.center.latitude, lon: actual.center.longitude });
        const expectedAltitude = camera.altitude;
        const headingDelta = Math.abs(((actual.heading - camera.heading + 540) % 360) - 180);
        if (!Number.isFinite(distance)
          || distance > 16
          || !Number.isFinite(actual.altitude)
          || Math.abs(actual.altitude! - expectedAltitude) > Math.max(12, expectedAltitude * 0.06)
          || !Number.isFinite(headingDelta) || headingDelta > 5
          || !Number.isFinite(actual.pitch) || Math.abs(actual.pitch - camera.pitch) > 5) return;
        if (navigationCameraFitTimer.current) clearTimeout(navigationCameraFitTimer.current);
        iosRecentreUntil.current = 0;
        measureAnchor();
      }).catch(() => {});
    };

    navigationCameraFitTimer.current = setTimeout(
      recentre && !reduceMotionEnabled ? checkRecentre : measureAnchor,
      (reduceMotionEnabled ? 0 : settleDuration) + 80,
    );
  }, [mapRef, mapReady, navigationTopOcclusion, navigationSummaryHeight, reduceMotionEnabled, viewportHeight, insets.bottom, spacing.sm]);

  React.useEffect(() => {
    navigationFollowingRef.current = navigationFollowing;
  }, [navigationFollowing]);

  React.useEffect(() => () => {
    cameraFitGeneration.current += 1;
    if (navigationCameraFitTimer.current) clearTimeout(navigationCameraFitTimer.current);
  }, []);

  React.useEffect(() => {
    if (navigationNotice !== ROUTE_UPDATED_NOTICE) return undefined;
    const timer = setTimeout(() => {
      setNavigationNotice((current) => (current === ROUTE_UPDATED_NOTICE ? null : current));
    }, ROUTE_UPDATED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [navigationNotice]);

  React.useEffect(() => {
    navigationStepIndexRef.current = navigationStepIndex;
  }, [navigationStepIndex]);

  React.useEffect(() => {
    navigationMutedRef.current = navigationMuted;
  }, [navigationMuted]);

  React.useEffect(() => {
    if (navigationMuted) void stopNavigationPrompt();
  }, [navigationMuted]);

  const browseLocation = React.useRef(currentLocation);
  browseLocation.current = currentLocation;
  const finishInAppNavigation = React.useCallback((arrived = false) => {
    const lastProgress = latestRouteProgress.current;
    latestRouteProgress.current = null;
    activeTripRouting.current = null;
    const latestIosFixIsFresh = Date.now() - latestIosNavigationFixAt.current <= 15_000;
    const browseCentre = latestIosFixIsFresh && lastProgress ? lastProgress.here : browseLocation.current;
    committedIosRoute.current = null;
    if (Platform.OS === 'ios') {
      routePlanRequest.current += 1;
      previewReplanning.current = false;
      setNavigationLoading(false);
    }
    setActiveRoute(null);
    setForegroundOnlyRoute(null);
    setNavigationPuck(null);
    setRouteLineAhead(null);
    setRouteLineFromMeters(null);
    setNavigationDestination(null);
    setNavigationStepIndex(0);
    announcedNavigationStep.current = null;
    navigationPromptProgress.current = null;
    finalNavigationPrompt.current = null;
    navOffRouteSince.current = null;
    curatedFinishReplanAt.current = null;
    ++navRouteUpdate.current;
    navRerouting.current = false;
    navGpsTracker.reset();
    latestIosNavigationFixAt.current = 0;
    latestIosSpeedFixAt.current = 0;
    navigationCameraHeading.current = null;
    iosRecentreUntil.current = 0;
    cameraFitGeneration.current += 1;
    if (navigationCameraFitTimer.current) clearTimeout(navigationCameraFitTimer.current);
    navigationCameraFitTimer.current = null;
    navigationFollowingRef.current = true;
    setNavigationFollowing(true);
    setNavigationMuted(false);
    setNavigationSpeedMps(null);
    setNavigationNotice(arrived ? 'You’ve arrived.' : null);
    setNavigationStop(null);
    updateCuratedStops([]);
    setCuratedOrder([]);
    arrivalStoppedSince.current = null;
    const trip = tripRef.current;
    tripRef.current = null;
    const endedAt = Date.now();
    setNavigationArrival(arrived && trip ? {
      label: trip.label, endedAt,
      seconds: navigationTripSeconds(trip.trip, endedAt),
      distanceMeters: trip.trip.distanceMeters,
      recordedDistance: trip.trip.last ? trip.trip.distanceMeters : null,
    } : null);
    if (Platform.OS === 'ios') {
      // Reset the whole browsing camera at once. A partial orientation
      // animation can inherit the close guidance zoom and an obscured puck.
      mapRef.current?.setCamera({
        heading: 0, pitch: 0, altitude: 1600,
        ...(browseCentre ? { center: { latitude: browseCentre.lat, longitude: browseCentre.lon } } : {}),
      });
    } else {
      mapRef.current?.animateCamera({ heading: 0, pitch: 0 }, { duration: 350 });
    }
    void stopNavigationPrompt().finally(() => {
      if (arrived && !navigationMutedRef.current) speakNavigationPrompt('You’ve arrived.');
    });
  }, [mapRef, navGpsTracker, setNavigationStop, updateCuratedStops]);

  const applyInAppRoute = React.useCallback((nextRoute: InAppNavigationRoute, origin: { lat: number; lon: number }, target: NavigationTarget, rerouting: boolean, notice: string = ROUTE_UPDATED_NOTICE) => {
    // The ways there were offered in the route preview; guidance follows one.
    const chosen = withoutAlternatives(nextRoute);
    committedIosRoute.current = chosen;
    setActiveRoute(chosen);
    setNavigationDestination(target);
    setNavigationStepIndex(0);
    announcedNavigationStep.current = null;
    navigationPromptProgress.current = null;
    finalNavigationPrompt.current = null;
    setNavigationNotice(rerouting ? notice : null);
    navOffRouteSince.current = null;
    if (!rerouting) {
      ++navRouteUpdate.current;
      navRerouting.current = false;
      navigationCameraHeading.current = null;
      latestIosNavigationFixAt.current = 0;
      latestIosSpeedFixAt.current = 0;
      if (Platform.OS === 'ios') setNavigationSpeedMps(null);
      setNavigationMuted(!spokenDirectionsRef.current);
      tripRef.current = { trip: startNavigationTrip(Date.now()), label: target.label ?? null };
      setNavigationArrival(null);
    }
    // Replans update guidance, not the rider's decision to browse or view the route.
    const shouldFollow = !rerouting || Platform.OS !== 'ios' || navigationFollowingRef.current;
    navigationFollowingRef.current = shouldFollow;
    setNavigationFollowing(shouldFollow);
    iosRecentreUntil.current = 0;
    if (shouldFollow && chosen.steps[0]) focusNavigationCamera(origin, chosen, 0);
  }, [focusNavigationCamera]);

  const requestInAppReroute = React.useCallback(async (
    origin: { lat: number; lon: number },
    target: NavigationTarget,
    onFailure: (message?: string) => void,
  ) => {
    const update = beginNavRouteUpdate(true);
    try {
      const stops = navigationStopsRef.current;
      const checkpoints = curatedStopsRef.current;
      const [via, pending] = routeStops();
      const nextRoute = await getRouteThroughStops(origin, target, via, pending);
      if (update === navRouteUpdate.current && stops === navigationStopsRef.current && checkpoints === curatedStopsRef.current) applyInAppRoute(nextRoute, origin, target, true);
    } catch (error) {
      if (update === navRouteUpdate.current) onFailure(routeErrorMessage(error));
    } finally {
      if (update === navRouteUpdate.current) navRerouting.current = false;
    }
  }, [applyInAppRoute, beginNavRouteUpdate, getRouteThroughStops, routeStops]);

  // Every few minutes, check for a faster route from here with live
  // traffic, and switch when it saves enough (shared fasterRouteSavingSeconds),
  // saying so rather than asking for a tap the rider can't make.
  const navigatingTo = activeRoute ? navigationDestination : null;
  React.useEffect(() => {
    if (!navigatingTo || activeTripRouting.current?.mode === 'cycle') return;
    let checking = false;
    const timer = setInterval(() => {
      const progress = latestRouteProgress.current;
      if (checking || navRerouting.current || !progress) return;
      checking = true;
      const update = beginNavRouteUpdate();
      const stops = navigationStopsRef.current;
      const checkpoints = curatedStopsRef.current;
      const [via, planned] = routeStops();
      void getRouteThroughStops(progress.here, navigatingTo, via, planned)
        .then((candidate) => {
          const latest = latestRouteProgress.current;
          if (update !== navRouteUpdate.current || !latest || latest.route !== progress.route
            || stops !== navigationStopsRef.current || checkpoints !== curatedStopsRef.current) return;
          const saving = fasterRouteSavingSeconds(latest.remainingSeconds, candidate.durationSeconds);
          if (saving <= 0) return;
          const announcement = fasterRouteAnnouncement(saving);
          applyInAppRoute(candidate, latest.here, navigatingTo, true, announcement);
          if (!navigationMutedRef.current) speakNavigationPrompt(announcement);
        })
        .catch(() => { /* No answer: keep the route the rider is on. */ })
        .finally(() => { checking = false; });
    }, FASTER_ROUTE_CHECK_MS);
    return () => clearInterval(timer);
  }, [applyInAppRoute, beginNavRouteUpdate, getRouteThroughStops, navigatingTo, routeStops]);

  /** Petrol (or a café) along the rest of the route, ordered by what each
   * adds (shared routeAheadPath and stopsOnTheWay). */
  const findStopsOnTheWay = React.useCallback(async (query: string): Promise<StopOnTheWay<PlaceAlongRoute>[]> => {
    const planning = routePreviewRef.current;
    if (!activeRoute && planning) {
      // Before Start: along the whole of the way shown.
      const way = planning.routes[planning.index];
      if (!way || way.coordinates.length < 2) return [];
      const { places } = await client.searchAlongRoute(query, way.coordinates);
      return stopsOnTheWay(places.filter((place) => !isRouteDestination(place, planning.target)), way.durationSeconds);
    }
    const route = activeRoute;
    const progress = latestRouteProgress.current;
    const here = progress?.route === route ? progress.here : currentLocation;
    if (!route || !here) return [];
    const path = routeAheadPath(route.coordinates, here);
    if (path.length < 2) return [];
    const { places } = await client.searchAlongRoute(query, path);
    return stopsOnTheWay(places.filter((place) => !isRouteDestination(place, navigationDestination)),
      progress?.route === route ? progress.remainingSeconds : route.durationSeconds);
  }, [activeRoute, client, currentLocation, navigationDestination]);

  // Commit an edit only once the complete replacement route is available.
  // Keep stop state and the route line in sync when a request fails or goes stale.
  const editNavigationStops = React.useCallback(async (
    next: readonly NavigationStop[],
    message: string,
    failure: string,
  ): Promise<boolean> => {
    const progress = latestRouteProgress.current;
    const here = progress?.route === activeRoute ? progress.here : currentLocation;
    const target = navigationDestination;
    if (!activeRoute || !here || !target || stopEditPending.current) return false;
    stopEditPending.current = true;
    setEditingRouteStops(true);
    const previous = navigationStopsRef.current;
    const checkpoints = curatedStopsRef.current;
    const update = beginNavRouteUpdate(true);
    try {
      const [via, ...ordered] = next;
      const route = await getRouteThroughStops(here, target, via ?? null, [...ordered, ...checkpoints]);
      if (update !== navRouteUpdate.current || navigationStopsRef.current !== previous
        || checkpoints !== curatedStopsRef.current) return false;
      setNavigationStops(next);
      applyInAppRoute(route, here, target, true, message);
      if (!navigationMutedRef.current) speakNavigationPrompt(message);
      return true;
    } catch {
      if (update === navRouteUpdate.current) setNavigationNotice(failure);
      return false;
    } finally {
      stopEditPending.current = false;
      setEditingRouteStops(false);
      if (update === navRouteUpdate.current) navRerouting.current = false;
    }
  }, [activeRoute, applyInAppRoute, beginNavRouteUpdate, currentLocation, getRouteThroughStops, navigationDestination, setNavigationStops]);

  const editPreviewStops = React.useCallback(async (
    next: readonly NavigationStop[],
    failure: string,
    inlineFailure = false,
    owner?: RoutePreviewStopAction,
  ): Promise<boolean> => {
    const planning = routePreviewRef.current;
    if (!planning || stopEditPending.current) return false;
    stopEditPending.current = true;
    setEditingRouteStops(true);
    dismissRoutePreviewStopIssue();
    const issueVersion = previewStopIssueVersion.current;
    try {
      const applied = await planRoutePreviewRef.current(routeAvoidanceRef.current, planning.style, next);
      if (!applied && !inlineFailure && routePreviewRef.current === planning
        && issueVersion === previewStopIssueVersion.current) {
        const detail = 'The route shown is unchanged. Try again.';
        if (Platform.OS === 'ios' && owner) setRoutePreviewStopIssue({ ...owner, message: `${failure}. ${detail}` });
        else Alert.alert(failure, detail);
      }
      return applied;
    } finally {
      stopEditPending.current = false;
      setEditingRouteStops(false);
    }
  }, [dismissRoutePreviewStopIssue]);

  const addNavigationStop = React.useCallback((place: { lat: number; lon: number; name: string }, options?: { inlineFailure: boolean }): Promise<boolean> => {
    const planning = !activeRoute && routePreviewRef.current;
    if (isRouteDestination(place, planning ? planning.target : navigationDestination)) return Promise.resolve(false);
    const existing = planning ? planning.stops ?? [] : navigationStopsRef.current;
    const stop = { lat: place.lat, lon: place.lon, label: place.name };
    if (Platform.OS === 'ios' && (existing.length >= IOS_ROUTE_STOP_LIMIT
      || existing.some((item) => item.lat === stop.lat && item.lon === stop.lon))) {
      return Promise.resolve(false);
    }
    const next = Platform.OS === 'ios' ? [...existing, stop] : [stop];
    return planning ? editPreviewStops(next, 'Couldn’t add that stop', options?.inlineFailure)
      : editNavigationStops(next, `Stop added: ${place.name}.`, 'Couldn’t add that stop. Try again.');
  }, [activeRoute, editNavigationStops, editPreviewStops, navigationDestination]);

  const skipNavigationStop = React.useCallback((): Promise<boolean> => {
    const [stop, ...next] = navigationStopsRef.current;
    return stop ? editNavigationStops(next, `Skipped ${stop.label}.`, 'Couldn’t skip that stop. Try again.')
      : Promise.resolve(false);
  }, [editNavigationStops]);

  const removeRouteStop = React.useCallback((index: number): Promise<boolean> => {
    const planning = !activeRoute && routePreviewRef.current;
    const existing = planning ? planning.stops ?? [] : navigationStopsRef.current;
    const stop = existing[index];
    if (!stop) return Promise.resolve(false);
    const next = existing.filter((_, current) => current !== index);
    return planning ? editPreviewStops(next, 'Couldn’t remove the stop', false, { index, action: 'remove' })
      : editNavigationStops(next, `Removed ${stop.label}.`, 'Couldn’t remove the stop. Try again.');
  }, [activeRoute, editNavigationStops, editPreviewStops]);

  const moveRouteStop = React.useCallback((index: number, direction: -1 | 1): Promise<boolean> => {
    const planning = !activeRoute && routePreviewRef.current;
    const existing = planning ? planning.stops ?? [] : navigationStopsRef.current;
    const other = index + direction;
    if (!existing[index] || !existing[other]) return Promise.resolve(false);
    const next = [...existing];
    [next[index], next[other]] = [existing[other]!, existing[index]!];
    return planning ? editPreviewStops(next, 'Couldn’t reorder the stops', false, { index, action: direction < 0 ? 'earlier' : 'later' })
      : editNavigationStops(next, 'Stops reordered.', 'Couldn’t reorder the stops. Try again.');
  }, [activeRoute, editNavigationStops, editPreviewStops]);

  const fitPreview = React.useCallback((routes: readonly InAppNavigationRoute[]) => {
    fitRoute({ coordinates: routes.flatMap((route) => route.coordinates) }, ROUTE_PREVIEW_SHEET_PADDING, insets.top + ROUTE_PREVIEW_TOP_PADDING);
  }, [fitRoute, insets.top]);

  const framedPreview = React.useRef<readonly InAppNavigationRoute[] | null>(null);
  React.useEffect(() => {
    // A route can resolve before MapKit is ready. Frame the rendered
    // geometry once, rather than losing the fit or resetting a manual pan.
    const routes = routePreview?.routes;
    if (Platform.OS !== 'ios' || !routes || !mapReady || !mapRef.current
      || framedPreview.current === routes) return;
    framedPreview.current = routes;
    fitPreview(routes);
  }, [fitPreview, mapReady, mapRef, routePreview?.routes]);

  const clearPlaceCards = React.useCallback(() => {
    setSelectedPlace(null);
    setNavigationTarget(null);
    setSelectedHazardId(null);
  }, [setNavigationTarget, setSelectedHazardId, setSelectedPlace]);

  const startInAppNavigation = React.useCallback(async (
    target: NavigationTarget,
    { preview = true, origin: freshOrigin, resolveOrigin, onFailure }: RouteStartOptions = {},
  ): Promise<void> => {
    const request = ++routePlanRequest.current;
    const routing = nextTripRouting();
    dismissRoutePreviewStopIssue();
    previewReplanning.current = true;
    setNavigationLoading(true);
    setNavigationNotice(null);
    try {
      const fix = resolveOrigin ? await resolveOrigin() : freshOrigin ?? currentLocation ?? await requestCurrentLocation(true);
      if (request !== routePlanRequest.current) return;
      if (!fix) {
        if (resolveOrigin) onFailure?.('Couldn’t confirm your current location. Try again when you have a GPS signal.');
        return;
      }
      const origin = { lat: fix.lat, lon: fix.lon };
      const planned = await getRouteThroughStops(origin, target, null, [], routing);
      if (request !== routePlanRequest.current || routing.mode !== modeRef.current
        || (routing.mode === 'drive' && routeAvoidanceRef.current.highways && !routing.avoidance.highways)) return;
      updateCuratedStops([]);
      setNavigationStop(null);
      const routes = [planned, ...(planned.alternatives ?? [])].map(withoutAlternatives);
      const fastest = routeIndexForStyle(routes, 'fastest');
      if (preview) {
        // The ways there first, with the whole trip in view between the
        // from/to bar and the card.
        const next = { origin, target, style: 'fastest' as const, routing, mode: routing.mode, routes, choices: routeChoices(routes), index: fastest, stop: null };
        routePreviewRef.current = next;
        setRoutePreview(next);
        if (Platform.OS !== 'ios') fitPreview(routes);
      } else {
        activeTripRouting.current = routing;
        applyInAppRoute(routes[fastest]!, origin, target, false);
        clearPlaceCards();
      }
    } catch (routeError) {
      if (request !== routePlanRequest.current) return;
      const routeErrorCode = routeError instanceof ApiError
        && typeof routeError.body === 'object'
        && routeError.body
        && 'error' in (routeError.body as Record<string, unknown>)
        ? String((routeError.body as Record<string, unknown>).error)
        : routeError instanceof Error ? routeError.message : '';
      const message = routeErrorMessage(routeError) ?? (routing.mode === 'cycle'
        ? 'Couldn’t plan a cycling route. Try again.'
        : routeErrorCode === 'directions_not_configured'
        ? (Platform.OS === 'ios'
          ? 'Navigation isn’t available right now. Try again or open the destination in Apple Maps.'
          : 'Rider Comms navigation isn’t available right now. Choose Google Maps, Waze or Apple Maps in Settings → Map & navigation.')
        : routeErrorCode === 'directions_no_route'
          ? 'No driving route was found for that destination.'
          : 'Couldn’t plan that route. Try again or choose another navigation app.');
      const detail = routeErrorCode === 'apple_ferry_avoidance_unavailable'
        ? 'Apple Maps routing doesn’t support avoiding ferries. Your preference is unchanged. If a ferry is acceptable, turn off Avoid ferries in Settings → Map & navigation and try again.'
        : message;
      if (Platform.OS === 'ios' && onFailure) onFailure(detail);
      else Alert.alert('Couldn’t start navigation', detail);
    } finally {
      if (request === routePlanRequest.current) {
        previewReplanning.current = false;
        setNavigationLoading(false);
      }
    }
  }, [applyInAppRoute, clearPlaceCards, currentLocation, dismissRoutePreviewStopIssue, fitPreview, getRouteThroughStops, nextTripRouting, requestCurrentLocation, setNavigationStop, updateCuratedStops]);

  const chooseRoutePreview = React.useCallback((index: number) => {
    const current = routePreviewRef.current;
    if (!current?.routes[index] || index === current.index) return;
    // Start may be pressed before React commits the new selection.
    const selected = { ...current, index };
    routePreviewRef.current = selected;
    setRoutePreview(selected);
  }, []);

  const closeRoutePreview = React.useCallback(() => {
    routePlanRequest.current += 1;
    previewReplanning.current = false;
    routePreviewRef.current = null;
    setRoutePreview(null);
    dismissRoutePreviewStopIssue();
    setNavigationLoading(false);
  }, [dismissRoutePreviewStopIssue]);


  /** Replans the preview: the riding style
   * decides motorways (shared routeStyleAvoidsMotorways) and which way is
   * shown first; tolls and ferries come from the rider's settings. */
  const planRoutePreview = React.useCallback(async (
    avoidance: RouteAvoidance,
    style: RouteStyle,
    stops: readonly NavigationStop[] = routePreviewRef.current?.stops ?? [],
  ): Promise<boolean> => {
    const planning = routePreviewRef.current;
    if (!planning || previewReplanning.current) return false;
    const request = ++routePlanRequest.current;
    previewReplanning.current = true;
    setNavigationLoading(true);
    try {
      const asked = { ...avoidance, highways: routeStyleAvoidsMotorways(style, avoidance.highways) };
      const routing = { mode: planning.routing.mode, avoidance: asked };
      const [via, ...ordered] = stops;
      const planned = await getRouteThroughStops(planning.origin, planning.target, via ?? null, ordered, routing);
      if (request !== routePlanRequest.current || routePreviewRef.current !== planning) return false;
      const routes = [planned, ...(planned.alternatives ?? [])].map(withoutAlternatives);
      const preview = { ...planning, routing, style, stop: via ?? null, stops, routes, choices: routeChoices(routes), index: routeIndexForStyle(routes, style) };
      routePreviewRef.current = preview;
      setRoutePreview(preview);
      if (Platform.OS !== 'ios') fitPreview(routes);
      return true;
    } catch {
      return false;
    } finally {
      if (request === routePlanRequest.current) {
        previewReplanning.current = false;
        setNavigationLoading(false);
      }
    }
  }, [fitPreview, getRouteThroughStops]);
  planRoutePreviewRef.current = planRoutePreview;

  const removeRoutePreviewStop = React.useCallback(() => removeRouteStop(0), [removeRouteStop]);

  const replanRoutePreview = React.useCallback(
    (avoidance: RouteAvoidance) => planRoutePreview(avoidance, routePreviewRef.current?.style ?? 'fastest'),
    [planRoutePreview],
  );

  const setRoutePreviewStyle = React.useCallback(async (style: RouteStyle): Promise<boolean> => {
    if (!routePreviewRef.current || routePreviewRef.current.style === style) return false;
    return planRoutePreview(routeAvoidanceRef.current, style);
  }, [planRoutePreview]);

  const startRoutePreview = React.useCallback(() => {
    const current = routePreviewRef.current;
    if (!current || (previewReplanning.current && !stopEditPending.current) || current.routing.mode !== modeRef.current
      || (current.routing.mode === 'drive' && routeAvoidanceRef.current.highways && !current.routing.avoidance.highways)) return;
    const { routes, index, origin, target, stop, stops } = current;
    activeTripRouting.current = current.routing;
    closeRoutePreview();
    applyInAppRoute(routes[index]!, origin, target, false);
    // Reroutes keep going through the stop until the rider gets there.
    setNavigationStops(stops ?? (stop ? [stop] : []));
    clearPlaceCards();
  }, [applyInAppRoute, clearPlaceCards, closeRoutePreview, setNavigationStops]);

  /** Start the *complete* curated itinerary, including the start checkpoint,
   * not a route to its first coordinate. No external navigation handoff. */
  const startCuratedNavigation = React.useCallback(async (route: CuratedRoute, onFailure?: (message: string) => void): Promise<void> => {
    const request = Platform.OS === 'ios' ? ++routePlanRequest.current : null;
    // A fresh location fix is required before deciding whether the first
    // checkpoint has already been reached.
    const fix = await requestCurrentLocation(true, Location.Accuracy.High);
    if (request !== null && request !== routePlanRequest.current) return;
    if (!fix) {
      if (request !== null) {
        previewReplanning.current = false;
        setNavigationLoading(false);
      }
      return;
    }
    // Accuracy is metadata for checkpoint decisions, not a route coordinate.
    const origin = { lat: fix.lat, lon: fix.lon };
    const pending = initialCuratedStops(route, origin, fix.accuracyMeters);
    const destination = { lat: route.end.lat, lon: route.end.lon, label: route.name };
    setNavigationLoading(true);
    setNavigationNotice(null);
    try {
      const routing = nextTripRouting();
      const calculated = routing.mode === 'cycle'
        ? await client.getCyclingRoute(origin, destination, undefined, pending)
        : await client.getDrivingRoute(origin, destination, routing.avoidance, undefined, pending);
      if (request !== null && request !== routePlanRequest.current) return;
      if (routing.mode !== modeRef.current || (routing.mode === 'drive' && routeAvoidanceRef.current.highways && !routing.avoidance.highways)) return;
      activeTripRouting.current = routing;
      setNavigationStop(null);
      curatedFinishReplanAt.current = null;
      setCuratedOrder([route.start, ...route.waypoints]);
      updateCuratedStops(pending);
      applyInAppRoute(calculated, origin, destination, false);
      setSelectedPlace(null);
      setNavigationTarget(null);
      setSelectedHazardId(null);
    } catch (error) {
      if (request !== null && request !== routePlanRequest.current) return;
      const detail = routeErrorMessage(error) ?? 'Couldn’t calculate the full route through every planned stop. Check road conditions and try again.';
      if (Platform.OS === 'ios' && onFailure) onFailure(detail);
      else Alert.alert('Couldn’t plan the scenic route', detail);
    } finally {
      if (request === null || request === routePlanRequest.current) {
        if (request !== null) previewReplanning.current = false;
        setNavigationLoading(false);
      }
    }
  }, [applyInAppRoute, client, nextTripRouting, requestCurrentLocation, setNavigationStop, setNavigationTarget, setSelectedHazardId, setSelectedPlace, updateCuratedStops]);

  React.useEffect(() => {
    if (!activeRoute || !currentNavigationStep || navigationMuted) return;
    const last = announcedNavigationStep.current;
    if (last?.route === activeRoute && last.index === navigationStepIndex) return;
    announcedNavigationStep.current = { route: activeRoute, index: navigationStepIndex };
    const finalPrompt = finalNavigationPrompt.current;
    const alreadySpokenAtTurn = finalPrompt?.route === activeRoute && finalPrompt.index === navigationStepIndex;
    // The instruction (unless said at the turn), then "Continue for 12 mi."
    // on a long road (shared navigationStepStartPrompt).
    const prompt = navigationStepStartPrompt(currentNavigationStep.instruction, currentNavigationStep.distanceMeters, unitSystem, alreadySpokenAtTurn);
    if (prompt) speakNavigationPrompt(prompt);
    // A change of units mid-route isn't a new step to announce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoute, currentNavigationStep, navigationMuted, navigationStepIndex]);

  React.useEffect(() => {
    return () => {
      void stopNavigationPrompt();
    };
  }, []);

  React.useEffect(() => {
    if (!activeRoute) {
      navGpsTracker.reset();
      return;
    }

    navGpsTracker.begin();
    const timer = setInterval(() => {
      if (Platform.OS === 'ios' && committedIosRoute.current !== activeRoute) return;
      const notice = navigationGpsNotice(navGpsTracker.stateAt());
      if (!notice) return;
      navOffRouteSince.current = null;
      arrivalStoppedSince.current = null;
      setNavigationSpeedMps(null);
      setNavigationNotice(notice);
    }, NAV_GPS_CHECK_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [activeRoute, navGpsTracker]);

  // Keeps iOS able to speak turn prompts with the screen locked. Keyed on
  // navigation running rather than the route, so a reroute while the phone
  // is locked doesn't stop and restart the audio session.
  const navigationRunning = activeRoute !== null;
  React.useEffect(() => {
    if (!navigationRunning) return;
    void acquireNavigationAudioSession().catch(() => {});
    return () => {
      void releaseNavigationAudioSession().catch(() => {});
    };
  }, [navigationRunning]);

  // Banner measurements can change while a route is active. Use the latest
  // camera and reroute handlers without tearing down the native location feed.
  const watchActions = React.useRef({ focusNavigationCamera, requestInAppReroute });
  React.useLayoutEffect(() => {
    watchActions.current = { focusNavigationCamera, requestInAppReroute };
  }, [focusNavigationCamera, requestInAppReroute]);

  React.useEffect(() => {
    if (!activeRoute || !navigationDestination || !currentNavigationStep) return;
    // activeRoute/navigationDestination gate whether this effect runs at
    // all; navigationStepIndexRef/navigationMutedRef (read inside the
    // callback below) keep it from restarting the subscription on every
    // step advance or mute toggle.
    let cancelled = false;
    const isCurrent = () => !cancelled && (Platform.OS !== 'ios' || committedIosRoute.current === activeRoute);
    let subscription: NavigationLocationWatch | null = null;
    // Map matching (shared/src/navigationPuck.ts): the whole route as one
    // measured path, and how far along it the last fix matched.
    // The iPhone's trimmed blue line and traffic both use the provider's
    // complete route. Stitching turn steps can skip vertices or cut across
    // a roundabout, and its progress distances don't match the traffic line.
    // Android keeps its existing matching and rendering behavior.
    const puckPath = buildNavigationPathIndex(Platform.OS === 'ios'
      ? activeRoute.coordinates
      : activeRoute.steps.flatMap((step) => step.coordinates));
    let puckAlongMeters: number | null = null;
    let previousSnappedAlong: number | null = null;
    let lineFromMeters: number | null = null;
    setRouteLineAhead(null);
    setRouteLineFromMeters(null);

    // Keeps delivering fixes with the phone locked (see navigationLocationStream).
    void watchNavigationLocation(
      (position) => {
        if (!isCurrent()) return;
        const nowMs = Date.now();
        let fixAt = nowMs;
        let canUpdateSpeed = true;
        if (Platform.OS === 'ios') {
          // A batch received after unlock may contain fixes from before GPS was lost.
          fixAt = Math.min(position.timestamp, nowMs);
          if (!Number.isFinite(fixAt) || nowMs - fixAt > NAV_GPS_STALE_AFTER_MS || fixAt < latestIosNavigationFixAt.current) return;
          latestIosNavigationFixAt.current = fixAt;
          canUpdateSpeed = position.timestamp <= nowMs && fixAt > latestIosSpeedFixAt.current;
          if (canUpdateSpeed) latestIosSpeedFixAt.current = fixAt;
          const accuracy = position.coords.accuracy;
          const { latitude, longitude } = position.coords;
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
            || accuracy == null || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > NAV_OFF_ROUTE_MAX_ACCURACY_M) {
            // A fresh but approximate fix cannot move the puck, trigger a
            // turn/arrival, or claim the rider is stationary.
            navOffRouteSince.current = null;
            arrivalStoppedSince.current = null;
            if (Platform.OS !== 'ios') currentLocationAccuracyRef.current = null;
            if (canUpdateSpeed) setNavigationSpeedMps(null);
            setNavigationNotice(navigationGpsNotice(navGpsTracker.markWeakSignal(fixAt)));
            return;
          }
        }
        const recovered = navGpsTracker.recordFix(fixAt);
        if (recovered) {
          setNavigationNotice((current) => isNavigationGpsNotice(current) ? null : current);
        }
        const raw = { lat: position.coords.latitude, lon: position.coords.longitude };
        if (tripRef.current) {
          tripRef.current = {
            ...tripRef.current,
            trip: recordNavigationTripFix(tripRef.current.trip, { ...raw, accuracyMeters: position.coords.accuracy }),
          };
        }
        publishFix({ ...raw, accuracyMeters: position.coords.accuracy ?? Number.POSITIVE_INFINITY, recordedAt: fixAt });
        const speed = Number.isFinite(position.coords.speed) && Number(position.coords.speed) >= 0
          ? Number(position.coords.speed)
          : null;
        if (canUpdateSpeed) setNavigationSpeedMps(speed);

        // Snap the fix onto the route and carry it forward by the rider's
        // speed. Off-route checks below keep using the raw fix.
        const match = matchFixToPath(puckPath, {
          lat: raw.lat,
          lon: raw.lon,
          accuracyMeters: position.coords.accuracy,
          headingDegrees: position.coords.heading,
          speedMps: speed,
        }, puckAlongMeters);
        puckAlongMeters = match.distanceAlongMeters;
        const snappedAdvance = previousSnappedAlong === null ? null : match.distanceAlongMeters - previousSnappedAlong;
        previousSnappedAlong = match.snapped ? match.distanceAlongMeters : null;
        // A parked rider can be beside the route, and a missing speed does
        // not prove travel. Keep the real puck and the last confirmed drawn
        // progress consistent: do not trim either route or traffic based on
        // an uncertain/stationary iPhone projection. Guidance and reroute
        // logic below still use their original matched and raw GPS inputs.
        const holdAtFix = Platform.OS === 'ios' && (speed === null || speed <= 1.5);
        // Trim the ridden part of the line every few metres while moving.
        if (!holdAtFix && match.snapped && (lineFromMeters === null || Math.abs(match.distanceAlongMeters - lineFromMeters) >= 5)) {
          const ahead = navigationPathAhead(puckPath, match.distanceAlongMeters);
          if (ahead.length >= 2) {
            lineFromMeters = match.distanceAlongMeters;
            setRouteLineAhead(ahead);
            setRouteLineFromMeters(match.distanceAlongMeters);
          }
        }
        const age = navigationFixAgeSeconds(position.timestamp, nowMs);
        const current = predictNavigationPuck(puckPath, match, speed, age);
        const ahead = predictNavigationPuck(puckPath, match, speed, age + NAV_PUCK_GLIDE_MS / 1000);
        const here = { lat: current.lat, lon: current.lon };
        const target = { lat: ahead.lat, lon: ahead.lon };
        // A parked rider may genuinely be on a pavement, drive or green next
        // to the route. Do not move the visible location onto the road until
        // iPhone fixes show travel; keep existing route progress/reroute logic.
        const puckHere = holdAtFix ? raw : here;
        const puckTarget = holdAtFix ? raw : target;
        const routeGlide = Platform.OS === 'ios' && !holdAtFix && match.snapped && speed !== null
          ? makeNavigationPuckGlide(
              puckPath,
              match.distanceAlongMeters + Math.min(PUCK_MAX_PREDICTION_METERS, speed * age),
              match.distanceAlongMeters + Math.min(PUCK_MAX_PREDICTION_METERS, speed * Math.min(PUCK_MAX_PREDICTION_SECONDS, age + NAV_PUCK_GLIDE_MS / 1000)),
            )
          : undefined;
        // On the route, its direction is steadier than the GPS course.
        const cameraHeading = match.snapped && ahead.bearingDegrees !== null ? ahead.bearingDegrees : position.coords.heading;
        // Placed after the camera moves, so the cone is measured against the
        // map's new rotation.
        const placePuck = () => setNavigationPuck({
          now: puckHere,
          target: puckTarget,
          glideMs: holdAtFix ? 0 : NAV_PUCK_GLIDE_MS,
          ...(routeGlide ? { routeGlide } : {}),
          coneDegrees: holdAtFix ? null : navigationPuckConeDegrees(
            navigationPuckTravelHeading(match.snapped, ahead.bearingDegrees, position.coords.heading, speed),
            mapHeadingRef.current,
          ),
        });

        const stepIndex = navigationStepIndexRef.current;
        const startingStep = activeRoute.steps[stepIndex];
        if (!startingStep) {
          placePuck();
          return;
        }

        // Confirm curated checkpoints using the raw GPS fix before checking
        // for arrival. Reaching the destination must not discard a viewpoint
        // that the rider never passed (including after a GPS interruption).
        const added = navigationStopsRef.current;
        const nextStop = added[0];
        if (Platform.OS === 'ios' && nextStop) {
          const accuracy = position.coords.accuracy;
          if (accuracy != null && Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= NAV_STOP_REACHED_RADIUS_M
            && metersBetween(raw, nextStop) + accuracy <= NAV_STOP_REACHED_RADIUS_M) {
            setNavigationStops(added.slice(1));
            const reached = `You’ve reached ${nextStop.label}.`;
            setNavigationNotice(reached);
            if (!navigationMutedRef.current) speakNavigationPrompt(reached);
          }
        }
        const hasAddedStops = Platform.OS === 'ios' && navigationStopsRef.current.length > 0;
        const checkpoint = advanceCuratedStops(hasAddedStops ? [] : curatedStopsRef.current, raw, position.coords.accuracy);
        if (checkpoint.reached) {
          updateCuratedStops(checkpoint.remaining);
          const reached = `Passed ${checkpoint.reached.label}.`;
          setNavigationNotice(reached);
          if (!navigationMutedRef.current) speakNavigationPrompt(reached);
        }

        // On iOS, immediate arrival needs a raw fix whose uncertainty fits
        // within the destination radius. The puck is drawn independently.
        const rawFinishDistance = metersBetween(raw, startingStep.end);
        const rawFinishAccuracy = position.coords.accuracy;
        const iosArrivalDistance = rawFinishAccuracy != null && Number.isFinite(rawFinishAccuracy) && rawFinishAccuracy >= 0
          ? rawFinishDistance + rawFinishAccuracy
          : Number.POSITIVE_INFINITY;
        const arrival = stepIndex === activeRoute.steps.length - 1 && curatedStopsRef.current.length === 0 && !hasAddedStops
          ? arrivedAtDestination({
            distanceMeters: Platform.OS === 'ios' ? iosArrivalDistance : metersBetween(here, startingStep.end),
            rawDistanceMeters: rawFinishDistance,
            accuracyMeters: position.coords.accuracy,
            speedMps: speed,
            nowMs,
            stoppedSinceMs: arrivalStoppedSince.current,
          })
          : null;
        arrivalStoppedSince.current = arrival?.stoppedSinceMs ?? null;
        if (arrival?.arrived) {
          finishInAppNavigation(true);
          return;
        }
        if (
          stepIndex === activeRoute.steps.length - 1 &&
          (Platform.OS !== 'ios' || hasAddedStops || curatedStopsRef.current.length > 0) &&
          metersBetween(here, startingStep.end) <= NAV_STEP_ARRIVAL_RADIUS_M
        ) {
          if (curatedStopsRef.current.length === 0 && !hasAddedStops) {
            finishInAppNavigation(true);
            return;
          }
          // The map puck may be snapped/predicted; only a reliable *raw* fix
          // near the finish authorises a recovery reroute. Retry at most once
          // per cooldown so a failed provider request cannot loop each fix.
          placePuck();
          const accuracy = position.coords.accuracy;
          const atFinish = accuracy != null && Number.isFinite(accuracy)
            && accuracy >= 0 && accuracy <= CURATED_STOP_MAX_GPS_ACCURACY_METERS
            && metersBetween(raw, startingStep.end) + accuracy <= CURATED_STOP_REACHED_METERS;
          const previous = curatedFinishReplanAt.current;
          if (atFinish && !navRerouting.current
            && (previous === null || nowMs - previous >= CURATED_FINISH_REPLAN_COOLDOWN_MS)) {
            curatedFinishReplanAt.current = nowMs;
            navOffRouteSince.current = null;
            const count = curatedStopsRef.current.length + (Platform.OS === 'ios' ? navigationStopsRef.current.length : 0);
            setNavigationNotice(`${count} planned ${count === 1 ? 'stop' : 'stops'} remaining. Recalculating…`);
            void watchActions.current.requestInAppReroute(raw, navigationDestination, () => {
              setNavigationNotice('Couldn’t restore the remaining planned stops. Continue with caution.');
            });
          }
          return;
        }

        let effectiveIndex = stepIndex;
        while (effectiveIndex < activeRoute.steps.length - 1) {
          const step = activeRoute.steps[effectiveIndex]!;
          const nextStep = activeRoute.steps[effectiveIndex + 1]!;
          const reachedStepEnd = metersBetween(here, step.end) <= NAV_STEP_ARRIVAL_RADIUS_M;
          const alreadyOnNextStep = distanceToPathMeters(here, nextStep.coordinates) <= NAV_STEP_ARRIVAL_RADIUS_M * 1.5;
          if (!reachedStepEnd && !alreadyOnNextStep) break;
          effectiveIndex += 1;
        }
        if (effectiveIndex !== stepIndex) {
          setNavigationStepIndex(effectiveIndex);
        }

        const effectiveStep = activeRoute.steps[effectiveIndex]!;
        const stepLeft = effectiveStep.distanceMeters > 0
          ? Math.min(1, remainingDistanceOnPathMeters(here, effectiveStep.coordinates) / effectiveStep.distanceMeters)
          : 0;
        latestRouteProgress.current = {
          route: activeRoute,
          here: raw,
          remainingSeconds: effectiveStep.durationSeconds * stepLeft
            + activeRoute.steps.slice(effectiveIndex + 1).reduce((sum, step) => sum + step.durationSeconds, 0),
        };
        // At the stop: say so, and route straight on from here.
        const stop = navigationStopsRef.current[0];
        if (Platform.OS !== 'ios' && stop && metersBetween(raw, stop) <= NAV_STOP_REACHED_RADIUS_M) {
          setNavigationStop(null);
          const reached = `You’ve reached ${stop.label}.`;
          setNavigationNotice(reached);
          if (!navigationMutedRef.current) speakNavigationPrompt(reached);
        }
        watchActions.current.focusNavigationCamera(
          // Apple Maps completes its camera move at its own pace. Follow
          // the current matched position instead of moving a full fix ahead
          // of the independently rendered puck. Keep Android's timed glide.
          Platform.OS === 'ios' ? puckHere : target,
          activeRoute,
          effectiveIndex,
          cameraHeading,
          // iOS reports -1 when it doesn't know the speed: pass "unknown",
          // not "stopped".
          speed,
          NAV_PUCK_GLIDE_MS,
        );
        placePuck();

        const upcomingIndex = effectiveIndex + 1;
        const upcomingStep = activeRoute.steps[upcomingIndex];
        if (upcomingStep) {
          let progress = navigationPromptProgress.current;
          if (progress?.route !== activeRoute || progress.targetIndex !== upcomingIndex) {
            progress = { route: activeRoute, targetIndex: upcomingIndex, stage: 0 };
            navigationPromptProgress.current = progress;
          }
          const maneuverDistance = remainingDistanceOnPathMeters(here, effectiveStep.coordinates);
          // Earlier at speed (shared): about a mile ahead at 70 mph.
          const promptStage = navigationPromptStageForDistance(maneuverDistance, speed);
          if (!navigationMutedRef.current && promptStage > progress.stage) {
            navigationPromptProgress.current = { ...progress, stage: promptStage };
            if (promptStage === 3) finalNavigationPrompt.current = { route: activeRoute, index: upcomingIndex };
            const prompt = navigationPromptText(upcomingStep.instruction, maneuverDistance, unitSystem, promptStage);
            if (prompt) speakNavigationPrompt(prompt);
          }
        }

        // Compare the raw fix to both relevant steps, never the displayed puck.
        const nextRouteStep = activeRoute.steps[effectiveIndex + 1];
        const currentDistance = distanceToPathMeters(raw, effectiveStep.coordinates);
        const nextDistance = nextRouteStep ? distanceToPathMeters(raw, nextRouteStep.coordinates) : null;
        const accuracy = position.coords.accuracy;
        const routeStatus = navigationRouteStatus(currentDistance, nextDistance, accuracy);
        // A fixed 60 m corridor can mistake a parallel side street for the
        // route. On iOS narrow it only while moving on a reliable fix, and
        // allow for the reported error before classifying a departure.
        const clearIosDeparture = Platform.OS === 'ios' && speed !== null && speed >= 4
          && accuracy != null && Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 15
          && currentDistance > 25 + accuracy && (nextDistance === null || nextDistance > 25 + accuracy);
        if (routeStatus === 'unknown') {
          if (Platform.OS === 'ios') navOffRouteSince.current = null;
          return;
        }
        // Apple may provide a curved route even where turn steps cut across
        // the roundabout. Only trust the full route here on consecutive,
        // tightly matching fixes with plausible forward progress and heading.
        const heading = position.coords.heading;
        const followsRoundaboutCurve = Platform.OS === 'ios' && match.snapped
          && speed !== null && speed >= 4 && accuracy != null && accuracy <= 8
          && heading != null && Number.isFinite(heading) && heading >= 0
          && match.offsetMeters <= accuracy && snappedAdvance !== null
          && snappedAdvance >= 0 && snappedAdvance <= speed * 4 + 40
          && [effectiveStep, nextRouteStep].some((step) => step
            && (step.maneuver?.startsWith('roundabout') || /\broundabout\b/i.test(step.instruction)));
        if (followsRoundaboutCurve || (routeStatus === 'on' && !clearIosDeparture)) {
          navOffRouteSince.current = null;
          return;
        }

        if (navOffRouteSince.current === null) {
          navOffRouteSince.current = nowMs;
          return;
        }
        const normalGrace = navigationOffRouteGraceMs(speed);
        const grace = clearIosDeparture ? Math.min(normalGrace, 6_000) : normalGrace;
        if (nowMs - navOffRouteSince.current < grace || navRerouting.current) return;

        navOffRouteSince.current = null;
        setNavigationNotice('Rerouting…');
        if (!navigationMutedRef.current) speakNavigationPrompt('Rerouting.');
        void watchActions.current.requestInAppReroute(raw, navigationDestination, (message) => {
          if (message) setNavigationNotice(message);
          else setNavigationNotice('Couldn’t reroute. Continue with caution.');
        });
      }
    ).then((value) => {
      if (!isCurrent()) {
        value.remove();
        return;
      }
      subscription = value;
      if (Platform.OS === 'ios') setForegroundOnlyRoute(value.background ? null : activeRoute);
    }).catch(async () => {
      if (!isCurrent()) return;
      const permission = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (!isCurrent()) return;
      const health = navGpsTracker.markUnavailable(permission?.granted === false);
      navOffRouteSince.current = null;
      if (Platform.OS !== 'ios') currentLocationAccuracyRef.current = null;
      setNavigationSpeedMps(null);
      setNavigationNotice(navigationGpsNotice(health));
    });

    return () => {
      cancelled = true;
      subscription?.remove();
    };
    // currentNavigationStep only gates whether this effect starts at all
    // (evaluated once per route); navigationMuted/navigationStepIndex are
    // deliberately excluded -- their current values are read from
    // navigationMutedRef/navigationStepIndexRef inside the callback above,
    // so muting or advancing a step doesn't tear down and re-subscribe the
    // GPS watcher.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoute, currentLocationAccuracyRef, finishInAppNavigation, navigationDestination, publishFix, setNavigationStop, setNavigationStops, unitSystem, updateCuratedStops]);

  const dismissNavigationArrival = React.useCallback(() => setNavigationArrival(null), []);

  const stopFollowingRoute = React.useCallback(() => {
    navigationFollowingRef.current = false;
    iosRecentreUntil.current = 0;
    cameraFitGeneration.current += 1;
    setNavigationFollowing(false);
  }, []);

  const resumeFollowingRoute = React.useCallback(() => {
    navigationFollowingRef.current = true;
    setNavigationFollowing(true);
  }, []);

  const navigationTrafficLines = React.useMemo(
    () => (activeRoute ? routeTrafficLines(activeRoute.coordinates, activeRoute.traffic, routeLineFromMeters) : []),
    [activeRoute, routeLineFromMeters],
  );

  return {
    activeRoute,
    navigationDestination,
    navigationStepIndex,
    navigationLoading,
    // A foreground-only watcher does not change GPS freshness. Keep critical
    // and transient route notices in charge, then show the limitation again.
    navigationNotice: navigationNotice ?? (activeRoute && foregroundOnlyRoute === activeRoute
      ? FOREGROUND_ONLY_NAVIGATION_NOTICE : null),
    navigationMuted,
    setNavigationMuted,
    navigationFollowing,
    navigationSpeedMps,
    navigationPuck,
    /** The line to draw: what's still to ride, or the whole route. */
    navigationRouteLine: activeRoute ? (routeLineAhead ?? activeRoute.coordinates) : null,
    /** Slow and jammed stretches still ahead, drawn over the line (Google Maps' traffic colours). */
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
    curatedStopPins: curatedRemainingStops.flatMap((stop) => {
      const ordinal = curatedOrder.indexOf(stop);
      return ordinal < 0 ? [] : [{ ...stop, badge: ordinal === 0 ? 'S' : ordinal }];
    }),
    stopFollowingRoute,
    resumeFollowingRoute,
    routePreview: routePreview ? { target: routePreview.target, style: routePreview.style, mode: routePreview.mode, routes: routePreview.routes, choices: routePreview.choices, index: routePreview.index, stop: routePreview.stop, stops: routePreview.stops } : null,
    routePreviewStopIssue,
    dismissRoutePreviewStopIssue,
    chooseRoutePreview,
    startRoutePreview,
    closeRoutePreview,
    replanRoutePreview,
    setRoutePreviewStyle,
    removeRoutePreviewStop,
    navigationStop,
    navigationStops,
    editingRouteStops,
    moveRouteStop,
    removeRouteStop,
    findStopsOnTheWay,
    addNavigationStop,
    skipNavigationStop,
  };
}
