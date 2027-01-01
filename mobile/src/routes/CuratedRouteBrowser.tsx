import * as React from 'react';
import {
  Alert,
  Image,
  Linking,
  Modal,
  PixelRatio,
  Platform,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Polyline as SvgPolyline } from 'react-native-svg';
import MapView, { Marker, Polyline as MapPolyline } from 'react-native-maps';
import { useAuth } from '../auth/AuthContext';
import type { InAppNavigationRoute } from '../api/directions';
import { colors, MIN_TOUCH_TARGET, spacing, pressedFeedback, useConcreteThemeColors } from '../theme';
import { ROUTE_CARD_GAP, styles } from './CuratedRouteBrowser.styles';
import { COMPACT_MAP_SHEET_MIN_HEIGHT, mapSheetSurface, mapSheetTopInset } from '../screens/mapSheetSurface';
import { useSettings } from '../settings/SettingsContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { riderVehicleLabel } from '../riderPreferences';
import { RouteStopPins } from '../screens/RouteStopPins';
import {
  CURATED_ROUTES,
  externalScenicPreview,
  routeMatchesCategory,
  routeMatchesVehicle,
  ROAD_TYPE_LABELS,
  type CuratedRoute,
  type RouteCategory,
} from './curatedRoutes';
import {
  routeMatchesRideWindow,
  sortRoutesForDiscovery,
  type RideWindow,
  type RiderCoordinate,
} from './routeDiscovery';
import { VEHICLE_ROUTE_GUIDES } from './vehicleRouteGuides';
import { routeCardImageSource } from './routeCardAssets';
import { routeCardImageUri, routeHeroImageUri } from './routeImages';
import { hasUsableRoadPreview, roadPreviewDiffersFromReviewedDistance } from './routePreview';

async function openExternalUrl(url: string, failureMessage: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('Couldn’t open that link', failureMessage);
  }
}

function MetaItem({ icon, value, label }: { icon: keyof typeof Ionicons.glyphMap; value: string; label: string }) {
  return (
    <View style={styles.metaItem}>
      <Ionicons name={icon} size={17} color={colors.accentInk} />
      <View>
        <Text style={styles.metaValue}>{value}</Text>
        <Text style={styles.metaLabel}>{label}</Text>
      </View>
    </View>
  );
}

function routeTracePoints(route: CuratedRoute, width: number, height: number): string {
  const coordinates = [route.start, ...route.waypoints, route.end];
  const lats = coordinates.map((point) => point.lat);
  const lons = coordinates.map((point) => point.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const padding = 9;
  const drawableWidth = width - padding * 2;
  const drawableHeight = height - padding * 2;
  const latSpan = Math.max(maxLat - minLat, 0.0001);
  const lonSpan = Math.max(maxLon - minLon, 0.0001);

  return coordinates.map((point) => {
    const x = padding + ((point.lon - minLon) / lonSpan) * drawableWidth;
    const y = padding + (1 - (point.lat - minLat) / latSpan) * drawableHeight;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
}

function RouteTrace({ route, width = 132, height = 76 }: { route: CuratedRoute; width?: number; height?: number }) {
  const palette = useConcreteThemeColors();
  const points = routeTracePoints(route, width, height);
  const pointList = points.split(' ');
  const start = pointList[0]?.split(',').map(Number) ?? [9, height - 9];
  const end = pointList.at(-1)?.split(',').map(Number) ?? [width - 9, 9];

  return (
    <View style={[styles.routeTrace, { width, height }]}>
      <Svg width={width} height={height} accessibilityLabel={`Route shape for ${route.name}`}>
        <SvgPolyline points={points} fill="none" stroke={palette.accentInk} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
        <Circle cx={start[0]} cy={start[1]} r={4.5} fill={palette.textPrimary} />
        <Circle cx={end[0]} cy={end[1]} r={5.5} fill={palette.accentInk} />
      </Svg>
    </View>
  );
}

function RouteOverview({
  route,
  onClose,
  onGuideToStart,
  onNavigateFullRoute,
}: {
  route: CuratedRoute | null;
  onClose: () => void;
  onGuideToStart: (route: CuratedRoute) => void;
  onNavigateFullRoute: (route: CuratedRoute) => void;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const inPanel = Platform.OS === 'ios' && height >= COMPACT_MAP_SHEET_MIN_HEIGHT;
  const controlsTop = (inPanel ? 0 : insets.top) + spacing.sm;
  const { client } = useAuth();
  const { routeAvoidance: { highways, tolls, ferries } } = useSettings();
  const [roadPreview, setRoadPreview] = React.useState<InAppNavigationRoute | null>(null);
  const [previewStatus, setPreviewStatus] = React.useState<'loading' | 'ready' | 'unavailable'>('loading');
  const previewMapRef = React.useRef<MapView | null>(null);
  const [imageFailed, setImageFailed] = React.useState(false);
  const heroImageUri = route ? routeHeroImageUri(route.image.uri) : '';
  const [showHeroImage, setShowHeroImage] = React.useState(false);

  React.useEffect(() => {
    setImageFailed(false);
    setShowHeroImage(false);
    // heroImageUri is empty whenever there is no route.
    if (!heroImageUri) return undefined;

    let active = true;
    void Image.prefetch(heroImageUri)
      .then(() => { if (active) setShowHeroImage(true); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [route?.id, heroImageUri]);

  // Calculate on opening the detail only, never once per discovery card.
  // Do not update a closed modal if the provider responds after selection changes.
  React.useEffect(() => {
    let active = true;
    setRoadPreview(null);
    setPreviewStatus('loading');
    if (!route) return undefined;
    void client.getDrivingRoute(
      route.start,
      route.end,
      { highways, tolls, ferries },
      undefined,
      route.waypoints,
    ).then((result) => {
      if (!active) return;
      if (!hasUsableRoadPreview(result)) {
        setPreviewStatus('unavailable');
        return;
      }
      setRoadPreview(result);
      setPreviewStatus('ready');
    }).catch(() => {
      if (active) setPreviewStatus('unavailable');
    });
    return () => { active = false; };
  }, [client, route, highways, tolls, ferries]);

  if (!route) return null;

  const roadCoordinates = roadPreview?.coordinates.map(({ lat, lon }) => ({ latitude: lat, longitude: lon })) ?? [];
  const previewCoordinates = Platform.OS === 'ios' ? [
    ...roadCoordinates,
    ...[route.start, ...route.waypoints, route.end].map(({ lat, lon }) => ({ latitude: lat, longitude: lon })),
  ] : roadCoordinates;
  const distanceDiffers = roadPreview
    ? roadPreviewDiffersFromReviewedDistance(route.distanceMiles, roadPreview.distanceMeters)
    : false;
  const credit = `${route.image.author} · ${route.image.licenseName}`;
  const externalPreview = externalScenicPreview(Platform.OS, route);
  const roadEstimate = previewStatus === 'ready' && roadPreview && roadCoordinates.length >= 2
    ? { miles: Math.round(roadPreview.distanceMeters / 1609.344), minutes: Math.ceil(roadPreview.durationSeconds / 60) }
    : null;
  const vehicleCaution = route.vehicleSuitability.includes('van') ? route.safetyNotices[0] : undefined;
  const plannedStops = `${route.waypoints.length} planned ${route.waypoints.length === 1 ? 'stop' : 'stops'}`;


  return (
    <Modal
      visible
      animationType="slide"
      transparent={inPanel}
      presentationStyle={inPanel ? 'overFullScreen' : 'fullScreen'}
      onRequestClose={onClose}
    >
      <View
        testID="scenic-route-overview-panel"
        accessibilityViewIsModal
        style={[styles.overviewRoot, inPanel && [
          styles.overviewPanel, mapSheetSurface.shape, mapSheetSurface.fill,
          { marginTop: mapSheetTopInset(height, insets.top) },
        ]]}
      >
        <ScrollView
          alwaysBounceHorizontal={false}
          overScrollMode="auto"
          contentContainerStyle={[styles.overviewScroll, { paddingBottom: insets.bottom + spacing.xxl }]}
          contentInsetAdjustmentBehavior="never"
          alwaysBounceVertical={false}
          testID="scenic-route-overview-scroll"
        >
          <View style={styles.overviewHero}>
            {imageFailed ? (
              <View style={[styles.overviewImage, styles.overviewImageFallback]}>
                <MaterialCommunityIcons name="image-off-outline" size={34} color={colors.textMuted} />
              </View>
            ) : (
              <Image source={showHeroImage ? { uri: heroImageUri } : routeCardImageSource(route.id)} style={styles.overviewImage} resizeMode="cover" fadeDuration={0} accessibilityLabel={route.image.alt} onError={() => setImageFailed(true)} />
            )}
            <View style={styles.overviewShade} />
            <View testID="scenic-route-hero-copy" style={[styles.heroCopy, {
              paddingTop: controlsTop + MIN_TOUCH_TARGET,
              paddingLeft: insets.left + spacing.lg,
              paddingRight: insets.right + spacing.lg,
            }]}>
              <Text style={styles.heroRegion}>{route.region}</Text>
              <Text style={styles.heroTitle}>{route.name}</Text>
              <Text style={styles.heroRoad}>{route.road}</Text>
            </View>
          </View>

          <View style={[styles.overviewBody, {
            paddingLeft: insets.left + spacing.lg,
            paddingRight: insets.right + spacing.lg,
          }]}>
            <View style={styles.metaStrip}>
              <MetaItem icon="navigate-outline" value={`${roadEstimate?.miles ?? route.distanceMiles} mi`} label={roadEstimate ? "Route distance" : "Guide distance"} />
              <MetaItem icon="time-outline" value={`${roadEstimate?.minutes ?? route.estimatedDurationMinutes} min`} label={roadEstimate ? "Drive estimate" : "Guide time"} />
              <MetaItem icon="speedometer-outline" value={route.difficulty} label="Difficulty" />
            </View>

            {vehicleCaution ? (
              <View style={styles.noticeRow}>
                <Ionicons name="warning-outline" size={18} color={colors.warning} />
                <Text style={styles.noticeText}>{vehicleCaution}</Text>
              </View>
            ) : null}

            <Pressable
              style={({ pressed }) => [styles.primaryButton, pressed && pressedFeedback]}
              onPress={() => {
                onClose();
                onNavigateFullRoute(route);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Navigate the complete ${route.name} itinerary in Rider Comms`}
            >
              <Ionicons name="navigate" size={19} color={colors.accentText} />
              <Text style={styles.primaryButtonText}>Navigate full route</Text>
            </Pressable>
            <Text style={styles.estimateNote}>Through the start, {plannedStops} and the finish, in order.{vehicleCaution ? ' The marked points aren’t parking stops.' : ''}</Text>

            <View testID="curated-route-itinerary" style={styles.itinerary}>
              <Text style={styles.sectionTitle}>Route itinerary</Text>
              {[route.start, ...route.waypoints, route.end].map((point, index, points) => (
                <View key={`${index}-${point.lat}-${point.lon}`} style={styles.itineraryRow}>
                  <View style={styles.itineraryIndex}><Text style={styles.itineraryIndexText}>{index === 0 ? 'S' : index === points.length - 1 ? 'F' : index}</Text></View>
                  <View style={styles.itineraryCopy}>
                    <Text style={styles.itineraryLabel}>{point.label}</Text>
                    <Text style={styles.itineraryType}>{index === 0 ? 'Start' : index === points.length - 1 ? 'Finish' : `Stop ${index} of ${route.waypoints.length}`}</Text>
                  </View>
                </View>
              ))}
            </View>

            {previewStatus === 'ready' && roadPreview && roadCoordinates.length >= 2 ? (
              <View style={styles.roadPreviewPanel}>
                <Text style={styles.sectionTitle}>Road-following preview</Text>
                <View style={styles.roadPreviewMap} accessibilityLabel={`Map preview of ${route.name} following the calculated roads and planned stops`}>
                  <MapView
                    ref={previewMapRef}
                    style={styles.roadPreviewMapFill}
                    initialRegion={{
                      latitude: route.start.lat, longitude: route.start.lon,
                      latitudeDelta: 0.3, longitudeDelta: 0.3,
                    }}
                    scrollEnabled={false}
                    zoomEnabled={false}
                    rotateEnabled={false}
                    pitchEnabled={false}
                    toolbarEnabled={false}
                    onMapReady={() => previewMapRef.current?.fitToCoordinates(previewCoordinates, {
                      edgePadding: { top: 28, right: 28, bottom: 28, left: 28 },
                      animated: false,
                    })}
                  >
                    <MapPolyline coordinates={roadCoordinates} strokeColor="#4285F4" strokeWidth={5} />
                    {Platform.OS === 'ios' ? <RouteStopPins stops={route.waypoints} /> : null}
                    <Marker
                      coordinate={{ latitude: route.start.lat, longitude: route.start.lon }}
                      title={`Start: ${route.start.label}`}
                      pinColor={colors.accent}
                    />
                    <Marker
                      coordinate={{ latitude: route.end.lat, longitude: route.end.lon }}
                      title={`Finish: ${route.end.label}`}
                    />
                  </MapView>
                </View>
                <Text style={styles.previewInfo}>{plannedStops}</Text>
                {distanceDiffers ? (
                  <Text style={styles.previewWarning}>Calculated distance differs from the reviewed route. Check the roads before riding.</Text>
                ) : null}
                <Text style={styles.traceTextMuted}>Roads calculated through the planned stops. Traffic and road choices may change when navigation begins.</Text>
              </View>
            ) : (
              <View style={styles.tracePanel}>
                <View style={styles.traceCopy}>
                  <Text style={styles.sectionTitle}>Waypoint sketch</Text>
                  <Text style={styles.traceText}>{route.start.label} → {route.end.label}</Text>
                  <Text style={styles.traceTextMuted}>{route.waypoints.length ? `${route.waypoints.length} curated ${route.waypoints.length === 1 ? 'waypoint' : 'waypoints'}` : 'Direct route'}</Text>
                  <Text style={styles.traceTextMuted}>{previewStatus === 'loading' ? 'Calculating a road preview…' : 'Road preview unavailable. Illustration only.'}</Text>
                </View>
                <RouteTrace route={route} width={156} height={88} />
              </View>
            )}

            <Text style={styles.overviewDescription}>{route.description}</Text>
            <View style={styles.riderNote}>
              <MaterialCommunityIcons name="map-marker-path" size={22} color={colors.accentInk} />
              <Text style={styles.riderNoteText}>{route.riderNote}</Text>
            </View>

            <Text style={styles.sectionTitle}>Highlights</Text>
            <View style={styles.tagRow}>
              <View style={styles.highlightTag}><Text style={styles.highlightText}>{ROAD_TYPE_LABELS[route.roadType]}</Text></View>
              {route.highlights.map((highlight) => (
                <View key={highlight} style={styles.highlightTag}><Text style={styles.highlightText}>{highlight}</Text></View>
              ))}
            </View>

            <Text style={styles.sectionTitle}>Before you go</Text>
            <View style={styles.noticeList}>
              {route.safetyNotices.filter((notice) => notice !== vehicleCaution).map((notice) => (
                <View key={notice} style={styles.noticeRow}>
                  <Ionicons name="warning-outline" size={18} color={colors.warning} />
                  <Text style={styles.noticeText}>{notice}</Text>
                </View>
              ))}
            </View>

            <Pressable
              style={({ pressed }) => [styles.secondaryButton, pressed && pressedFeedback]}
              onPress={() => {
                onClose();
                onGuideToStart(route);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Navigate only to the start of ${route.name}`}
            >
              <Ionicons name="flag-outline" size={19} color={colors.textPrimary} />
              <Text style={styles.secondaryButtonText}>Directions to starting point</Text>
            </Pressable>
            {externalPreview && (
              <Pressable
                style={({ pressed }) => [styles.secondaryButton, pressed && pressedFeedback]}
                onPress={() => void openExternalUrl(externalPreview.url, 'Try opening your maps app manually.')}
                accessibilityRole="button"
                accessibilityLabel="Preview in Google Maps"
              >
                <MaterialCommunityIcons name="map-marker-path" size={19} color={colors.textPrimary} />
                <Text style={styles.secondaryButtonText}>Preview in Google Maps</Text>
              </Pressable>
            )}
            {!roadEstimate || externalPreview?.mayOmitWaypoints ? (
              <Text style={styles.estimateNote}>
                {!roadEstimate ? 'Guide times exclude stops and traffic.' : ''}
                {externalPreview?.mayOmitWaypoints ? ' This preview may omit some waypoints on mobile; confirm each stop before riding.' : ''}
              </Text>
            ) : null}

            <View style={styles.sourceBlock}>
              <Text style={styles.sectionTitle}>Sources & image rights</Text>
              <Text style={styles.sourceText}>Route information was reviewed {route.reviewedAt}. Conditions and suitability can change.</Text>
              <Pressable accessibilityRole="link" onPress={() => void openExternalUrl(route.routeSourceUrl, 'The route source is temporarily unavailable.')}>
                <Text style={styles.sourceLink}>Read route source</Text>
              </Pressable>
              <Pressable accessibilityRole="link" onPress={() => void openExternalUrl(route.conditionsUrl, 'Check current conditions in a browser before riding.')}>
                <Text style={styles.sourceLink}>Check current road conditions</Text>
              </Pressable>
              <Pressable accessibilityRole="link" onPress={() => void openExternalUrl(route.image.sourceUrl, 'The image source is temporarily unavailable.')}>
                <Text style={styles.creditLink}>Photo: {credit}. Displayed with responsive cropping; source and licence.</Text>
              </Pressable>
              <Pressable accessibilityRole="link" onPress={() => void openExternalUrl(route.image.licenseUrl, 'The Creative Commons licence is temporarily unavailable.')}>
                <Text style={styles.sourceLink}>View image licence</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close route overview"
          onPress={onClose}
          style={({ pressed }) => [styles.closeButton, { top: controlsTop, right: insets.right + spacing.md }, pressed && pressedFeedback]}
        >
          <Ionicons name="close" size={22} color="#FFFFFF" />
        </Pressable>
      </View>
    </Modal>
  );
}

function CuratedRouteCard({
  route,
  width,
  fullWidth,
  index,
  onPress,
}: {
  route: CuratedRoute;
  width: number;
  fullWidth: boolean;
  index: number;
  onPress: () => void;
}) {
  const [imageFailed, setImageFailed] = React.useState(false);
  const [highResolutionReady, setHighResolutionReady] = React.useState(false);
  const highResolutionUri = React.useMemo(
    () => routeCardImageUri(route.image.uri, width, PixelRatio.get()),
    [route.image.uri, width],
  );

  React.useEffect(() => {
    let active = true;
    setHighResolutionReady(false);
    const timer = setTimeout(() => {
      void Image.prefetch(highResolutionUri)
        .then((loaded) => {
          if (active && loaded !== false) setHighResolutionReady(true);
        })
        .catch(() => undefined);
    }, Math.min(index, 12) * 90);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [highResolutionUri, index]);

  const showFallback = imageFailed && !highResolutionReady;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${route.name} route overview`}
      accessibilityHint={`${route.region}. ${route.distanceMiles} miles, guide time ${route.estimatedDurationMinutes} minutes. ${route.difficulty}.`}
      onPress={onPress}
      style={({ pressed }) => [styles.curatedCard, { width: fullWidth ? '100%' : width }, pressed && styles.cardPressed]}
    >
      {showFallback ? (
        <View testID="scenic-route-photo-fallback" style={styles.cardPhotoUnavailable}>
          <MaterialCommunityIcons name="image-off-outline" size={18} color={colors.textMuted} accessible={false} />
          <Text style={styles.cardFallbackLabel}>Photo unavailable</Text>
        </View>
      ) : (
        <View style={styles.cardMedia}>
          <Image
            source={highResolutionReady ? { uri: highResolutionUri } : routeCardImageSource(route.id)}
            style={styles.cardImage}
            resizeMode="cover"
            fadeDuration={0}
            accessibilityLabel={route.image.alt}
            onError={() => {
              if (highResolutionReady) setHighResolutionReady(false);
              else setImageFailed(true);
            }}
          />
          <View style={styles.cardImageShade} />
        </View>
      )}
      <View style={styles.cardBody}>
        <View style={styles.cardTitleRow}>
          <Text style={styles.cardTitle}>{route.name}</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} accessible={false} />
        </View>
        <Text style={styles.cardRegion}>{route.region}</Text>
        <View style={styles.cardStats}>
          <CardStat icon="navigate-outline" value={`${route.distanceMiles} mi`} />
          <CardStat icon="speedometer-outline" value={route.difficulty[0].toUpperCase() + route.difficulty.slice(1)} />
          <CardStat icon="time-outline" value={`${route.estimatedDurationMinutes} min`} />
        </View>
      </View>
    </Pressable>
  );
}


type VehicleGuide = (typeof VEHICLE_ROUTE_GUIDES)[number];

function CardStat({ icon, value }: { icon: keyof typeof Ionicons.glyphMap; value: string }) {
  return (
    <View style={styles.cardStatItem}>
      <Ionicons name={icon} size={14} color={colors.accentInk} accessible={false} />
      <Text style={styles.cardStat}>{value}</Text>
    </View>
  );
}

function GuideMetric({ icon, label, value, stack }: {
  icon: keyof typeof Ionicons.glyphMap; label: string; value: string; stack: boolean;
}) {
  return (
    <View style={[styles.guideMetric, stack && styles.guideMetricStack]}>
      <Ionicons name={icon} size={19} color={colors.accentInk} accessible={false} />
      <View style={styles.guideMetricCopy}>
        <Text style={styles.guideMetricLabel}>{label}</Text>
        <Text style={styles.guideMetricValue}>{value}</Text>
      </View>
    </View>
  );
}

function GuideLink({ label, icon, onPress }: {
  label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label}
      style={({ pressed }) => [styles.vehicleGuideLink, pressed && pressedFeedback]} onPress={onPress}>
      <Ionicons name={icon} size={19} color={colors.accentInk} accessible={false} />
      <Text style={styles.guideLinkText}>{label}</Text>
      <Ionicons name="open-outline" size={17} color={colors.accentInk} accessible={false} />
    </Pressable>
  );
}

function GuideContents({ guide, ios }: { guide: VehicleGuide; ios: boolean }) {
  const { width, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const stackMetrics = width - insets.left - insets.right < 360 || fontScale > 1.35;
  return (
    <>
      <View testID="scenic-guide-summary" style={styles.guideSummary}>
        <Text style={styles.guideBadge}>{ios ? 'Guide only' : 'Route guide only'}</Text>
        <Text accessibilityRole="header" style={styles.guideTitle}>{guide.name}</Text>
        <Text style={styles.guideRoad}>{guide.region} · {guide.road}</Text>
        <View testID="scenic-guide-metrics" style={[styles.guideMetrics, stackMetrics && styles.guideMetricsStack]}>
          <GuideMetric icon="navigate-outline" label="Guide distance" value={`${guide.distanceMiles} mi`} stack={stackMetrics} />
          <GuideMetric icon="time-outline" label="Guide time" value={`About ${guide.estimatedDurationMinutes} min`} stack={stackMetrics} />
        </View>
      </View>
      <View testID="scenic-guide-limitation" style={styles.guideLimitation}>
        <Ionicons name="information-circle-outline" size={21} color={colors.accentInk} accessible={false} />
        <Text style={styles.guideLimitationText}>Turn-by-turn directions aren’t available for this guide.</Text>
      </View>
      <View style={styles.guideSection}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>About this route</Text>
        <Text style={styles.guideDetailCopy}>{guide.description}</Text>
      </View>
      <View style={styles.guideSection}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Road guidance</Text>
        <View style={styles.guideCaution}>
          <Ionicons name="warning-outline" size={19} color={colors.warning} accessible={false} />
          <Text style={styles.noticeText}>{guide.accessNote}</Text>
        </View>
      </View>
      <View style={styles.guideSection}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Official information</Text>
        <GuideLink label="Read official route guide" icon="book-outline"
          onPress={() => void openExternalUrl(guide.routeSourceUrl, 'Try opening the guide again when you have a connection.')} />
        <GuideLink label="Check route conditions" icon="alert-circle-outline"
          onPress={() => void openExternalUrl(guide.conditionsUrl, 'Try checking conditions again when you have a connection.')} />
      </View>
    </>
  );
}

function GuideDetails({ guide, onClose }: { guide: VehicleGuide; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const gutter = width - insets.left - insets.right < 360 ? spacing.md : spacing.lg;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View accessibilityViewIsModal style={[styles.overviewRoot, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
        <ScreenHeader title="Route guide" onBack={onClose} backLabel="Close route guide" style={[styles.guideHeader, { paddingHorizontal: gutter }]} />
        <ScrollView
          testID="scenic-guide-scroll"
          alwaysBounceHorizontal={false}
          alwaysBounceVertical={false}
          overScrollMode="never"
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={[styles.guideScrollContent, { paddingHorizontal: gutter, paddingBottom: insets.bottom + spacing.lg }]}
        >
          <GuideContents guide={guide} ios />
        </ScrollView>
      </View>
    </Modal>
  );
}

function routeDiscoveryText(route: Pick<CuratedRoute, 'name' | 'region' | 'road' | 'description'>
  & Partial<Pick<CuratedRoute, 'riderNote' | 'highlights'>>): string {
  return [route.name, route.region, route.road, route.description, route.riderNote, ...(route.highlights ?? [])].join(' ').toLocaleLowerCase();
}

export function CuratedRouteBrowser({
  rideWindow,
  riderLocation,
  category,
  query,
  onChangeVehicle,
  onGuideToStart,
  onNavigateFullRoute,
}: {
  rideWindow: RideWindow;
  riderLocation: RiderCoordinate | null;
  category: RouteCategory;
  query: string;
  onChangeVehicle?: () => void;
  onGuideToStart: (route: CuratedRoute) => void;
  onNavigateFullRoute: (route: CuratedRoute) => void;
}) {
  const { width: viewportWidth, fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = React.useState(0);
  const ios = Platform.OS === 'ios';
  const [selectedGuide, setSelectedGuide] = React.useState<VehicleGuide | null>(null);
  const [selectedRoute, setSelectedRoute] = React.useState<CuratedRoute | null>(null);
  // Settings → Vehicle details: only routes that suit what the rider rides.
  const { riderVehicleEligibility, riderVehicle } = useSettings();
  // A vehicle change invalidates an open detail, even if Settings is changed
  // while the browser is mounted. Never retain a navigable overview for a
  // previously selected vehicle or reopen it when that vehicle is reselected.
  React.useEffect(() => {
    setSelectedRoute(null);
    setSelectedGuide(null);
  }, [riderVehicle, riderVehicleEligibility]);
  const activeRoute = selectedRoute && riderVehicleEligibility !== null
    && routeMatchesVehicle(selectedRoute, riderVehicleEligibility) ? selectedRoute : null;
  const vehicleLabel = ios ? riderVehicleLabel(riderVehicle, 'ios') : '';
  const vehicleGuide = VEHICLE_ROUTE_GUIDES.find((guide) => guide.vehicle === riderVehicle);
  const matchingGuide = vehicleGuide && routeMatchesRideWindow(vehicleGuide, rideWindow)
    && routeMatchesCategory(vehicleGuide, category) && routeDiscoveryText(vehicleGuide).includes(query.trim().toLocaleLowerCase())
    ? vehicleGuide : null;
  const routes = React.useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return sortRoutesForDiscovery(CURATED_ROUTES, rideWindow, category === 'near' ? riderLocation : null)
      .filter((route) => riderVehicleEligibility !== null && routeMatchesVehicle(route, riderVehicleEligibility))
      .filter((route) => routeMatchesCategory(route, category))
      .filter((route) => !normalizedQuery || routeDiscoveryText(route).includes(normalizedQuery));
  }, [category, query, rideWindow, riderLocation, riderVehicleEligibility]);
  // The outer screen owns the safe areas; measure its available width
  // instead of estimating gutters from the physical viewport.
  const twoColumns = gridWidth >= 620 && (fontScale ?? 1) <= 1.35;
  const cardWidth = twoColumns ? Math.floor((gridWidth - ROUTE_CARD_GAP) / 2)
    : gridWidth || Math.min(viewportWidth, 760);

  return (
    <>
      {ios && (vehicleLabel || category === 'near') ? (
        <View testID="scenic-vehicle-context" style={styles.discoveryContext}>
          {vehicleLabel ? (
            <View style={styles.vehicleRow}>
              <View style={styles.vehicleLabelCopy}>
                <Text style={styles.cardTitle}>Vehicle · {vehicleLabel}</Text>
              </View>
              {onChangeVehicle ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Change vehicle" accessibilityHint="Opens vehicle details in Settings" onPress={onChangeVehicle}
                  style={({ pressed }) => [styles.changeVehicle, pressed && pressedFeedback]}>
                  <Text style={styles.changeVehicleText}>Change</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.accentInk} accessible={false} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {vehicleGuide && riderVehicleEligibility === null ? (
            <Text style={styles.guideDetailCopy}>This vehicle has a guide. Turn-by-turn directions require a reviewed itinerary.</Text>
          ) : null}
          {category === 'near' ? (
            <Text style={styles.guideDetailCopy}>
              Near me sorts eligible routes by straight-line distance to the start, with no distance limit.{vehicleGuide ? ' Guides stay listed.' : ''}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View testID="scenic-route-card-grid" style={styles.cardGrid} onLayout={event => setGridWidth(event.nativeEvent.layout.width)}>
        {routes.map((route, index) => (
          <CuratedRouteCard key={route.id} route={route} width={cardWidth} fullWidth={!twoColumns} index={index} onPress={() => setSelectedRoute(route)} />
        ))}
        {ios && matchingGuide ? (
          <Pressable testID="scenic-vehicle-guide-card" accessibilityRole="button" accessibilityLabel={`View ${matchingGuide.name} guide`}
            accessibilityHint={`Guide only. ${matchingGuide.region}. ${matchingGuide.distanceMiles} miles, about ${matchingGuide.estimatedDurationMinutes} minutes.`}
            onPress={() => setSelectedGuide(matchingGuide)}
            style={({ pressed }) => [styles.curatedCard, { width: twoColumns ? cardWidth : '100%' }, pressed && styles.cardPressed]}>
            <View style={styles.cardBody}>
              <View style={styles.guideCardTop}>
                <View style={styles.guideCardGlyph}>
                  <Ionicons name="book-outline" size={21} color={colors.accentInk} accessible={false} />
                </View>
                <View style={styles.vehicleLabelCopy}><Text style={styles.guideBadge}>Guide only</Text></View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} accessible={false} />
              </View>
              <Text style={styles.cardTitle}>{matchingGuide.name}</Text>
              <Text style={styles.cardRegion}>{matchingGuide.region} · {matchingGuide.road}</Text>
              <View style={styles.cardStats}>
                <CardStat icon="navigate-outline" value={`${matchingGuide.distanceMiles} mi`} />
                <CardStat icon="time-outline" value={`About ${matchingGuide.estimatedDurationMinutes} min`} />
              </View>
            </View>
          </Pressable>
        ) : null}
      </View>
      {!ios && matchingGuide ? <View style={styles.vehicleGuide}><GuideContents guide={matchingGuide} ios={false} /></View> : null}
      {ios && selectedGuide && selectedGuide === matchingGuide ? (
        <GuideDetails guide={selectedGuide} onClose={() => setSelectedGuide(null)} />
      ) : null}
      {routes.length === 0 && !matchingGuide ? (
        <View style={styles.emptyState}>
          <MaterialCommunityIcons name="routes" size={28} color={colors.textMuted} />
          {/* A vehicle no reviewed route suits yet (such as a pedal bike) gets
              its own message: no filter change would help. */}
          {vehicleGuide || CURATED_ROUTES.some((route) => riderVehicleEligibility !== null && routeMatchesVehicle(route, riderVehicleEligibility)) ? (
            <>
              <Text style={styles.emptyTitle}>No curated rides match</Text>
              <Text style={styles.emptyCopy}>{ios && vehicleGuide && riderVehicleEligibility === null
                ? 'Try All or clear your filters to find the guide for this vehicle.'
                : 'Try another category, duration or search. Rider Comms only shows routes we have actually reviewed.'}</Text>
            </>
          ) : (
            <>
              <Text style={styles.emptyTitle}>No reviewed routes for your vehicle yet</Text>
              <Text style={styles.emptyCopy}>We only list a route for a vehicle once we’ve checked it suits it. You can change your vehicle in Settings → Vehicle details.</Text>
            </>
          )}
        </View>
      ) : null}
      <RouteOverview
        key={activeRoute?.id ?? 'closed'}
        route={activeRoute}
        onClose={() => setSelectedRoute(null)}
        onGuideToStart={onGuideToStart}
        onNavigateFullRoute={onNavigateFullRoute}
      />
    </>
  );
}

