import * as React from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Location from 'expo-location';
import { useNavigation } from '@react-navigation/native';
import type { NavigationProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type } from '../theme';
import { CuratedRouteBrowser } from '../routes/CuratedRouteBrowser';
import { ScreenHeader, ScreenHeaderAction } from '../components/ScreenHeader';
import { RIDE_WINDOWS, type RideWindow, type RiderCoordinate } from '../routes/routeDiscovery';
import { useSettings } from '../settings/SettingsContext';
import { ROUTE_CATEGORIES, routeMatchesVehicle, type CuratedRoute, type RouteCategory } from '../routes/curatedRoutes';
import type { RootStackParamList } from '../navigation';

export type { RouteCategory };

function FilterChip({ label, active, busy = false, onPress }: { label: string; active: boolean; busy?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.chipPressed]}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
      {busy ? <ActivityIndicator accessible={false} size="small" color={colors.accentInk} /> : null}
    </Pressable>
  );
}

export function ScenicRoutesScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { riderVehicleEligibility } = useSettings();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const [rideWindow, setRideWindow] = React.useState<RideWindow>('all');
  const [riderLocation, setRiderLocation] = React.useState<RiderCoordinate | null>(null);
  const [category, setCategory] = React.useState<RouteCategory>('all');
  const [query, setQuery] = React.useState('');
  const [toolsOpen, setToolsOpen] = React.useState(false);
  const routeScroll = React.useRef<{ scrollTo: (options: { y: number; animated: boolean }) => void }>(null);

  const [nearbyLoading, setNearbyLoading] = React.useState(false);
  const nearbyRequest = React.useRef<{ pending: boolean; version: number }>({ pending: false, version: 0 });

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted || cancelled) return;
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!cancelled) {
          setRiderLocation({ lat: position.coords.latitude, lon: position.coords.longitude });
        }
      } catch {
        // Editorial order still works if either permission lookup or GPS is unavailable.
      }
    })();
    return () => {
      cancelled = true;
      nearbyRequest.current = { pending: false, version: nearbyRequest.current.version + 1 };
    };
  }, []);

  const selectCategory = React.useCallback(async (value: RouteCategory) => {
    if (value === 'near' && nearbyRequest.current.pending) return;
    const version = nearbyRequest.current.version + 1;
    if (value !== 'near' || riderLocation) {
      nearbyRequest.current = { pending: false, version };
      setNearbyLoading(false);
      setCategory(value);
      return;
    }

    nearbyRequest.current = { pending: true, version };
    setNearbyLoading(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (version !== nearbyRequest.current.version) return;
      if (!permission.granted) {
        Alert.alert('Location needed', 'Allow location to sort curated rides by distance from you.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (version !== nearbyRequest.current.version) return;
      setRiderLocation({ lat: position.coords.latitude, lon: position.coords.longitude });
      setCategory('near');
    } catch {
      if (version === nearbyRequest.current.version) Alert.alert('Location unavailable', 'Couldn’t find your current location.');
    } finally {
      if (version === nearbyRequest.current.version) {
        nearbyRequest.current.pending = false;
        setNearbyLoading(false);
      }
    }
  }, [riderLocation]);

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
      <View testID="scenic-routes-header" style={[styles.insetContent, { paddingTop: insets.top + spacing.md }]}>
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
        contentContainerStyle={[styles.insetContent, styles.scroll, { paddingTop: 12, paddingBottom: insets.bottom + spacing.xxl }]}
        contentInsetAdjustmentBehavior="never"
        alwaysBounceVertical={false}
        testID="scenic-routes-scroll"
        showsVerticalScrollIndicator={false}
      >
        <ScrollView
          alwaysBounceVertical={false}
          alwaysBounceHorizontal={false}
          overScrollMode="auto"
          keyboardShouldPersistTaps="handled"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
          style={styles.chipStrip}
          accessibilityLabel="Route categories"
        >
          {ROUTE_CATEGORIES.map((filter) => (
            <FilterChip
              key={filter.value}
              label={filter.label}
              active={category === filter.value}
              busy={nearbyLoading && filter.value === 'near'}
              onPress={() => void selectCategory(filter.value)}
            />
          ))}
        </ScrollView>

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
              {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')} hitSlop={8}><Ionicons name="close-circle" size={18} color={colors.textMuted} /></Pressable> : null}
            </View>
            <Text accessibilityRole="header" style={styles.toolsLabel}>Duration</Text>
            <View style={styles.durationRow}>
              {RIDE_WINDOWS.map((filter) => (
                <FilterChip
                  key={filter.value}
                  label={filter.label}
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
          onGuideToStart={guideToStart}
          onNavigateFullRoute={navigateFullRoute}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // A chip strip takes only its chips' height (see PlaceSearchBar).
  chipStrip: { flexGrow: 0, flexShrink: 0 },
  container: { flex: 1, backgroundColor: colors.background },
  insetContent: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: spacing.md,
  },
  scroll: { gap: 12 },
  filterRow: { gap: 7, paddingRight: spacing.md },
  routeTools: { gap: spacing.sm, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  routeSearch: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, borderRadius: radii.md, backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  routeSearchInput: { ...type.body, flex: 1, minHeight: 44, color: colors.textPrimary, fontSize: 14 },
  durationRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  toolsLabel: { ...type.caption, color: colors.textPrimary, fontWeight: '700' },
  clearFilters: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: MIN_TOUCH_TARGET },
  clearLabel: { ...type.button, color: colors.accentInk },
  chip: {
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: 11,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.accent },
  chipPressed: { opacity: 0.7 },
  chipText: { ...type.body, color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  chipTextActive: { color: colors.accentText },
});
