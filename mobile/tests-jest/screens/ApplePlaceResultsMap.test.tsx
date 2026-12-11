import * as React from 'react';
import { render, screen } from '@testing-library/react-native';
import { NavigationNightContext } from '../../src/navigationTone';
import { ApplePlaceResultsMap } from '../../src/screens/ApplePlaceResultsMap';

jest.mock('react-native-maps', () => {
  const actual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => actual.createElement(View, { ...props, testID: 'apple-map' }),
    Marker: (props: Record<string, unknown>) => actual.createElement(View, { ...props, testID: 'apple-pin' }),
  };
});

test('omits the preview if none of the suggestions has a point', async () => {
  await render(<ApplePlaceResultsMap places={[{ id: 'without-pin', name: 'London', address: '' }]} />);
  expect(screen.queryByTestId('apple-map')).toBeNull();
});

test('fits results and uses the native default provider without interactive gestures', async () => {
  await render(<ApplePlaceResultsMap places={[
    { id: 'here', name: 'Here', address: '', lat: 51.5, lon: -0.12, distanceMeters: 0 },
    { id: 'there', name: 'There', address: '', mapCoordinate: { lat: 51.52, lon: -0.08 } },
    { id: 'without-pin', name: 'No point', address: '' },
  ]} />);
  const map = screen.getByTestId('apple-map');
  expect(screen.getAllByTestId('apple-pin')).toHaveLength(2);
  expect(map.props.provider).toBeUndefined();
  expect(map.props.scrollEnabled).toBe(false);
  expect(map.props.zoomEnabled).toBe(false);
  expect(map.props.region.latitude).toBeCloseTo(51.51);
  expect(map.props.region.longitude).toBeCloseTo(-0.10);
});

test('avoids a world-spanning viewport when results cross the date line', async () => {
  await render(<ApplePlaceResultsMap places={[
    { id: 'east', name: 'East', address: '', mapCoordinate: { lat: 3, lon: 179.5 } },
    { id: 'west', name: 'West', address: '', mapCoordinate: { lat: 3, lon: -179.5 } },
  ]} />);
  expect(screen.getByTestId('apple-map').props.region).toEqual({
    latitude: 3, longitude: 179.5, latitudeDelta: 0.1, longitudeDelta: 0.1,
  });
});

test('one result uses a neighbourhood-scale camera centered on its pin', async () => {
  await render(<ApplePlaceResultsMap places={[{ id: 'fuel', name: 'Forecourt', address: '', lat: 51.5, lon: -0.12 }]} />);
  const map = screen.getByTestId('apple-map');
  expect(map.props.region).toBeUndefined();
  expect(map.props.camera).toEqual({
    center: { latitude: 51.5, longitude: -0.12 }, heading: 0, pitch: 0, altitude: 1200,
  });
});

test('keeps the results preview in step with map night mode without overriding normal appearance', async () => {
  const places = [{ id: 'fuel', name: 'Forecourt', address: '', lat: 51.5, lon: -0.12 }];
  const view = await render(<ApplePlaceResultsMap places={places} />);
  const map = () => screen.getByTestId('apple-map');
  expect(map().props.userInterfaceStyle).toBeUndefined();

  await view.rerender(<NavigationNightContext.Provider value>
    <ApplePlaceResultsMap places={places} />
  </NavigationNightContext.Provider>);
  expect(map().props.userInterfaceStyle).toBe('dark');

  await view.rerender(<NavigationNightContext.Provider value={false}>
    <ApplePlaceResultsMap places={places} />
  </NavigationNightContext.Provider>);
  expect(map().props.userInterfaceStyle).toBeUndefined();
});
