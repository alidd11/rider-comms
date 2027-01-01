// Search is intentionally list-first: category and text results stay in this
// focused surface until the rider chooses one place. Only that selected place
// is handed back to the map, avoiding a distracting cloud of map markers.
import * as React from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import type { ModalProps, TextInputInstance } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { ApplePlaceResultsMap } from './ApplePlaceResultsMap';
import { riderPrivateCache } from '../security/privateCache';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing, elevation, pressedFeedback } from '../theme';
import { styles as defaultStyles, nightStyles } from './PlaceSearchBar.styles';
import { useNavigationPalette } from '../navigationTone';
import { COMPACT_MAP_SHEET_MIN_HEIGHT, useMapSheetSurface, mapSheetTopInset } from './mapSheetSurface';
import { isSearchQueryValid, IOS_PETROL_SEARCH_RADIUS_METERS, newPlaceSearchSession, placeDetails, PLACE_SEARCH_DEBOUNCE_MS, PLACE_SUGGEST_DEBOUNCE_MS, searchNearbyPlaces, suggestPlaces } from '../api/places';
import type { PlaceResult, PlaceSearchFailure, PlaceSuggestion } from '../api/places';
import { nearbySearchCacheKey, PlacesCache, wrapPlacesSearchWithCache } from '../api/placesCache';
import { useAuth } from '../auth/AuthContext';
import { addRecentPlace, addRecentSearchQuery, parseRecentPlaces, parseRecentSearchQueries, recentPlacesStorageKey, recentSearchQueriesStorageKey } from '../search/recentPlaces';
import { normalizeSavedPostcode, SAVED_PLACE_LABELS } from '../search/savedPlaces';
import type { SavedPlaceSlot } from '../search/savedPlaces';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { PLACE_BADGES, PlaceBadge } from '../components/PlaceBadge';
import { useVoiceSearch } from '../search/voiceSearch';
import { useVoiceMute } from '../voice/VoiceMuteContext';
import type { PlaceBadgeKind } from '../components/PlaceBadge';

// Module-level so the cache survives across searches within a session
// (retyping, re-toggling a category chip) without persisting between app
// launches.
const placesCache = new PlacesCache();
const cachedSearchNearbyPlaces = wrapPlacesSearchWithCache(searchNearbyPlaces, placesCache, nearbySearchCacheKey);

export type SearchCategoryLabel = 'Petrol' | 'Bike parking' | 'Bike shops' | 'EV charging' | 'Parking' | 'Restaurants' | 'Coffee' | 'Repair';

// Google has no place type for motorcycle parking or shops, so those search
// by name and are sorted by distance over a wider area.
const CATEGORIES: readonly { label: SearchCategoryLabel; types: readonly string[]; query?: string; icon: 'gas-station' | 'motorbike' | 'ev-station' | 'parking' | 'silverware-fork-knife' | 'coffee' | 'wrench' | 'storefront'; badge: PlaceBadgeKind }[] = [
  { label: 'Petrol', types: ['gas_station'], icon: 'gas-station', badge: 'fuel' },
  { label: 'Bike parking', types: [], query: 'motorcycle parking', icon: 'motorbike', badge: 'moto' },
  { label: 'Bike shops', types: [], query: 'motorcycle shop', icon: 'storefront', badge: 'bikeShop' },
  { label: 'EV charging', types: ['electric_vehicle_charging_station'], icon: 'ev-station', badge: 'ev' },
  { label: 'Parking', types: ['parking'], icon: 'parking', badge: 'parking' },
  { label: 'Restaurants', types: ['restaurant'], icon: 'silverware-fork-knife', badge: 'food' },
  { label: 'Coffee', types: ['cafe', 'coffee_shop'], icon: 'coffee', badge: 'coffee' },
  { label: 'Repair', types: ['car_repair'], icon: 'wrench', badge: 'repair' },
];

// Prioritise common stops for all vehicle types, without hiding the
// motorcycle-specific options behind a horizontal gesture.
const DISCOVERY_ORDER: readonly SearchCategoryLabel[] = [
  'Petrol', 'Parking', 'Coffee', 'Restaurants', 'EV charging', 'Repair', 'Bike parking', 'Bike shops',
];
const DISCOVERY_CATEGORIES = DISCOVERY_ORDER.map((label) => CATEGORIES.find((category) => category.label === label)!);

/** The category artwork uses the existing place glyphs plus a local accent.
 * It neither loads maps nor requests the rider's position. */
export function NearbyDiscovery({ onChoose }: { onChoose: (label: SearchCategoryLabel) => void }): React.JSX.Element {
  const { night } = useNavigationPalette();
  const { width, fontScale } = useWindowDimensions();
  const styles = night ? nightStyles : defaultStyles;
  const singleColumn = width < 340 || fontScale >= 1.45;
  return (
    <View style={styles.discoverySection} testID="nearby-discovery">
      <Text accessibilityRole="header" style={styles.discoveryHeading}>Discover nearby</Text>
      <View style={styles.discoveryGrid}>
        {DISCOVERY_CATEGORIES.map((category) => (
          <Pressable
            key={category.label}
            accessibilityRole="button"
            accessibilityLabel={category.label}
            onPress={() => onChoose(category.label)}
            style={({ pressed }) => [
              styles.discoveryCategory, singleColumn && styles.discoveryCategoryWide, pressed && styles.resultRowPressed,
            ]}
          >
            <View style={styles.discoveryArtwork} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
              <PlaceBadge kind={category.badge} size={32} />
            </View>
            <Text style={styles.discoveryCategoryText}>{category.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** One recent-row presentation in both the map drawer and typed search. */
export function RecentSearchRow({ name, address, accessibilityLabel, onPress }: {
  name: string; address?: string; accessibilityLabel: string; onPress: () => void;
}): React.JSX.Element {
  const { night, palette } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.resultRow, styles.recentRow, pressed && styles.resultRowPressed]}
    >
      <PlaceBadge kind="recent" />
      <View style={styles.resultInfo}>
        <Text style={styles.resultName} numberOfLines={2}>{name}</Text>
        {address ? <Text style={styles.resultAddress} numberOfLines={2}>{address}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
    </Pressable>
  );
}

function PlaceSearchPresentation({ inline, visible, children, ...modalProps }: ModalProps & {
  inline: boolean;
}): React.JSX.Element | null {
  if (inline) return visible ? <>{children}</> : null;
  return <Modal visible={visible} {...modalProps}>{children}</Modal>;
}

/** Opens search from elsewhere: on a category, or to choose Home or Work. */
export interface PlaceSearchHandle {
  closeInlineSearch: () => boolean;
  open: (options?: { category?: SearchCategoryLabel; saveAs?: SavedPlaceSlot; current?: PlaceResult; initialQuery?: string }) => void;
}

export const PlaceSearchBar = React.forwardRef<PlaceSearchHandle, {
  near: { lat: number; lon: number } | null;
  onSelect: (place: PlaceResult) => void;
  onRequestLocation: () => Promise<void>;
  /** A place chosen (or null: removed) while search was choosing Home or Work. */
  onSave?: (slot: SavedPlaceSlot, place: PlaceResult | null, riderQuery?: string) => void;
  /** False hides the Where to? bar, for search opened only from code (Settings). */
  showBar?: boolean;
  onMapSearchVisibilityChange?: (visible: boolean) => void;
  /** The map drawer already owns Discover; this surface is only for results or typing. */
  discoveryInDrawer?: boolean;
}>(function PlaceSearchBar({ near, onSelect, onRequestLocation, onSave, showBar = true, onMapSearchVisibilityChange, discoveryInDrawer = false }, ref): React.JSX.Element {
  const { night, palette: colors } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  const mapSheetSurface = useMapSheetSurface();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { client, riderId } = useAuth();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [activeCategory, setActiveCategory] = React.useState<string | null>(null);
  const [categoryViewportWidth, setCategoryViewportWidth] = React.useState(0);
  const [categoryContentWidth, setCategoryContentWidth] = React.useState(0);
  const [focusTypedSearch, setFocusTypedSearch] = React.useState(false);
  const searchInputRef = React.useRef<TextInputInstance>(null);
  const [saveIssue, setSaveIssue] = React.useState<string | null>(null);
  const [saveAs, setSaveAs] = React.useState<SavedPlaceSlot | null>(null);
  const [savedCurrent, setSavedCurrent] = React.useState<PlaceResult | null>(null);
  const [results, setResults] = React.useState<PlaceResult[]>([]);
  const [unconfirmed, setUnconfirmed] = React.useState<PlaceSuggestion[]>([]);
  const [showUnconfirmed, setShowUnconfirmed] = React.useState(false);
  // Typing: suggestions within one search session; picking one fetches its
  // details, which ends the session.
  const [suggestions, setSuggestions] = React.useState<PlaceSuggestion[]>([]);
  const [pickingId, setPickingId] = React.useState<string | null>(null);
  const sessionRef = React.useRef<string | null>(null);
  // Bumped when search closes, so a lookup still in flight then is ignored.
  const pickRef = React.useRef(0);
  const [recentQueries, setRecentQueries] = React.useState<string[]>([]);
  const recentLease = React.useRef<ReturnType<typeof riderPrivateCache.lease>>(null);
  const recentRevision = React.useRef(0);
  const [recentPlaces, setRecentPlaces] = React.useState<PlaceResult[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [mapPreviewOpen, setMapPreviewOpen] = React.useState(false);
  const [searchError, setSearchError] = React.useState<PlaceSearchFailure | null>(null);
  const [retryToken, setRetryToken] = React.useState(0);
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = React.useRef(0);
  const appleSearch = Platform.OS === 'ios';
  // The map owns ordinary search in its drawer on both platforms. Keep the
  // standalone Settings picker and Android's Home/Work modal separate.
  const inlineMapSearch = showBar && discoveryInDrawer && (appleSearch || !saveAs);
  const presentsOverMap = (appleSearch && showBar) || inlineMapSearch;
  const idleDiscovery = presentsOverMap && !discoveryInDrawer && !saveAs && !query && !focusTypedSearch;
  const compactBrowse = presentsOverMap && !saveAs && (activeCategory !== null || idleDiscovery) && windowHeight >= COMPACT_MAP_SHEET_MIN_HEIGHT;
  const typeFromBrowse = (appleSearch || inlineMapSearch) && (activeCategory !== null || idleDiscovery);
  const locationRequired = !near && (!appleSearch || activeCategory !== null);
  const mapSearchShowing = presentsOverMap && open;
  React.useLayoutEffect(() => {
    onMapSearchVisibilityChange?.(mapSearchShowing);
  }, [mapSearchShowing, onMapSearchVisibilityChange]);
  // Confirmed movement or navigation can remove the drawer without using its
  // Back control. Late suggestions and details must never select from it.
  React.useLayoutEffect(() => () => {
    requestRef.current += 1;
    pickRef.current += 1;
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    const lease = riderPrivateCache.lease(riderId);
    recentLease.current = lease;
    const revision = ++recentRevision.current;
    setRecentPlaces([]);
    riderPrivateCache.read(lease, recentPlacesStorageKey(riderId))
      .then((raw) => {
        if (!cancelled && recentRevision.current === revision) setRecentPlaces(parseRecentPlaces(raw));
      })
      .catch(() => {
        if (!cancelled && recentRevision.current === revision) setRecentPlaces([]);
      });
    return () => { cancelled = true; if (recentLease.current === lease) recentLease.current = null; };
  }, [riderId]);

  React.useEffect(() => {
    if (!appleSearch) return;
    let current = true;
    setRecentQueries([]);
    riderPrivateCache.read(riderPrivateCache.lease(riderId), recentSearchQueriesStorageKey(riderId))
      .then((raw) => { if (current) setRecentQueries(parseRecentSearchQueries(raw)); })
      .catch(() => {});
    return () => { current = false; };
  }, [appleSearch, riderId]);

  async function rememberQuery(value: string): Promise<void> {
    const lease = recentLease.current;
    if (!lease || lease.account !== riderId) return;
    recentRevision.current++;
    try {
      const raw = await riderPrivateCache.update(lease, recentSearchQueriesStorageKey(riderId), current => JSON.stringify(addRecentSearchQuery(parseRecentSearchQueries(current), value)));
      if (recentLease.current === lease && riderPrivateCache.lease(riderId) === lease) setRecentQueries(parseRecentSearchQueries(raw));
    } catch { /* Keep search usable even with an unavailable cache. */ }
  }

  async function clearRecentQueries(): Promise<void> {
    const lease = recentLease.current;
    if (!lease || lease.account !== riderId) return;
    recentRevision.current++;
    try { await riderPrivateCache.remove(lease, recentSearchQueriesStorageKey(riderId)); if (recentLease.current === lease) setRecentQueries([]); } catch { /* Preserve durable state when removal fails. */ }
  }

  async function rememberPlace(place: PlaceResult): Promise<void> {
    const lease = recentLease.current;
    if (!lease || lease.account !== riderId) return;
    recentRevision.current++;
    try {
      const raw = await riderPrivateCache.update(lease, recentPlacesStorageKey(riderId), current => JSON.stringify(addRecentPlace(parseRecentPlaces(current), place)));
      if (recentLease.current === lease && riderPrivateCache.lease(riderId) === lease) setRecentPlaces(parseRecentPlaces(raw));
    } catch {
      // Recent places are a convenience; selection must still work if local
      // storage is temporarily unavailable.
    }
  }

  async function clearRecentPlaces(): Promise<void> {
    const lease = recentLease.current;
    if (!lease || lease.account !== riderId) return;
    recentRevision.current++;
    try {
      await riderPrivateCache.remove(lease, recentPlacesStorageKey(riderId));
      if (recentLease.current === lease) setRecentPlaces([]);
    } catch {
      // In-memory history is already cleared for this session.
    }
  }

  React.useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const requestId = ++requestRef.current;
    if (!open || locationRequired || (!activeCategory && !isSearchQueryValid(query))) {
      setResults([]);
      setSuggestions([]);
      setSearchError(null);
      setLoading(false);
      return;
    }
    setSearchError(null);
    setUnconfirmed([]);
    setShowUnconfirmed(false);
    setLoading(true);
    setResults([]);
    setSuggestions([]);
    const category = CATEGORIES.find((item) => item.label === activeCategory);
    debounceRef.current = setTimeout(() => {
      if (category && near) {
        cachedSearchNearbyPlaces({
          includedTypes: category.types,
          query: category.query,
          ...(appleSearch && category.label === 'Petrol' ? { radiusMeters: IOS_PETROL_SEARCH_RADIUS_METERS } : {}),
        }, near, client)
          .then((result) => {
            if (requestId !== requestRef.current) return;
            setResults(result.places);
            setSearchError(result.status === 'ok' ? null : result.status);
          })
          .finally(() => {
            if (requestId === requestRef.current) setLoading(false);
          });
        return;
      }
      sessionRef.current ??= newPlaceSearchSession();
      suggestPlaces(query, near, sessionRef.current, client)
        .then((result) => {
          if (requestId !== requestRef.current) return;
          setSuggestions(result.suggestions);
          setUnconfirmed(appleSearch && result.status === 'ok' ? result.unconfirmed ?? [] : []);
          setSearchError(result.status === 'ok' ? null : result.status);
        })
        .finally(() => {
          if (requestId === requestRef.current) setLoading(false);
        });
    }, category ? PLACE_SEARCH_DEBOUNCE_MS : PLACE_SUGGEST_DEBOUNCE_MS);
    return () => {
      requestRef.current += 1;
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [open, query, activeCategory, near, client, retryToken, locationRequired, appleSearch]);

  React.useLayoutEffect(() => () => { pickRef.current += 1; }, [client]);

  const invalidateSearch = React.useCallback(() => {
    // Invalidate work synchronously, before React runs the next search effect.
    if (debounceRef.current) clearTimeout(debounceRef.current);
    requestRef.current += 1;
    pickRef.current += 1;
    setUnconfirmed([]);
    setShowUnconfirmed(false);
    setPickingId(null);
    setResults([]);
    setSuggestions([]);
    setSearchError(null);
    setSaveIssue(null);
    setMapPreviewOpen(false);
  }, []);

  const close = React.useCallback((): void => {
    if (inlineMapSearch) Keyboard.dismiss();
    requestRef.current += 1;
    setOpen(false);
    setMapPreviewOpen(false);
    setSaveAs(null);
    setSavedCurrent(null);
    setQuery('');
    setActiveCategory(null);
    setFocusTypedSearch(false);
    setResults([]);
    setSuggestions([]);
    setPickingId(null);
    sessionRef.current = null;
    pickRef.current += 1;
    setSearchError(null);
    setLoading(false);
  }, [inlineMapSearch]);

  React.useImperativeHandle(ref, () => ({
    closeInlineSearch: () => {
      if (!inlineMapSearch || !open) return false;
      close();
      return true;
    },
    open: (options) => {
      setSaveIssue(null);
      setSaveAs(options?.saveAs ?? null);
      setSavedCurrent(options?.saveAs ? options.current ?? null : null);
      if (options?.category) {
        if (appleSearch || (showBar && discoveryInDrawer)) Keyboard.dismiss();
        setFocusTypedSearch(false);
        if (activeCategory !== options.category) invalidateSearch();
        setActiveCategory(options.category);
        setQuery(options.category);
      } else if (options?.initialQuery) {
        invalidateSearch();
        setActiveCategory(null);
        setQuery(options.initialQuery);
      }
      if (discoveryInDrawer && !options?.category) setFocusTypedSearch(true);
      setOpen(true);
      if (!near && (!appleSearch || options?.category)) void onRequestLocation();
    },
  }), [activeCategory, appleSearch, close, discoveryInDrawer, inlineMapSearch, invalidateSearch, near, onRequestLocation, open, showBar]);

  async function chooseSuggestion(suggestion: PlaceSuggestion): Promise<void> {
    if (pickingId) return;
    const token = sessionRef.current ?? newPlaceSearchSession();
    // The details call ends this session; the next search starts a new one.
    sessionRef.current = null;
    setPickingId(suggestion.id);
    const pick = pickRef.current;
    const result = await placeDetails(suggestion.id, token, near, client);
    if (pick !== pickRef.current) return;
    setPickingId(null);
    if (result.status === 'ok') {
      choose(result.place);
      return;
    }
    // The error state shows in place of the list; Try again searches anew.
    setSuggestions([]);
    setSearchError(result.status);
  }

  function choose(place: PlaceResult): void {
    if (saveAs && place.id.startsWith('apple:') && (!place.appleIdentifier || place.appleIdentifier.length > 512)) {
      const postcode = normalizeSavedPostcode(query);
      if (!postcode || normalizeSavedPostcode(place.name) !== postcode) {
        const detail = 'Try searching for a full UK postcode or choose a different address. You can still use this result for a trip.';
        if (Platform.OS === 'ios') setSaveIssue(`Can’t save this place. ${detail}`);
        else Alert.alert('Can’t save this place', detail);
        return;
      }
      onSave?.(saveAs, place, postcode);
    } else if (saveAs) onSave?.(saveAs, place);
    onSelect(place);
    // Do not persist automatic history of Apple-supplied results.
    if (!place.id.startsWith('apple:')) void rememberPlace(place);
    else if (!saveAs && !activeCategory && isSearchQueryValid(query)) void rememberQuery(query);
    close();
  }

  function chooseCategory(category: (typeof CATEGORIES)[number]): void {
    invalidateSearch();
    setFocusTypedSearch(false);
    if (activeCategory === category.label) {
      setActiveCategory(null);
      setQuery('');
      return;
    }
    if (appleSearch || inlineMapSearch) Keyboard.dismiss();
    if (appleSearch && !near) void onRequestLocation();
    setActiveCategory(category.label);
    setQuery(category.label);
  }

  const updateQuery = React.useCallback((value: string) => {
    if (!activeCategory && value === query) return;
    invalidateSearch();
    setActiveCategory(null);
    setQuery(value);
  }, [activeCategory, invalidateSearch, query]);

  const { voiceConnected } = useVoiceMute();
  const [voiceProblem, setVoiceProblem] = React.useState<string | null>(null);
  const voice = useVoiceSearch(
    React.useCallback((words: string) => { setVoiceProblem(null); updateQuery(words); }, [updateQuery]),
    setVoiceProblem,
  );
  // Hidden while a voice room is connected: the room keeps the microphone.
  const showMic = voice.available && !voiceConnected;
  const { listening: voiceListening, toggle: toggleVoice } = voice;
  // Stop listening when search closes or a voice room connects.
  React.useEffect(() => {
    if ((!open || voiceConnected) && voiceListening) toggleVoice();
    if (!open) setVoiceProblem(null);
  }, [open, toggleVoice, voiceConnected, voiceListening]);

  const visibleResults = loading || searchError ? [] : activeCategory ? results : showUnconfirmed ? unconfirmed : suggestions;
  const canShowResultsMap = appleSearch && !saveAs && visibleResults.some((item) => isPlaceResult(item) || Boolean(item.mapCoordinate));
  const discoveryHeader = idleDiscovery
    ? <NearbyDiscovery onChoose={(label) => {
      const category = DISCOVERY_CATEGORIES.find((item) => item.label === label);
      if (category) chooseCategory(category);
    }} />
    : null;

  const recentPlacesHeader = (
    <View style={styles.resultsHeader}>
      <Text accessibilityRole="header" style={styles.resultsTitle}>Recent places</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Clear recent places" hitSlop={8}
        style={styles.headerAction} onPress={() => void clearRecentPlaces()}>
        <Text style={styles.clearRecent}>Clear</Text>
      </Pressable>
    </View>
  );
  const recentPlaceRow = (item: PlaceResult) => (
    <RecentSearchRow key={item.id} name={item.name} address={item.address}
      accessibilityLabel={`Recent place: ${item.name}, ${item.address}`} onPress={() => choose(item)} />
  );

  return (
    <>
      {showBar && !mapSearchShowing ? (
        <Pressable accessibilityRole="button"
          style={({ pressed }) => [styles.collapsed, elevation.raised, pressed && styles.pressed]}
          onPress={() => {
            if (discoveryInDrawer) setFocusTypedSearch(true);
            setOpen(true);
            if (!near && !appleSearch) void onRequestLocation();
          }}
          accessibilityLabel="Where to?"
          accessibilityHint={presentsOverMap
            ? discoveryInDrawer ? 'Search for a place or address' : 'Find nearby places or search by address'
            : undefined}
        >
          <Ionicons name="search" size={19} color={colors.textSecondary} />
          <Text style={styles.collapsedText}>Where to?</Text>
        </Pressable>
      ) : null}

      <PlaceSearchPresentation
        inline={inlineMapSearch}
        testID="place-search-modal"
        visible={open}
        animationType="slide"
        transparent={presentsOverMap}
        presentationStyle={presentsOverMap ? 'overFullScreen' : 'fullScreen'}
        onRequestClose={close}
        onShow={() => {
          // Native autofocus can race iOS sheet presentation. Focus only
          // after it opens, and never for a nearby category shortcut.
          if (appleSearch && open && !typeFromBrowse) searchInputRef.current?.focus();
        }}
      >
        <KeyboardAvoidingView
          testID={inlineMapSearch ? 'map-drawer-search-panel' : compactBrowse ? 'map-search-sheet' : 'full-place-search'}
          style={[
            styles.screen,
            inlineMapSearch || compactBrowse ? [styles.nearbySheet, mapSheetSurface.shape, mapSheetSurface.fill] : { paddingTop: insets.top },
            inlineMapSearch
              ? { flex: 0, height: Math.max(0, windowHeight - mapSheetTopInset(windowHeight, insets.top)) }
              : compactBrowse && { marginTop: mapSheetTopInset(windowHeight, insets.top) },
          ]}
          accessibilityViewIsModal
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.header}>
            <Pressable accessibilityRole="button" style={({ pressed }) => [styles.backButton, pressed && styles.pressed]} onPress={close} accessibilityLabel="Back to map" testID="place-search-back-to-map">
              <RiderActionGlyph action="back" size={23} color={colors.textPrimary} />
            </Pressable>
            <View style={styles.inputShell}>
              <Ionicons name="search" size={19} color={colors.textMuted} />
              {typeFromBrowse ? (
                // Keep browsing keyboard-free. A rider who activates this
                // field gets the full-height typing and results layout.
                <Pressable
                  testID="browse-edit-search"
                  accessibilityRole="button"
                  accessibilityLabel="Type a place or address"
                  accessibilityValue={activeCategory ? { text: activeCategory } : undefined}
                  style={({ pressed }) => [styles.categoryInput, pressed && styles.pressed]}
                  onPress={() => {
                    setFocusTypedSearch(true);
                    updateQuery('');
                  }}
                >
                  <Text style={[styles.categoryInputText, !activeCategory && styles.categoryInputPlaceholder]}>{activeCategory ?? "Search for a place"}</Text>
                </Pressable>
              ) : (
                <TextInput
                  ref={searchInputRef}
                  style={styles.input}
                  accessibilityLabel={saveAs ? `Search for your ${SAVED_PLACE_LABELS[saveAs].toLowerCase()} address` : 'Search for a place'}
                  value={query}
                  onChangeText={updateQuery}
                  placeholder={saveAs ? `Your ${SAVED_PLACE_LABELS[saveAs].toLowerCase()} address` : 'Search for a place'}
                  placeholderTextColor={colors.textMuted}
                  keyboardAppearance={night ? 'dark' : 'default'}
                  autoFocus={(!appleSearch && !inlineMapSearch) || focusTypedSearch}
                  returnKeyType="search"
                  autoCorrect={false}
                  clearButtonMode="while-editing"
                />
              )}
              {loading ? <ActivityIndicator size="small" color={colors.accentInk} /> : null}
              {Platform.OS !== 'ios' && query ? (
                <Pressable accessibilityRole="button" onPress={() => updateQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                  <Ionicons name="close-circle" size={20} color={colors.textMuted} />
                </Pressable>
              ) : null}
              {showMic ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={voice.listening ? 'Stop listening' : 'Search by voice'}
                  accessibilityState={{ selected: voice.listening }}
                  onPress={() => { setVoiceProblem(null); voice.toggle(); }}
                  hitSlop={8}
                  style={[styles.micButton, voice.listening && styles.micButtonListening]}
                >
                  <Ionicons name="mic" size={20} color={voice.listening ? colors.accentText : colors.textSecondary} />
                </Pressable>
              ) : null}
            </View>
          </View>

          {voiceProblem ? <Text style={styles.voiceProblem} accessibilityLiveRegion="polite">{voiceProblem}</Text> : null}
          {saveAs ? (
            <Text style={styles.saveBanner} accessibilityRole="header">Choose your {SAVED_PLACE_LABELS[saveAs]}</Text>
          ) : null}
          {saveAs && saveIssue && (
            <RiderStatusBanner tone="error" message={saveIssue}
              action={{ text: 'Dismiss', label: 'Dismiss saved place message', onPress: () => setSaveIssue(null) }} />
          )}
          {saveAs && savedCurrent ? (
            <View style={styles.saveCurrent}>
              <Text style={styles.saveCurrentText} numberOfLines={1}>Now: {savedCurrent.name}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${SAVED_PLACE_LABELS[saveAs]}`}
                hitSlop={8}
                onPress={() => { onSave?.(saveAs, null); close(); }}
              >
                <Text style={styles.saveRemove}>Remove</Text>
              </Pressable>
            </View>
          ) : null}
          {!idleDiscovery && !saveAs && categoryViewportWidth > 0 && categoryContentWidth > categoryViewportWidth + 1 ? (
            <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.categoryBrowseHint}>
              Swipe for more
            </Text>
          ) : null}
          {!idleDiscovery && <ScrollView
            alwaysBounceVertical={false}
            alwaysBounceHorizontal={false}
            overScrollMode="auto"
            horizontal
            testID="search-category-strip"
            showsHorizontalScrollIndicator
            keyboardShouldPersistTaps="handled"
            onLayout={(event) => setCategoryViewportWidth(event.nativeEvent.layout.width)}
            onContentSizeChange={(width) => setCategoryContentWidth(width)}
            contentContainerStyle={styles.categories}
            style={saveAs ? styles.hidden : styles.categoryStrip}
          >
            {DISCOVERY_CATEGORIES.map((category) => {
              const active = category.label === activeCategory;
              return (
                <Pressable
                  key={category.label}
                  style={({ pressed }) => [styles.category, active && styles.categoryActive, pressed && styles.pressed]}
                  onPress={() => chooseCategory(category)}
                  accessibilityRole="button"
                  accessibilityLabel={category.label}
                  accessibilityState={{ selected: active }}
                >
                  <MaterialCommunityIcons name={category.icon} size={17} color={active ? colors.accentText : PLACE_BADGES[category.badge].color} />
                  <Text style={[styles.categoryText, active && styles.categoryTextActive]}>{category.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>}

          {!query && !saveAs && appleSearch && recentQueries.length > 0 ? (
            <FlatList
              alwaysBounceVertical={false}
              alwaysBounceHorizontal={false}
              overScrollMode="auto"
              data={recentQueries}
              keyExtractor={(item) => item}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.resultsContent}
              ListHeaderComponent={
                <>
                  {idleDiscovery ? discoveryHeader : null}
                  <View style={styles.resultsHeader}>
                    <Text accessibilityRole="header" style={styles.resultsTitle}>Recent searches</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel="Clear recent searches" hitSlop={8}
                      style={styles.headerAction} onPress={() => void clearRecentQueries()}>
                      <Text style={styles.clearRecent}>Clear</Text>
                    </Pressable>
                  </View>
                </>
              }
              ListFooterComponent={recentPlaces.length > 0 ? (
                <View>{recentPlacesHeader}{recentPlaces.map(recentPlaceRow)}</View>
              ) : undefined}
              renderItem={({ item }) => (
                <RecentSearchRow name={item} accessibilityLabel={`Search again: ${item}`}
                  onPress={() => updateQuery(item)} />
              )}
            />
          ) : !query && recentPlaces.length > 0 ? (
            <FlatList
              alwaysBounceVertical={false}
              alwaysBounceHorizontal={false}
              overScrollMode="auto"
              data={recentPlaces}
              keyExtractor={(item) => `recent-${item.id}`}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.resultsContent}
              ListHeaderComponent={<>{idleDiscovery ? discoveryHeader : null}{recentPlacesHeader}</>}
              renderItem={({ item }) => recentPlaceRow(item)}
            />
          ) : locationRequired ? (
            <SearchState
              icon="location-outline"
              title="Location needed"
              copy={appleSearch ? "Allow location to see nearby results, or type a place or address instead." : "Allow location to search nearby. Your position isn’t shared with other riders unless you turn sharing on."}
              actionLabel="Try location again"
              onAction={() => void onRequestLocation()}
            />
          ) : !query ? (
            saveAs ? (
              <SearchState icon={saveAs === 'home' ? 'home-outline' : 'briefcase-outline'} title={`Search for your ${SAVED_PLACE_LABELS[saveAs].toLowerCase()} address`} copy={`${SAVED_PLACE_LABELS[saveAs]} stays one tap away in Where to. Press and hold it there to change it.`} />
            ) : (
              idleDiscovery ? (
                <ScrollView
                  contentContainerStyle={styles.resultsContent}
                  alwaysBounceVertical={false}
                  alwaysBounceHorizontal={false}
                  overScrollMode="never"
                  keyboardShouldPersistTaps="handled"
                >
                  {discoveryHeader}
                </ScrollView>
              ) : <SearchState icon="navigate-outline" title="Where do you want to go?" copy="Search by place or address, or choose a nearby category above." />
            )
          ) : (
            <FlatList<PlaceResult | PlaceSuggestion>
              alwaysBounceVertical={false}
              alwaysBounceHorizontal={false}
              overScrollMode="auto"
              data={visibleResults}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.resultsContent}
              ListHeaderComponent={
                <>
                  <View style={styles.resultsHeader}>
                    <View style={styles.resultInfo}>
                      <View style={styles.resultsMeta}>
                        <Text style={styles.resultsEyebrow}>{activeCategory ? 'Nearby' : 'Search results'}</Text>
                        {visibleResults.length ? <Text style={styles.resultsCount}>{showUnconfirmed ? 'Unconfirmed' : `${visibleResults.length} ${visibleResults.length === 1 ? 'match' : 'matches'}`}</Text> : null}
                      </View>
                      <Text accessibilityRole="header" style={styles.resultsTitle}>{activeCategory ?? 'Places and addresses'}</Text>
                    </View>
                    {canShowResultsMap ? (
                      <Pressable accessibilityRole="button" style={styles.headerAction} accessibilityState={{ expanded: mapPreviewOpen }} onPress={() => setMapPreviewOpen((value) => !value)}>
                        <Text style={styles.clearRecent}>{mapPreviewOpen ? 'Hide map' : 'Show map'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {canShowResultsMap && mapPreviewOpen ? <ApplePlaceResultsMap places={visibleResults} /> : null}
                </>
              }
              ListEmptyComponent={
                loading ? (
                  <SearchState compact icon="search-outline" title="Searching…" copy={activeCategory ? "Looking for nearby places." : "Looking for places and addresses."} />
                ) : searchError ? (
                  <SearchState
                    compact
                    icon={searchError === 'network-error' ? 'cloud-offline-outline' : 'alert-circle-outline'}
                    title={searchFailureCopy(searchError).title}
                    copy={searchFailureCopy(searchError).copy}
                    actionLabel="Try again"
                    onAction={() => setRetryToken((current) => current + 1)}
                  />
                ) : activeCategory ? (
                  <SearchState
                    compact
                    icon="search-outline"
                    title={activeCategory === 'Petrol' ? 'No petrol stations nearby' : 'No nearby results'}
                    copy="Try searching for a specific place or a different area."
                    actionLabel="Search by name or address"
                    onAction={() => {
                      setFocusTypedSearch(true);
                      updateQuery('');
                    }}
                  />
                ) : isSearchQueryValid(query) ? (
                  <SearchState compact icon="search-outline" title="No matching places"
                    copy="Check the spelling, or try a nearby street or postcode."
                    actionLabel={unconfirmed.length ? 'Show unconfirmed Apple results' : undefined}
                    onAction={unconfirmed.length ? () => setShowUnconfirmed(true) : undefined} />
                ) : <SearchState compact icon="search-outline" title="Keep typing" copy="Enter at least two characters to search." />
              }
              renderItem={({ item }) => {
                const picking = pickingId === item.id;
                return (
                  <Pressable accessibilityRole="button"
                    style={({ pressed }) => [styles.resultRow, styles.searchResultCard, pressed && styles.resultRowPressed]}
                    onPress={() => { if (isPlaceResult(item)) choose(item); else void chooseSuggestion(item); }}
                    disabled={Boolean(pickingId)}
                    accessibilityState={{ busy: picking, disabled: Boolean(pickingId) && !picking }}
                    accessibilityLabel={`${item.name}${item.address ? `, ${item.address}` : ''}`}
                  >
                    <PlaceBadge kind={DISCOVERY_CATEGORIES.find((category) => category.label === activeCategory)?.badge ?? 'pin'} />
                    <View style={styles.resultInfo}>
                      <Text style={styles.resultName} numberOfLines={2}>{item.name}</Text>
                      {item.address ? <Text style={styles.resultAddress} numberOfLines={2}>{item.address}</Text> : null}
                    </View>
                    <View style={styles.resultTrailing}>
                      {picking ? <ActivityIndicator size="small" color={colors.accentInk} /> : null}
                      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                    </View>
                  </Pressable>
                );
              }}
            />
          )}

          <Text style={[styles.attribution, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>{Platform.OS === 'ios' ? 'Place data from Apple Maps' : 'Place data from Google Maps'}</Text>
        </KeyboardAvoidingView>
      </PlaceSearchPresentation>
    </>
  );
});

/** A full place (category search) rather than a suggestion still to look up. */
function isPlaceResult(item: PlaceResult | PlaceSuggestion): item is PlaceResult {
  return typeof (item as PlaceResult).lat === 'number';
}

function searchFailureCopy(failure: PlaceSearchFailure): { title: string; copy: string } {
  if (failure === 'rate-limited') {
    return { title: 'Search is busy', copy: 'The place service is receiving too many requests. Wait a moment and try again.' };
  }
  if (failure === 'network-error') {
    return { title: 'Can’t reach place search', copy: 'Check your connection and try again.' };
  }
  if (failure === 'unavailable') {
    return { title: 'Search unavailable', copy: 'Place search isn’t available right now. Try again later.' };
  }
  return { title: 'Place search failed', copy: 'Search isn’t working right now. Try again in a moment.' };
}

function SearchState({ icon, title, copy, compact = false, actionLabel, onAction }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  copy: string;
  compact?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}): React.JSX.Element {
  const { night, palette: colors } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  return (
    <View style={[styles.state, compact && styles.stateCompact]}>
      <View style={styles.stateIcon}><Ionicons name={icon} size={23} color={colors.textSecondary} /></View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateCopy}>{copy}</Text>
      {actionLabel && onAction ? (
        <Pressable
          style={({ pressed }) => [styles.stateAction, pressed && pressedFeedback]}
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
        >
          <Text style={styles.stateActionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
