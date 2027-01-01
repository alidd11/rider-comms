import * as React from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import * as Location from 'expo-location';
import { useNavigation } from '@react-navigation/native';
import type { NavigationProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type } from '../theme';
import { CuratedRouteBrowser } from '../routes/CuratedRouteBrowser';
import { RiderActionGlow, RiderStatusBanner, type RiderStatusTone } from '../components/RiderStatusBanner';
import { ScreenHeader, ScreenHeaderAction } from '../components/ScreenHeader';
import { RIDE_WINDOWS, type RideWindow, type RiderCoordinate } from '../routes/routeDiscovery';
import { useSettings } from '../settings/SettingsContext';
import { ROUTE_CATEGORIES, routeMatchesVehicle, type CuratedRoute, type RouteCategory } from '../routes/curatedRoutes';
import type { RootStackParamList } from '../navigation';

export type { RouteCategory };

type NearbyLocationResult = { kind: 'located'; location: RiderCoordinate } | { kind: 'denied' | 'failed' | 'retired' };

function FilterChip({ label, caption = label, widthMode, active, busy = false, tone, onPress }: {
  label: string; caption?: string; widthMode?: 'quarter' | 'half'; active: boolean; busy?: boolean; tone?: RiderStatusTone; onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, widthMode === 'quarter' && styles.chipQuarter, widthMode === 'half' && styles.chipHalf, active && styles.chipActive, pressed && styles.chipPressed]}
    >
      <Text style={[styles.chipText, widthMode && styles.durationChipText, active && styles.chipTextActive]}>{caption}</Text>
      {tone ? <RiderActionGlow tone={tone} testID="scenic-nearby-status-glow" /> : null}
      {busy ? <ActivityIndicator accessible={false} size="small" color={colors.accentInk} /> : null}
    </Pressable>
  );
}

export function ScenicRoutesScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const availableWidth = width - insets.left - insets.right;
  const gutter = availableWidth < 360 ? spacing.md : spacing.lg;
  const twoDurationRows = fontScale > 1.4 || availableWidth - gutter * 2 < 300;
  const durationCaption: Record<RideWindow, string> = { all: 'All', quick: '<90 min', half_day: '90 min–3 hr', day_trip: '3+ hr' };
  const { riderVehicleEligibility } = useSettings();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const [rideWindow, setRideWindow] = React.useState<RideWindow>('all');
  const [riderLocation, setRiderLocation] = React.useState<RiderCoordinate | null>(null);
  const [category, setCategory] = React.useState<RouteCategory>('all');
  const [query, setQuery] = React.useState('');
  const [toolsOpen, setToolsOpen] = React.useState(false);
  const routeScroll = React.useRef<{ scrollTo: (options: { y: number; animated: boolean }) => void }>(null);

  const [nearbyLoading, setNearbyLoading] = React.useState(false);
  const [nearbyStatus, setNearbyStatus] = React.useState<{ message: string; tone: RiderStatusTone } | null>(null);
  const nearbyRequest = React.useRef<{ pending: boolean; version: number }>({ pending: false, version: 0 });

  const mounted = React.useRef(true);
  const lookupRef = React.useRef<Promise<NearbyLocationResult> | null>(null);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      nearbyRequest.current = { pending: false, version: nearbyRequest.current.version + 1 };
    };
  }, []);

  // Only Near me consumes the rider's location. Keep one native acquisition
  // in flight, even if the rider briefly switches to another category.
  const readNearbyLocation = React.useCallback((): Promise<NearbyLocationResult> => {
    if (lookupRef.current) return lookupRef.current;
    const isRequested = () => mounted.current && nearbyRequest.current.pending;
    const lookup = (async (): Promise<NearbyLocationResult> => {
      try {
        let permission = await Location.getForegroundPermissionsAsync();
        if (!isRequested()) return { kind: 'retired' };
        if (!permission.granted && permission.canAskAgain !== false) {
          permission = await Location.requestForegroundPermissionsAsync();
        }
        if (!isRequested()) return { kind: 'retired' };
        if (!permission.granted) return { kind: 'denied' };
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        const { latitude: lat, longitude: lon } = position.coords;
        if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) {
          return { kind: 'failed' };
        }
        return { kind: 'located', location: { lat, lon } };
      } catch {
        return { kind: 'failed' };
      }
    })();
    lookupRef.current = lookup;
    void lookup.then(() => {
      if (lookupRef.current === lookup) lookupRef.current = null;
    });
    return lookup;
  }, []);

  const selectCategory = React.useCallback(async (value: RouteCategory) => {
    if (value === 'near' && nearbyRequest.current.pending) return;
    const version = nearbyRequest.current.version + 1;
    setNearbyStatus(null);
    if (value !== 'near' || riderLocation) {
      nearbyRequest.current = { pending: false, version };
      setNearbyLoading(false);
      if (value !== 'near') setRiderLocation(null);
      setCategory(value);
      return;
    }

    nearbyRequest.current = { pending: true, version };
    setNearbyLoading(true);
    try {
      const result = await readNearbyLocation();
      if (version !== nearbyRequest.current.version) return;
      if (result.kind === 'denied') {
        setNearbyStatus({ tone: 'warning', message: 'Allow location to sort routes by distance.' });
      } else if (result.kind === 'failed') {
        setNearbyStatus({ tone: 'error', message: 'Couldn’t find your current location.' });
      } else if (result.kind === 'located') {
        setRiderLocation(result.location);
        setCategory('near');
      }
    } finally {
      if (version === nearbyRequest.current.version) {
        nearbyRequest.current.pending = false;
        setNearbyLoading(false);
      }
    }
  }, [readNearbyLocation, riderLocation]);

  const canOpenRoute = React.useCallback((route: CuratedRoute) => {
    if (riderVehicleEligibility !== null && routeMatchesVehicle(route, riderVehicleEligibility)) return true;
    Alert.alert('Route unavailable for this vehicle', 'Choose a reviewed route for the vehicle selected in Settings.');
    return false;
  }, [riderVehicleEligibility]);

  const navigateFullRoute = React.useCallback((route: CuratedRoute) => {
    if (!canOpenRoute(route)) return;
    navigation.navigate('Tabs', {
      screen: 'Map',
      params: { segment: 'public', at: Date.now(), curatedRouteId: route.id },
    });
  }, [canOpenRoute, navigation]);

  const guideToStart = React.useCallback((route: CuratedRoute) => {
    // Routes is a stack screen opened from the menu; the map lives in Tabs.
    if (!canOpenRoute(route)) return;
    navigation.navigate('Tabs', {
      screen: 'Map',
      params: {
        segment: 'public',
        at: Date.now(),
        lat: route.start.lat,
        lon: route.start.lon,
        label: `${route.name} start`,
        curatedRouteId: undefined,
      },
    });
  }, [canOpenRoute, navigation]);

  const hasFilters = category !== 'all' || rideWindow !== 'all' || Boolean(query.trim()) || nearbyLoading;
  const clearFilters = () => {
    setQuery('');
    setRideWindow('all');
    void selectCategory('all');
  };

  return (
    <View testID="scenic-routes-frame" style={[styles.container, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View testID="scenic-routes-header" style={[styles.contentWidth, { paddingHorizontal: gutter, paddingTop: insets.top + spacing.md }]}>
        <ScreenHeader
          title="Routes"
          onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined}
          action={(
            <ScreenHeaderAction open={toolsOpen} onPress={() => {
              if (!toolsOpen) routeScroll.current?.scrollTo({ y: 0, animated: false });
              setToolsOpen(!toolsOpen);
            }}
              label="Filters" closeLabel="Close route filters" icon="options-outline" showLabel />
          )}
        />
      </View>
      <ScrollView
        ref={(node) => { routeScroll.current = node; }}
        alwaysBounceHorizontal={false}
        overScrollMode="auto"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.contentWidth, styles.scroll, { paddingHorizontal: gutter, paddingTop: spacing.xs, paddingBottom: insets.bottom + spacing.xxl }]}
        contentInsetAdjustmentBehavior="never"
        alwaysBounceVertical={false}
        testID="scenic-routes-scroll"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.categoryControls}>
          <Text accessibilityRole="header" style={styles.toolsLabel}>Category</Text>
          <View testID="scenic-routes-categories" style={styles.filterRow}>
            {ROUTE_CATEGORIES.map((filter) => (
              <FilterChip
                key={filter.value}
                label={filter.label}
                active={category === filter.value}
                busy={nearbyLoading && filter.value === 'near'}
                tone={filter.value === 'near' ? nearbyLoading ? 'warning' : nearbyStatus?.tone : undefined}
                onPress={() => void selectCategory(filter.value)}
              />
            ))}
          </View>
        </View>

        {nearbyStatus ? <View>
          <RiderStatusBanner {...nearbyStatus} />
        </View> : null}
        {toolsOpen ? (
          <View style={styles.routeTools}>
            <Text accessibilityRole="header" style={styles.toolsLabel}>Search routes</Text>
            <View style={styles.routeSearch}>
              <Ionicons name="search" size={18} color={colors.textMuted} />
              <TextInput
                style={styles.routeSearchInput}
                accessibilityLabel="Search scenic routes"
                value={query}
                onChangeText={setQuery}
                placeholder="Search routes or regions"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')} style={styles.clearSearchButton}><Ionicons name="close-circle" size={18} color={colors.textMuted} /></Pressable> : null}
            </View>
            <Text accessibilityRole="header" style={styles.toolsLabel}>Duration</Text>
            <View testID="scenic-routes-durations" style={[styles.durationRow, twoDurationRows && styles.durationRowsExpanded]}>
              {RIDE_WINDOWS.map((filter) => (
                <FilterChip
                  key={filter.value}
                  label={filter.label}
                  caption={durationCaption[filter.value]}
                  widthMode={twoDurationRows ? 'half' : 'quarter'}
                  active={rideWindow === filter.value}
                  onPress={() => setRideWindow(filter.value)}
                />
              ))}
            </View>
          </View>
        ) : null}

        {hasFilters ? <Pressable accessibilityRole="button" onPress={clearFilters} style={({ pressed }) => [styles.clearFilters, pressed && styles.chipPressed]}>
          <Text style={styles.clearLabel}>Clear route filters</Text>
        </Pressable> : null}

        <CuratedRouteBrowser
          rideWindow={rideWindow}
          riderLocation={riderLocation}
          category={category}
          query={query}
          onChangeVehicle={() => navigation.navigate('SettingsPage', { page: 'vehicle' })}
          onGuideToStart={guideToStart}
          onNavigateFullRoute={navigateFullRoute}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  contentWidth: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  scroll: { gap: spacing.md },
  categoryControls: { gap: spacing.sm },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  routeTools: { gap: spacing.sm, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  routeSearch: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, borderRadius: radii.md, backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  routeSearchInput: { ...type.body, flex: 1, minWidth: 0, minHeight: MIN_TOUCH_TARGET, color: colors.textPrimary, fontSize: 14 },
  clearSearchButton: { minWidth: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  durationRow: { flexDirection: 'row', flexWrap: 'nowrap', gap: spacing.xs },
  durationRowsExpanded: { flexWrap: 'wrap', justifyContent: 'space-between' },
  toolsLabel: { ...type.caption, color: colors.textPrimary, fontWeight: '700' },
  clearFilters: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: MIN_TOUCH_TARGET },
  clearLabel: { ...type.button, color: colors.accentInk },
  chip: {
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    gap: spacing.xs,
    maxWidth: '100%',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipQuarter: { flex: 1, minWidth: 0, paddingHorizontal: 3 },
  chipHalf: { width: '48%', minWidth: 0, paddingHorizontal: 3 },
  durationChipText: { textAlign: 'center' },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipPressed: { opacity: 0.7 },
  chipText: { ...type.caption, color: colors.textSecondary, flexShrink: 1, textAlign: 'center', fontWeight: '700' },
  chipTextActive: { color: colors.accentText },
});
