// Pure, presentational map markers used by MapScreen. Split out because
// they have no dependency on MapScreen's own state/hooks -- each takes its
// data as props and owns nothing beyond its own animation refs.
import * as React from 'react';
import { View, StyleSheet, Text, Platform } from 'react-native';
import { Marker } from 'react-native-maps';
import Svg, { Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';
import {
  PUCK_AVATAR_SIZE,
  PUCK_BOX_SIZE,
  PUCK_CONE_ARROW_PATH,
  PUCK_CONE_BEAM_PATH,
  PUCK_CONE_COLOR,
  type HazardReport,
} from '@rider-comms/shared';
import { RIDE_LOCATION_REFRESH_MS } from '../ride/RideContext';
import { RiderAvatar } from '../components/RiderAvatar';
import type { RiderAvatarStatus } from '../components/RiderAvatar';
import { HazardMarkerIcon } from '../components/HazardIcon';
import { HAZARD_TYPE_META } from './HazardReportSheet';
import type { NavigationPuckGlide } from '../navigationPuckGlide';

export function bearingDegrees(from: { lat: number; lon: number }, to: { lat: number; lon: number }): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const toDeg = (value: number) => (value * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const deltaLon = toRad(to.lon - from.lon);
  const y = Math.sin(deltaLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Use a few stable sizes at settled camera zoom levels. Keep the rider
 * legible even on a country overview, not the same size as a street pin.
 */
export function riderPuckScale(latitudeDelta: number): number {
  if (!Number.isFinite(latitudeDelta) || latitudeDelta <= 0) return 1;
  if (latitudeDelta >= 0.18) return 0.68;
  return latitudeDelta >= 0.045 ? 0.84 : 1;
}

export function HazardMarker({
  hazard,
  selected,
  onPress,
}: {
  hazard: HazardReport;
  selected: boolean;
  onPress?: () => void;
}): React.JSX.Element {
  const meta = HAZARD_TYPE_META[hazard.type];
  const size = selected ? 44 : 36;
  return (
    <Marker
      coordinate={{ latitude: hazard.lat, longitude: hazard.lon }}
      accessibilityLabel={onPress ? meta.label : undefined}
      tappable={Boolean(onPress)}
      onPress={onPress}
      anchor={{ x: 0.5, y: 62 / 64 }}
      // The iPhone map anchors the view center by default. Put the artwork
      // tip, not the middle of the badge, on the reported coordinate.
      centerOffset={{ x: 0, y: size * (0.5 - 62 / 64) }}
      tracksViewChanges={selected}
      zIndex={selected ? 12 : 6}
    >
      <View style={[styles.hazardMarker, { width: size, height: size }, selected && styles.hazardMarkerSelected]}>
        <HazardMarkerIcon type={hazard.type} size={size} selected={selected} />
      </View>
    </Marker>
  );
}

/**
 * Our own marker on the browse map. Update Apple Maps through its native
 * coordinate prop rather than trying to glide a fresh phone fix over the
 * slower peer refresh interval. Keep Android's existing animation.
 */
export function selfMarkerLocationLabel(approximate: boolean, shareRideLocation: boolean): string {
  return approximate ? 'Your approximate location' : shareRideLocation ? 'Your live group-ride location' : 'Your location';
}

export function SmoothSelfMarker({
  location,
  avatarId,
  displayName,
  shareRideLocation,
  status,
  approximate = false,
  scale = 1,
  selected = false,
  onPress,
}: {
  location: { lat: number; lon: number };
  avatarId: string;
  displayName: string;
  shareRideLocation: boolean;
  status: RiderAvatarStatus;
  approximate?: boolean;
  scale?: number;
  selected?: boolean;
  onPress?: () => void;
}): React.JSX.Element {
  const directCoordinate = Platform.OS === 'ios';
  const [redrawing, setRedrawing] = React.useState(directCoordinate);
  React.useEffect(() => {
    if (!directCoordinate) return;
    setRedrawing(true);
    const timer = setTimeout(() => setRedrawing(false), 250);
    return () => clearTimeout(timer);
  }, [approximate, avatarId, directCoordinate, scale, selected, status]);
  const markerRef = React.useRef<React.ElementRef<typeof Marker> | null>(null);
  const hasMounted = React.useRef(false);
  const [initialCoordinate] = React.useState(() => ({ latitude: location.lat, longitude: location.lon }));

  React.useEffect(() => {
    if (directCoordinate) return;
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }
    markerRef.current?.animateMarkerToCoordinate(
      { latitude: location.lat, longitude: location.lon },
      RIDE_LOCATION_REFRESH_MS,
    );
  }, [directCoordinate, location.lat, location.lon]);

  const locationLabel = selfMarkerLocationLabel(approximate, shareRideLocation);
  return (
    <Marker
      ref={markerRef}
      coordinate={directCoordinate ? { latitude: location.lat, longitude: location.lon } : initialCoordinate}
      // iOS opens the in-app rider card, not a generic MapKit callout.
      title={directCoordinate ? undefined : displayName || 'Your location'}
      description={directCoordinate ? undefined : locationLabel}
      accessibilityLabel={directCoordinate ? locationLabel : undefined}
      accessibilityRole={directCoordinate && onPress ? 'button' : undefined}
      accessibilityHint={directCoordinate && onPress ? 'Opens your rider card' : undefined}
      {...(directCoordinate ? { accessible: onPress ? true : undefined, tappable: Boolean(onPress), onPress } : {})}
      anchor={{ x: 0.5, y: directCoordinate ? 0.5 : 1 }}
      tracksViewChanges={redrawing}
    >
      {directCoordinate ? (
        <View style={[
          styles.browsePuck, selected && styles.browsePuckSelected,
          { width: Math.round(45 * scale), height: Math.round(45 * scale), opacity: approximate ? 0.78 : 1 },
        ]}>
          <RiderAvatar avatarId={avatarId} size={Math.round(34 * scale)} selected status={status} />
        </View>
      ) : <RiderAvatar avatarId={avatarId} size={Math.round(44 * scale)} mapMarker selected status={status} />}
    </Marker>
  );
}

/**
 * The rider's own puck during turn-by-turn navigation. Each fix places it
 * (map-matched and predicted, see useInAppNavigation) and it glides to
 * where the rider will be when the next fix is due, so it keeps moving
 * between fixes instead of jumping. The avatar stays upright; a cone
 * around it points the way the rider is travelling (coneDegrees, clockwise
 * from screen-up; null hides it).
 */
export function NavigationPuckMarker({
  now,
  target,
  glideMs,
  routeGlide,
  coneDegrees,
  avatarId,
  displayName,
  description,
  reduceMotion = false,
  scale = 1,
}: {
  now: { lat: number; lon: number };
  target: { lat: number; lon: number };
  glideMs: number;
  routeGlide?: NavigationPuckGlide;
  coneDegrees: number | null;
  avatarId: string;
  displayName: string;
  description: string;
  reduceMotion?: boolean;
  scale?: number;
}): React.JSX.Element {
  const markerRef = React.useRef<React.ElementRef<typeof Marker> | null>(null);
  const [initialCoordinate] = React.useState(() => ({ latitude: now.lat, longitude: now.lon }));
  const isAppleMap = Platform.OS === 'ios';
  const { lat: fromLat, lon: fromLon } = now;
  const { lat: toLat, lon: toLon } = target;
  const sample = `${fromLat}/${fromLon}/${toLat}/${toLon}/${glideMs}`;
  const [glideFrame, setGlideFrame] = React.useState<{ sample: string; routeGlide?: NavigationPuckGlide; latitude: number; longitude: number } | null>(null);
  // Markers are drawn once as a bitmap; redraw briefly when the cone turns
  // or the map settles at a different scale.
  const [redrawing, setRedrawing] = React.useState(true);
  React.useEffect(() => {
    setRedrawing(true);
    const timer = setTimeout(() => setRedrawing(false), 300);
    return () => clearTimeout(timer);
  }, [coneDegrees, scale]);

  React.useEffect(() => {
    if (isAppleMap) return;
    markerRef.current?.animateMarkerToCoordinate(
      { latitude: target.lat, longitude: target.lon },
      glideMs,
    );
  }, [glideMs, isAppleMap, target.lat, target.lon]);

  React.useEffect(() => {
    if (!isAppleMap || reduceMotion || glideMs <= 0 || (!routeGlide && fromLat === toLat && fromLon === toLon)) return;
    // The iOS native marker animation refuses additional commands until its
    // current animation finishes. Use a bounded coordinate glide that always
    // gives the newest matched fix priority, without redrawing the avatar.
    const start = performance.now();
    const deltaLongitude = ((toLon - fromLon + 540) % 360) - 180;
    const timer = setInterval(() => {
      const progress = Math.min(1, Math.max(0, (performance.now() - start) / glideMs));
      const point = routeGlide?.(progress);
      setGlideFrame({
        sample,
        routeGlide,
        latitude: point?.lat ?? fromLat + (toLat - fromLat) * progress,
        longitude: point?.lon ?? ((fromLon + deltaLongitude * progress + 540) % 360) - 180,
      });
      if (progress === 1) clearInterval(timer);
    }, 50);
    return () => clearInterval(timer);
  }, [fromLat, fromLon, glideMs, isAppleMap, reduceMotion, routeGlide, sample, toLat, toLon]);

  const coordinate = isAppleMap
    ? (!reduceMotion && glideFrame?.sample === sample && glideFrame.routeGlide === routeGlide
      ? { latitude: glideFrame.latitude, longitude: glideFrame.longitude }
      : { latitude: now.lat, longitude: now.lon })
    : initialCoordinate;

  const box = Math.round(PUCK_BOX_SIZE * scale);
  const avatarSize = Math.round(36 * scale);
  return (
    <Marker
      ref={markerRef}
      coordinate={coordinate}
      title={isAppleMap ? undefined : displayName || 'Your location'}
      description={isAppleMap ? undefined : description}
      accessibilityLabel={isAppleMap ? description : undefined}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={redrawing}
    >
      <View style={[styles.navigationPuck, { width: box, height: box }]}>
        {coneDegrees !== null && (
          <Svg
            testID="navigation-puck-cone"
            width={box}
            height={box}
            viewBox={`0 0 ${PUCK_BOX_SIZE} ${PUCK_BOX_SIZE}`}
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <LinearGradient id="navigationPuckBeam" x1="0" y1="1" x2="0" y2="0">
                <Stop offset="0.3" stopColor={PUCK_CONE_COLOR} stopOpacity={0.5} />
                <Stop offset="1" stopColor={PUCK_CONE_COLOR} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <G rotation={coneDegrees} origin={`${PUCK_BOX_SIZE / 2}, ${PUCK_BOX_SIZE / 2}`}>
              <Path d={PUCK_CONE_BEAM_PATH} fill="url(#navigationPuckBeam)" />
              <Path d={PUCK_CONE_ARROW_PATH} fill={PUCK_CONE_COLOR} stroke="#ffffff" strokeWidth={2} strokeLinejoin="round" />
            </G>
          </Svg>
        )}
        {isAppleMap ? (
          <View testID="navigation-puck-location-ring" style={[styles.navigationLocationRing, { width: avatarSize + 6, height: avatarSize + 6 }]}>
            <RiderAvatar avatarId={avatarId} size={avatarSize} mapMarker={false} selected status="none" />
          </View>
        ) : (
          <RiderAvatar avatarId={avatarId} size={Math.round(PUCK_AVATAR_SIZE * scale)} mapMarker={false} selected status="none" />
        )}
      </View>
    </Marker>
  );
}

// The pin's tail tip sits on the rider's location; the name hangs below it.
const MEMBER_AVATAR_HEIGHT = 40 * (72 / 64);
const MEMBER_LABEL_HEIGHT = 18;
const MEMBER_MARKER_ANCHOR = { x: 0.5, y: MEMBER_AVATAR_HEIGHT / (MEMBER_AVATAR_HEIGHT + 2 + MEMBER_LABEL_HEIGHT) };

export function SmoothRideMemberMarker({
  location,
  avatarId,
  displayName,
  status,
  lastSeen = null,
  batteryLow = false,
}: {
  location: { lat: number; lon: number };
  avatarId: string;
  displayName: string;
  status: RiderAvatarStatus;
  /** "2 min ago" once their updates stop (shared rideMemberLastSeenAgo). */
  lastSeen?: string | null;
  /** Their phone says its battery is nearly flat (PWA: the same label). */
  batteryLow?: boolean;
}): React.JSX.Element {
  const markerRef = React.useRef<React.ElementRef<typeof Marker> | null>(null);
  const hasMounted = React.useRef(false);
  const [initialCoordinate] = React.useState(() => ({ latitude: location.lat, longitude: location.lon }));

  React.useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }
    markerRef.current?.animateMarkerToCoordinate(
      { latitude: location.lat, longitude: location.lon },
      RIDE_LOCATION_REFRESH_MS,
    );
  }, [location.lat, location.lon]);

  return (
    <Marker
      ref={markerRef}
      coordinate={initialCoordinate}
      title={displayName}
      description={`${lastSeen ? `Last seen ${lastSeen}` : 'Private ride member · live location'}${batteryLow ? ' · low battery' : ''}`}
      anchor={MEMBER_MARKER_ANCHOR}
      tracksViewChanges={false}
    >
      <View style={styles.memberMarker}>
        <RiderAvatar avatarId={avatarId} size={40} mapMarker status={status} groupRing />
        <View style={styles.memberLabel}>
          <Text style={styles.memberLabelText} numberOfLines={1}>
            {riderMapLabel(displayName)}{lastSeen ? <Text style={styles.memberLabelLastSeen}>{` · ${lastSeen}`}</Text> : null}
            {batteryLow ? <Text style={styles.memberLabelBattery}>{' · low battery'}</Text> : null}
          </Text>
        </View>
      </View>
    </Marker>
  );
}

/** The name under a ride member's map marker (PWA: riderMapLabel). */
export function riderMapLabel(displayName: string): string {
  const first = String(displayName || '').trim().split(/\s+/)[0] || 'Rider';
  return first.length > 12 ? `${first.slice(0, 11)}…` : first;
}

const styles = StyleSheet.create({
  browsePuck: { alignItems: 'center', justifyContent: 'center', borderRadius: 999, borderWidth: 1.5, borderColor: 'rgba(96,210,235,0.75)', backgroundColor: 'rgba(31,107,126,0.28)' },
  browsePuckSelected: { borderColor: '#F2FBFF', borderWidth: 2 },
  navigationPuck: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  navigationLocationRing: {
    alignItems: 'center', justifyContent: 'center', borderRadius: 999,
    borderWidth: 2, borderColor: '#F2FBFF', backgroundColor: '#101D26',
    shadowColor: '#062233', shadowOpacity: 0.7, shadowRadius: 2, shadowOffset: { width: 0, height: 1 },
  },
  memberMarker: { alignItems: 'center' },
  memberLabel: {
    marginTop: 2,
    height: MEMBER_LABEL_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(10,15,20,0.82)',
  },
  memberLabelText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  memberLabelLastSeen: { color: '#C9D3D7', fontWeight: '700' },
  memberLabelBattery: { color: '#F5A524', fontWeight: '800' },
  hazardMarker: { alignItems: 'center', justifyContent: 'center' },
  hazardMarkerSelected: {
    shadowColor: '#35D6FF',
    shadowOpacity: 0.9,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 0 },
    elevation: 7,
  },
});
