import * as React from 'react';
import { render } from '@testing-library/react-native';
import { NavigationRouteOverlay } from '../../src/screens/NavigationRouteOverlay';

jest.mock('react-native-maps', () => ({ Polyline: jest.requireActual<typeof import('react-native')>('react-native').View }));

const route = [
  { latitude: 51.5, longitude: -0.1 },
  { latitude: 51.51, longitude: -0.094 },
  { latitude: 51.522, longitude: -0.088 },
];
const traffic = [
  { speed: 'slow' as const, coordinates: [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.094 }] },
  { speed: 'jam' as const, coordinates: [{ lat: 51.51, lon: -0.094 }, { lat: 51.522, lon: -0.088 }] },
];

test('iPhone traffic leaves a continuous blue centre across every slow and jam segment', async () => {
  const view = await render(<NavigationRouteOverlay coordinates={route} traffic={traffic} night={false} />);
  const layers = view.getAllByTestId(/^navigation-(?:traffic-line|route-centre|route-casing)$/);
  expect(layers.map(line => line.props.testID)).toEqual([
    'navigation-route-casing', 'navigation-traffic-line', 'navigation-traffic-line', 'navigation-route-centre',
  ]);
  const [casing, slow, jam, centre] = layers.map(line => line.props);
  expect([casing, slow, jam, centre].map(layer => layer!.mapKitRouteOrder)).toEqual([1, 2, 2, 3]);
  expect(centre!.coordinates).toBe(route);
  expect(casing!.coordinates).toBe(route);
  expect(centre!.strokeColor).toBe('#1A73E8');
  expect(slow!.coordinates).toEqual(route.slice(0, 2));
  expect(jam!.coordinates).toEqual(route.slice(1));
  for (const shoulder of [slow!, jam!]) {
    expect(shoulder.strokeWidth - centre!.strokeWidth).toBeGreaterThanOrEqual(6);
    const alpha = Number(shoulder.strokeColor.match(/, ([\d.]+)\)$/)?.[1]);
    expect(alpha).toBeGreaterThanOrEqual(0.3);
    expect(alpha).toBeLessThan(0.5); // An Apple native overlay re-add must not fully cover the blue.
  }
  expect(slow!.strokeColor).not.toEqual(jam!.strokeColor);
});

test('night palette and refreshed route retain separate traffic colors with no traffic geometry invented', async () => {
  const view = await render(<NavigationRouteOverlay coordinates={route} traffic={traffic} night={false} />);
  const dayCenter = view.getByTestId('navigation-route-centre').props.strokeColor;
  const dayColors = view.getAllByTestId('navigation-traffic-line').map(line => line.props.strokeColor);
  const rerouted = route.slice(1);
  await view.rerender(<NavigationRouteOverlay coordinates={rerouted} traffic={[traffic[1]!]} night />);
  expect(view.getByTestId('navigation-route-centre').props.coordinates).toBe(rerouted);
  expect(view.getByTestId('navigation-route-centre').props.strokeColor).not.toBe(dayCenter);
  expect(view.getByTestId('navigation-traffic-line').props.strokeColor).not.toBe(dayColors[1]);
  await view.rerender(<NavigationRouteOverlay coordinates={rerouted} traffic={[{ speed: 'slow', coordinates: [] }]} night />);
  expect(view.queryByTestId('navigation-traffic-line')).toBeNull();
  expect(view.getByTestId('navigation-route-centre').props.coordinates).toBe(rerouted);
});

test('traffic refreshes over a trimmed roundabout exit retain the native layer order', async () => {
  const view = await render(<NavigationRouteOverlay coordinates={route} traffic={[
    { speed: 'slow', coordinates: route.map(point => ({ lat: point.latitude, lon: point.longitude })) },
  ]} night={false} />);
  const exit = [{ latitude: 51.511, longitude: -0.093 }, route[2]!];
  const offset = exit.map(point => ({ lat: point.latitude + 0.00001, lon: point.longitude }));
  await view.rerender(<NavigationRouteOverlay coordinates={exit} traffic={[
    { speed: 'jam', coordinates: offset }, { speed: 'slow', coordinates: offset },
  ]} night />);
  const centre = view.getByTestId('navigation-route-centre').props;
  expect(centre.coordinates).toBe(exit);
  for (const { props } of view.getAllByTestId('navigation-traffic-line')) {
    expect(props.mapKitRouteOrder).toBeLessThan(centre.mapKitRouteOrder);
    expect(props.coordinates).toEqual(offset.map(point => ({ latitude: point.lat, longitude: point.lon })));
  }
});
