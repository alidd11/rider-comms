import * as React from 'react';
import { Marker } from 'react-native-maps';
import { RouteStopNumber } from './RouteStopList';
import type { NavigationStop } from './useInAppNavigation';

export function RouteStopPins({ stops, testIdPrefix = 'navigation-route-stop-pin' }: {
  stops: readonly (NavigationStop & { badge?: number | 'S' })[];
  testIdPrefix?: string;
}): React.JSX.Element {
  return (
    <>
      {stops.map((stop, index) => {
        const badge = stop.badge ?? index + 1;
        return (
          <Marker key={`route-stop-${stop.lat}:${stop.lon}-${badge}`}
            testID={`${testIdPrefix}-${badge}`}
            coordinate={{ latitude: stop.lat, longitude: stop.lon }}
            title={`${badge === 'S' ? 'Start' : `Stop ${badge}`}: ${stop.label}`}
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={11}
            tracksViewChanges={false}>
            <RouteStopNumber number={badge} />
          </Marker>
        );
      })}
    </>
  );
}
