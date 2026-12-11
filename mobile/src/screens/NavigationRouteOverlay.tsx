import * as React from 'react';
import { Polyline, type LatLng } from 'react-native-maps';

type TrafficSegment = { speed: 'slow' | 'jam'; coordinates: readonly { lat: number; lon: number }[] };
const palette = {
  day: { fill: '#1A73E8', casing: '#0B4FB3', slow: 'rgba(189, 88, 0, 0.38)', jam: 'rgba(175, 25, 30, 0.38)' },
  night: { fill: '#72B1FF', casing: '#174EAB', slow: 'rgba(255, 193, 53, 0.38)', jam: 'rgba(255, 107, 97, 0.38)' },
} as const;

/** Apple maps doesn't support Polyline zIndex and can move updated overlays
 * to the front. Traffic normally forms shoulders around the blue centre;
 * translucency keeps the centre legible even during a native reorder. */
export function NavigationRouteOverlay({ coordinates, traffic, night }: {
  coordinates: LatLng[];
  traffic: readonly TrafficSegment[];
  night: boolean;
}): React.JSX.Element {
  const colors = night ? palette.night : palette.day;
  const shoulders = React.useMemo(() => traffic.filter(({ coordinates }) => coordinates.length >= 2).map(stretch => ({
    speed: stretch.speed, coordinates: stretch.coordinates.map(({ lat, lon }) => ({ latitude: lat, longitude: lon })),
  })), [traffic]);
  return (
    <>
      <Polyline testID="navigation-route-casing" coordinates={coordinates} strokeColor={colors.casing}
        strokeWidth={13} lineCap="round" lineJoin="round" />
      {shoulders.map((stretch, index) => (
        <Polyline key={`navigation-traffic-${index}`} testID="navigation-traffic-line"
          coordinates={stretch.coordinates} strokeColor={colors[stretch.speed]}
          strokeWidth={17} lineCap="round" lineJoin="round" />
      ))}
      <Polyline testID="navigation-route-centre" coordinates={coordinates} strokeColor={colors.fill}
        strokeWidth={9} lineCap="round" lineJoin="round" />
    </>
  );
}
