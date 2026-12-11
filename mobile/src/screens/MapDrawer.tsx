import { typographyForPalette, useNavigationPalette } from '../navigationTone';
import type { ThemeColors } from '../theme';
import * as React from 'react';
import { AccessibilityInfo, Alert, Animated, Easing, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LayoutChangeEvent, StyleProp, ViewStyle } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { resolveSavedApplePlace } from '../api/nativeMapKitPlaces';
import type { PlaceResult } from '../api/places';
import { useAuth } from '../auth/AuthContext';
import { parseRecentPlaces, parseRecentSearchQueries, recentPlacesStorageKey, recentSearchQueriesStorageKey } from '../search/recentPlaces';
import { SAVED_PLACE_LABELS, SAVED_PLACE_SLOTS } from '../search/savedPlaces';
import type { SavedPlaceSlot } from '../search/savedPlaces';
import { useSavedPlaces } from '../search/useSavedPlaces';
import { colors, darkColors, MIN_TOUCH_TARGET, spacing, pressedFeedback } from '../theme';
import { NearbyDiscovery, PlaceSearchBar } from './PlaceSearchBar';
import { useMapSheetSurface } from './mapSheetSurface';
import { PlaceBadge } from '../components/PlaceBadge';
import type { PlaceSearchHandle } from './PlaceSearchBar';

/** How far a slide has to travel before the drawer opens or closes. */
const SLIDE_THRESHOLD = 30;
/** An open drawer stays open unless pulled down further than this. */
const CLOSE_THRESHOLD = 60;
/** Pulled up, the drawer stops this far below the safe area, clear of the
 * rider's avatar and the status chip (PWA: the same gap under the avatar). */
const OPEN_TOP_CLEARANCE = 96;
/** Short screens still get a usable open drawer. */
const MIN_OPEN_HEIGHT = 240;
const SETTLE_MS = 220;

export interface MapDrawerProps {
  near: { lat: number; lon: number } | null;
  onRequestLocation: () => Promise<void>;
  onSelectPlace: (place: PlaceResult) => void;
  /** A saved Home or Work: start the route there, like other map apps. */
  onRouteToPlace: (place: PlaceResult) => void;
  onGroupRide: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The drawer's resting height, so the map's controls can sit above it. */
  onPeekHeight: (height: number) => void;
  bottomInset: number;
  destinationSearchRequest?: number;
  /** Gives the focused map's Android back handler first refusal on inline search. */
  searchHandleRef?: React.RefObject<PlaceSearchHandle | null>;
  style?: StyleProp<ViewStyle>;
}

/**
 * The Where to drawer at the bottom of the map (PWA: #mapDrawer). At rest:
 * search, Group Ride, Home, Work and nearby petrol. Slide it up or tap
 * its handle for Discover nearby and recents.
 */
export function MapDrawer({
  near, onRequestLocation, onSelectPlace, onRouteToPlace, onGroupRide, open, onOpenChange, onPeekHeight, bottomInset, style, destinationSearchRequest = 0, searchHandleRef,
}: MapDrawerProps): React.JSX.Element {
  const { night } = useNavigationPalette();
  const drawerStyles = night ? nightStyles : styles;
  const mapSheetSurface = useMapSheetSurface();
  const { riderId } = useAuth();
  const [recentQueries, setRecentQueries] = React.useState<string[]>([]);
  const [recentPlaces, setRecentPlaces] = React.useState<PlaceResult[]>([]);
  const { savedPlaces, savedApplePlaces, savedPostcodes, setSavedPlace: saveSavedPlace } = useSavedPlaces(riderId);
  const ownSearchRef = React.useRef<PlaceSearchHandle>(null);
  const searchRef = searchHandleRef ?? ownSearchRef;
  const [searchShowing, setSearchShowing] = React.useState(false);
  const handledSearchRequest = React.useRef(destinationSearchRequest);
  React.useEffect(() => {
    if (destinationSearchRequest === handledSearchRequest.current) return;
    handledSearchRequest.current = destinationSearchRequest;
    searchRef.current?.open();
  }, [destinationSearchRequest, searchRef]);

  // Home and Work: start the route, or choose the place the first time
  // (they can also be set in Settings, Map & navigation).
  const lookupRef = React.useRef(0);
  React.useEffect(() => () => { lookupRef.current += 1; }, [riderId, savedApplePlaces]);
  const openSavedPlace = async (slot: SavedPlaceSlot) => {
    const lookup = ++lookupRef.current;
    const postcode = savedPostcodes[slot];
    if (postcode) {
      searchRef.current?.open({ initialQuery: postcode });
      return;
    }
    const appleId = savedApplePlaces[slot];
    if (appleId) {
      try {
        const place = await resolveSavedApplePlace(appleId);
        if (lookup !== lookupRef.current) return;
        onRouteToPlace(place);
      } catch {
        if (lookup !== lookupRef.current) return;
        Alert.alert('Saved place unavailable', 'Check your connection and try again. You can press and hold the shortcut to change it.');
      }
      return;
    }
    const place = savedPlaces[slot];
    if (place) onRouteToPlace(place);
    else searchRef.current?.open({ saveAs: slot });
  };
  const editSavedPlace = (slot: SavedPlaceSlot) => {
    const label = SAVED_PLACE_LABELS[slot];
    const place = savedPlaces[slot];
    const postcode = savedPostcodes[slot];
    if (!place && !savedApplePlaces[slot] && !postcode) {
      searchRef.current?.open({ saveAs: slot });
      return;
    }
    Alert.alert(label, postcode ?? (place ? `${place.name}${place.address ? `, ${place.address}` : ''}` : 'Manage this saved Apple Maps place.'), [
      { text: `Change ${label}`, onPress: () => searchRef.current?.open({ saveAs: slot, current: place, initialQuery: postcode }) },
      { text: `Remove ${label}`, style: 'destructive', onPress: () => saveSavedPlace(slot, null) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const openRef = React.useRef(open);
  openRef.current = open;
  // Pulled up, the drawer rises to just below the avatar: recent places, then
  // room for more below them. The open area's height comes from the screen,
  // so it is known before a slide starts; its visible height follows the
  // finger, then settles.
  const { height: windowHeight, width } = useWindowDimensions();
  const compact = width <= 440;
  const badgeSize = compact ? 26 : 30;
  const insets = useSafeAreaInsets();
  const [peekHeight, setPeekHeight] = React.useState(0);
  const openHeight = Math.max(MIN_OPEN_HEIGHT, Math.round(windowHeight - insets.top - OPEN_TOP_CLEARANCE - peekHeight));
  const hasRecents = recentPlaces.length > 0 || recentQueries.length > 0;
  const openHeightRef = React.useRef(openHeight);
  openHeightRef.current = openHeight;
  const visibleHeight = React.useRef(new Animated.Value(0)).current;
  // Open, the recent list runs on into the drawer's bottom padding, so rows
  // scroll right to the bottom edge instead of stopping above a blank band.
  // It grows in with the opening, so a closed drawer shows none of the list.
  const bottomPad = bottomInset + spacing.md;
  const flushExtra = React.useMemo(
    () => visibleHeight.interpolate({ inputRange: [0, bottomPad], outputRange: [0, bottomPad], extrapolate: 'clamp' }),
    [visibleHeight, bottomPad],
  );
  const recentClipSize = React.useMemo(
    () => ({ height: Animated.add(visibleHeight, flushExtra), marginBottom: Animated.multiply(flushExtra, -1) }),
    [visibleHeight, flushExtra],
  );
  const currentHeight = React.useRef(0);
  const reduceMotion = React.useRef(false);

  React.useEffect(() => {
    const listener = visibleHeight.addListener(({ value }) => { currentHeight.current = value; });
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => { reduceMotion.current = enabled; }).catch(() => {});
    return () => {
      visibleHeight.stopAnimation();
      visibleHeight.removeListener(listener);
    };
  }, [visibleHeight]);

  const settleTo = React.useCallback((target: number) => {
    if (reduceMotion.current) {
      visibleHeight.setValue(target);
      return;
    }
    Animated.timing(visibleHeight, { toValue: target, duration: SETTLE_MS, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false }).start();
  }, [visibleHeight]);

  // Opened or closed from outside a slide (the handle, a shortcut, a place).
  React.useEffect(() => {
    settleTo(open ? openHeight : 0);
  }, [open, openHeight, settleTo]);

  React.useEffect(() => {
    if (!riderId) return;
    let cancelled = false;
    setRecentQueries([]);
    setRecentPlaces([]);
    if (Platform.OS === 'ios') {
      AsyncStorage.getItem(recentSearchQueriesStorageKey(riderId))
        .then((raw) => { if (!cancelled) setRecentQueries(parseRecentSearchQueries(raw)); })
        .catch(() => {});
    }
    AsyncStorage.getItem(recentPlacesStorageKey(riderId))
      .then((raw) => { if (!cancelled) setRecentPlaces(parseRecentPlaces(raw)); })
      .catch(() => { if (!cancelled) setRecentPlaces([]); });
    return () => { cancelled = true; };
  }, [open, riderId]);

  // Only a real vertical slide claims the gesture, so taps still reach the
  // search field and the shortcut buttons.
  const dragStart = React.useRef(0);
  const panResponder = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dy) > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderGrant: () => {
      visibleHeight.stopAnimation();
      dragStart.current = currentHeight.current;
    },
    onPanResponderMove: (_event, gesture) => {
      visibleHeight.setValue(Math.max(0, Math.min(openHeightRef.current, dragStart.current - gesture.dy)));
    },
    onPanResponderRelease: (_event, gesture) => {
      const nextOpen = openRef.current ? gesture.dy < CLOSE_THRESHOLD : gesture.dy < -SLIDE_THRESHOLD;
      settleTo(nextOpen ? openHeightRef.current : 0);
      if (nextOpen !== openRef.current) {
        // A light tick when a slide snaps the drawer to its other rest.
        void Haptics.selectionAsync().catch(() => {});
        onOpenChange(nextOpen);
      }
    },
    onPanResponderTerminate: () => settleTo(openRef.current ? openHeightRef.current : 0),
  }), [onOpenChange, settleTo, visibleHeight]);

  const measurePeek = React.useCallback((event: LayoutChangeEvent) => {
    // Only the resting drawer sets the controls' height, never one mid-slide.
    if (!searchShowing && !openRef.current && currentHeight.current < 1) {
      setPeekHeight(event.nativeEvent.layout.height);
      onPeekHeight(event.nativeEvent.layout.height);
    }
  }, [onPeekHeight, searchShowing]);

  const emptyRecents = (
    <View style={drawerStyles.empty} testID="map-drawer-empty">
      <Text style={drawerStyles.emptyTitle}>No recent places yet</Text>
      <Text style={drawerStyles.emptyText}>Use Where to? to look up a destination.</Text>
    </View>
  );

  return (
    <View
      style={[drawerStyles.drawer, mapSheetSurface.shape, { paddingBottom: bottomPad }, style, searchShowing && drawerStyles.drawerSearchMode]}
      pointerEvents="auto"
      accessibilityViewIsModal={searchShowing}
      onLayout={measurePeek}
      testID="map-drawer"
      accessibilityLabel="Where to"
      {...(!searchShowing ? panResponder.panHandlers : undefined)}
    >
      {searchShowing ? (
        <View style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="map-drawer-search-shield" />
      ) : null}
      {!searchShowing && <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? 'Hide recent places' : 'Show recent places'}
        accessibilityHint="Also opens Discover nearby"
        accessibilityState={{ expanded: open }}
        onPress={() => onOpenChange(!open)}
        hitSlop={8}
        style={({ pressed }) => [drawerStyles.handleButton, pressed && pressedFeedback]}
        testID="map-drawer-handle"
      >
        <View style={drawerStyles.handle} />
      </Pressable>}

      <PlaceSearchBar ref={searchRef} near={near} onRequestLocation={onRequestLocation} onSelect={onSelectPlace} onSave={saveSavedPlace}
        discoveryInDrawer onMapSearchVisibilityChange={setSearchShowing} />

      {!searchShowing && <>
      <View style={drawerStyles.shortcuts}>
        <Pressable accessibilityRole="button" accessibilityLabel="Group Ride"
          onPress={onGroupRide} testID="drawer-group-ride"
          style={({ pressed }) => [drawerStyles.shortcut, compact && drawerStyles.shortcutCompact, pressed && drawerStyles.pressed]}>
          <View style={[drawerStyles.rideBadge, { width: badgeSize, height: badgeSize }]}>
            <Ionicons name="people" size={18} color="#fff" />
          </View>
          <View style={drawerStyles.shortcutCopy}>
            <Text style={[drawerStyles.shortcutText, compact && drawerStyles.shortcutTextCompact]} numberOfLines={1}>Group Ride</Text>
            {Platform.OS !== 'ios' ? <Text style={[drawerStyles.shortcutDetail, compact && drawerStyles.shortcutTextCompact]} numberOfLines={1}>Join or host</Text> : null}
          </View>
        </Pressable>
        {SAVED_PLACE_SLOTS.map((slot) => {
          const label = SAVED_PLACE_LABELS[slot];
          const place = savedPlaces[slot];
          const postcode = savedPostcodes[slot];
          const isSaved = Boolean(place || savedApplePlaces[slot] || postcode);
          const detail = postcode ?? (place?.address || (isSaved ? 'Saved' : `Set ${label.toLowerCase()}`));
          return (
            <Pressable
              key={slot}
              accessibilityRole="button"
              accessibilityLabel={postcode ? `${label}, ${postcode}` : place ? `${label}, ${place.name}` : isSaved ? label : `Set ${label}`}
              accessibilityHint={postcode ? 'Searches your saved postcode. Press and hold to change it.' : isSaved ? `Starts the route to ${label.toLowerCase()}. Press and hold to change it.` : `Choose your ${label.toLowerCase()} address`}
              accessibilityActions={isSaved ? [{ name: 'longpress', label: `Change or remove ${label}` }] : undefined}
              onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'longpress') editSavedPlace(slot); }}
              onPress={() => void openSavedPlace(slot)}
              onLongPress={() => editSavedPlace(slot)}
              style={({ pressed }) => [drawerStyles.shortcut, compact && drawerStyles.shortcutCompact, pressed && drawerStyles.pressed]}
              testID={`drawer-${slot}`}
            >
              <PlaceBadge kind={slot} size={badgeSize} />
              <View style={drawerStyles.shortcutCopy}>
                <Text style={[drawerStyles.shortcutText, compact && drawerStyles.shortcutTextCompact]} numberOfLines={1}>{label}</Text>
                {Platform.OS !== 'ios' && detail ? <Text style={[drawerStyles.shortcutDetail, compact && drawerStyles.shortcutTextCompact]} numberOfLines={1}>{detail}</Text> : null}
              </View>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Petrol stations nearby"
          onPress={() => searchRef.current?.open({ category: 'Petrol' })}
          style={({ pressed }) => [drawerStyles.shortcut, compact && drawerStyles.shortcutCompact, pressed && drawerStyles.pressed]}
          testID="drawer-petrol"
        >
          <PlaceBadge kind="fuel" size={badgeSize} />
          <View style={drawerStyles.shortcutCopy}>
            <Text style={[drawerStyles.shortcutText, compact && drawerStyles.shortcutTextCompact]} numberOfLines={1}>Petrol</Text>
            {Platform.OS !== 'ios' ? <Text style={[drawerStyles.shortcutDetail, compact && drawerStyles.shortcutTextCompact]} numberOfLines={1}>Nearby</Text> : null}
          </View>
        </Pressable>
      </View>

      <Animated.View
        style={[drawerStyles.recentClip, recentClipSize]}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        pointerEvents={open ? 'auto' : 'none'}
      >
        <View style={[drawerStyles.recent, { height: openHeight + bottomPad }]} testID="map-drawer-recent">
          <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" style={drawerStyles.recentScroll} contentContainerStyle={{ paddingBottom: bottomPad }} keyboardShouldPersistTaps="handled">
            {open ? (
              <NearbyDiscovery onChoose={(category) => searchRef.current?.open({ category })} />
            ) : null}
            {hasRecents ? <>
              <Text style={drawerStyles.recentTitle} accessibilityRole="header">Recent</Text>
              {recentQueries.map((query) => (
                <Pressable
                  key={query}
                  accessibilityRole="button"
                  accessibilityLabel={`Search again: ${query}`}
                  onPress={() => { onOpenChange(false); searchRef.current?.open({ initialQuery: query }); }}
                  style={({ pressed }) => [drawerStyles.recentRow, pressed && drawerStyles.pressed]}
                >
                  <PlaceBadge kind="recent" />
                  <View style={drawerStyles.recentCopy}>
                    <Text numberOfLines={2} style={drawerStyles.recentName}>{query}</Text>
                  </View>
                </Pressable>
              ))}
              {recentPlaces.map((place) => (
                <Pressable
                  key={place.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Recent place: ${place.name}, ${place.address}`}
                  onPress={() => {
                    onOpenChange(false);
                    onSelectPlace(place);
                  }}
                  style={({ pressed }) => [drawerStyles.recentRow, pressed && drawerStyles.pressed]}
                >
                  <PlaceBadge kind="recent" />
                  <View style={drawerStyles.recentCopy}>
                    <Text numberOfLines={1} style={drawerStyles.recentName}>{place.name}</Text>
                    <Text numberOfLines={1} style={drawerStyles.recentAddress}>{place.address}</Text>
                  </View>
                </Pressable>
              ))}
            </> : emptyRecents}
          </ScrollView>
        </View>
      </Animated.View>
      </>}
    </View>
  );
}

const makeStyles = (colors: ThemeColors, type = typographyForPalette(colors)) => StyleSheet.create({
  drawer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 12,
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
  },
  drawerSearchMode: {
    top: 0, zIndex: 24, paddingTop: 0, paddingHorizontal: 0, paddingBottom: 0,
    borderWidth: 0, backgroundColor: 'transparent', justifyContent: 'flex-end',
  },
  // 32 tall plus the 8pt hit slop on each side meets the 48pt touch minimum.
  handleButton: { alignSelf: 'center', width: 88, height: 32, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs },
  handle: { width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border },
  shortcuts: { flexDirection: 'row', gap: 8, marginTop: spacing.md },
  shortcut: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET + 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: spacing.xs,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  shortcutCompact: { flexDirection: 'column', minHeight: 68, gap: 4, paddingHorizontal: 2 },
  shortcutTextCompact: { fontSize: 12, lineHeight: 15, textAlign: 'center' },
  rideBadge: { borderRadius: 999, backgroundColor: '#5755a8', alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  shortcutCopy: { flexShrink: 1, minWidth: 0 },
  shortcutText: { ...type.body, fontSize: 16, lineHeight: 19, fontWeight: '700', color: colors.textPrimary },
  shortcutDetail: { ...type.caption, fontSize: 12, lineHeight: 15, fontWeight: '600', color: colors.textMuted },
  recentClip: { overflow: 'hidden' },
  recent: { position: 'absolute', top: 0, left: 0, right: 0, paddingTop: spacing.md },
  recentScroll: { flex: 1 },
  recentTitle: { ...type.caption, fontWeight: '700', color: colors.textSecondary, marginBottom: spacing.xs },
  recentRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  recentCopy: { flex: 1, minWidth: 0 },
  recentName: { ...type.body, fontWeight: '600', color: colors.textPrimary },
  recentAddress: { ...type.caption, color: colors.textSecondary },
  empty: { alignItems: 'flex-start', gap: spacing.xs, paddingVertical: spacing.sm },
  emptyTitle: { ...type.body, fontWeight: '700', color: colors.textPrimary },
  emptyText: { ...type.caption, color: colors.textSecondary },
});

const styles = makeStyles(colors);
const nightStyles = makeStyles(darkColors);
