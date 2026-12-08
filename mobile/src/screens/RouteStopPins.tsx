import * as React from 'react';
import { Marker } from 'react-native-maps';
import { RouteStopNumber } from './RouteStopList';
import type { NavigationStop } from './useInAppNavigation';

export function RouteStopPins({ stops }: { stops: readonly NavigationStop[] }): React.JSX.Element {
  return (
    <>
      {stops.map((stop, index) => (
        <Marker key={`route-stop-${stop.lat}:${stop.lon}-${index}`}
          testID={`navigation-route-stop-pin-${index + 1}`}
          coordinate={{ latitude: stop.lat, longitude: stop.lon }}
          title={`Stop ${index + 1}: ${stop.label}`}
          anchor={{ x: 0.5, y: 0.5 }}
          zIndex={11}
          tracksViewChanges={false}>
          <RouteStopNumber number={index + 1} />
        </Marker>
      ))}
    </>
  );
}
