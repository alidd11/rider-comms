// MapKit can reinsert a route overlay when its coordinates change, ignoring
// the polyline's zIndex. A map annotation stays above the updated overlays.
import * as React from 'react';
import { StyleSheet, View } from 'react-native';
import { Marker } from 'react-native-maps';
import { NavigationManeuverGlyph } from '../components/NavigationManeuverGlyph';
import { iphoneBannerManeuver, navigationManeuverKind } from '../navigationManeuver';

const TURN_MARKER_RANGE_METRES = 250;
const styles = StyleSheet.create({
  badge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#10232D',
    borderColor: '#FFFFFF',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export function NavigationTurnMarker({ step, distanceMeters, gpsUnavailable }: {
  step: { instruction: string; maneuver?: string; coordinates: ReadonlyArray<{ lat: number; lon: number }> } | null;
  distanceMeters: number;
  gpsUnavailable: boolean;
}): React.JSX.Element | null {
  if (gpsUnavailable || !step || !Number.isFinite(distanceMeters) ||
      distanceMeters < 0 || distanceMeters > TURN_MARKER_RANGE_METRES) return null;
  // Use the same conservative instruction cue as the iPhone banner. The
  // map must not contradict a text-only banner or show an ambiguous fork.
  const maneuver = iphoneBannerManeuver(step);
  if (!maneuver) return null;
  const kind = navigationManeuverKind(maneuver);
  // Unknown instructions, continuing straight and the destination do not
  // need a turn icon. The existing banner and destination pin cover them.
  if (kind === 'straight' || kind === 'arrive' || kind === 'ferry') return null;
  const junction = step.coordinates[0];
  if (!junction || !Number.isFinite(junction.lat) || !Number.isFinite(junction.lon) ||
      Math.abs(junction.lat) > 90 || Math.abs(junction.lon) > 180) return null;

  return (
    <Marker
      testID="navigation-map-turn"
      coordinate={{ latitude: junction.lat, longitude: junction.lon }}
      centerOffset={{ x: 0, y: -16 }}
      accessible={false}
    >
      <View style={styles.badge} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <NavigationManeuverGlyph maneuver={maneuver} size={22} color="#FFFFFF" />
      </View>
    </Marker>
  );
}
