import * as React from 'react';
import { render } from '@testing-library/react-native';
import { NavigationTurnMarker } from '../../src/screens/NavigationTurnMarker';

jest.mock('react-native-maps', () => ({
  Marker: jest.requireActual<typeof import('react-native')>('react-native').View,
}));

const junction = { lat: 51.5001, lon: -0.116 };
const step = { maneuver: 'turn-left', coordinates: [junction, { lat: 51.5001, lon: -0.117 }] };

test('the turn cue is an annotation at the upcoming junction, offset above the rider line', async () => {
  const view = await render(<NavigationTurnMarker step={step} distanceMeters={250} gpsUnavailable={false} />);
  const marker = view.getByTestId('navigation-map-turn');
  expect(marker.props.coordinate).toEqual({ latitude: junction.lat, longitude: junction.lon });
  expect(marker.props.centerOffset).toEqual({ x: 0, y: -16 });
  expect(marker.props.accessible).toBe(false);
  await view.rerender(<NavigationTurnMarker step={{ ...step, maneuver: 'turn-right', coordinates: [step.coordinates[1]!] }} distanceMeters={20} gpsUnavailable={false} />);
  expect(view.getByTestId('navigation-map-turn').props.coordinate.longitude).toBe(-0.117);
});

test.each([
  [step, 251, false], [step, -1, false], [step, NaN, false], [step, 50, true], [null, 50, false],
  [{ ...step, maneuver: 'unknown' }, 50, false],
  [{ ...step, maneuver: 'arrive' }, 50, false],
  [{ ...step, maneuver: 'ferry' }, 50, false],
  [{ ...step, coordinates: [] }, 50, false],
  [{ ...step, coordinates: [{ lat: NaN, lon: 0 }] }, 50, false],
  [{ ...step, coordinates: [{ lat: 0, lon: NaN }] }, 50, false],
  [{ ...step, coordinates: [{ lat: 91, lon: 0 }] }, 50, false],
  [{ ...step, coordinates: [{ lat: 0, lon: -181 }] }, 50, false],
])('does not show a misleading annotation (%#)', async (input, distanceMeters, gpsUnavailable) => {
  const view = await render(<NavigationTurnMarker step={input} distanceMeters={distanceMeters} gpsUnavailable={gpsUnavailable} />);
  expect(view.queryByTestId('navigation-map-turn')).toBeNull();
});
