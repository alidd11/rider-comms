import React from 'react';
import { StyleSheet } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { NavigationNightContext } from '../navigationTone';
import type { PlaceResult, PlaceSuggestion } from '../api/places';

export function ApplePlaceResultsMap({ places }: { places: readonly (PlaceResult | PlaceSuggestion)[] }) {
  const mapNight = React.useContext(NavigationNightContext);
  const pins = places.flatMap((place) => {
    const point = 'lat' in place ? place : place.mapCoordinate;
    return point ? [{ id: place.id, latitude: point.lat, longitude: point.lon }] : [];
  });
  const first = pins[0];
  if (!first) return null;
  const lat = pins.map((pin) => pin.latitude);
  const lon = pins.map((pin) => pin.longitude);
  const south = Math.min(...lat), north = Math.max(...lat);
  const west = Math.min(...lon), east = Math.max(...lon);
  const region = east - west > 180
    ? { latitude: first.latitude, longitude: first.longitude, latitudeDelta: 0.1, longitudeDelta: 0.1 }
    : {
        latitude: (south + north) / 2, longitude: (west + east) / 2,
        latitudeDelta: Math.max(0.008, (north - south) * 1.4),
        longitudeDelta: Math.max(0.008, (east - west) * 1.4),
      };
  // MapKit can zoom the compact preview far out when fitting a zero-area
  // bounds. A single pin should show its immediate neighbourhood.
  const singleCamera = pins.length === 1
    ? { center: { latitude: first.latitude, longitude: first.longitude }, heading: 0, pitch: 0, altitude: 1200 }
    : undefined;
  const viewport = singleCamera ? { camera: singleCamera, initialCamera: singleCamera } : { region };
  // iOS react-native-maps uses Apple MapKit when a provider is not supplied.
  return (
    <MapView key={singleCamera ? 'single' : 'multiple'} style={styles.map} {...viewport} scrollEnabled={false} zoomEnabled={false}
      userInterfaceStyle={mapNight ? 'dark' : undefined} pitchEnabled={false} rotateEnabled={false} accessibilityLabel="Apple map of search results">
      {pins.map(({ id, latitude, longitude }) => <Marker key={id} coordinate={{ latitude, longitude }} />)}
    </MapView>
  );
}
const styles = StyleSheet.create({ map: { height: 128, marginTop: 6, marginBottom: 8 } });
