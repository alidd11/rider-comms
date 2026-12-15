import * as React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { InAppNavigationRoute } from '../../src/api/directions';
import { RoutePreviewMapLabels } from '../../src/screens/RoutePreviewMapLabels';

jest.mock('react-native-maps', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Marker: (props: Record<string, unknown>) => createElement(View, props) };
});

const road = (durationSeconds: number, offset = 0): InAppNavigationRoute => ({
  durationSeconds,
  distanceMeters: 4500,
  steps: [],
  coordinates: [{ lat: 51.50 + offset, lon: -0.1 }, { lat: 51.52 + offset, lon: -0.11 }],
});

beforeEach(() => { jest.replaceProperty(Platform, 'OS', 'android'); });
afterEach(() => { jest.restoreAllMocks(); });

test('iPhone keeps the selected bubble as route selection changes even on shared geometry', async () => {
  Platform.OS = 'ios';
  const routes = [road(600), road(720), road(840)];
  const choose = jest.fn();
  const view = await render(<RoutePreviewMapLabels preview={{ routes, index: 0 }} locked={false} onChoose={choose} />);
  expect(screen.getByTestId('route-preview-time-0')).toHaveProp('accessibilityLabel', 'Selected route, 10 min');
  expect(screen.queryByTestId('route-preview-time-1')).toBeNull();
  expect(screen.queryByTestId('route-preview-time-2')).toBeNull();
  await view.rerender(<RoutePreviewMapLabels preview={{ routes, index: 2 }} locked={false} onChoose={choose} />);
  expect(screen.getByTestId('route-preview-time-2')).toHaveProp('accessibilityLabel', 'Selected route, 14 min');
  expect(screen.queryByTestId('route-preview-time-0')).toBeNull();
});

test('labels only provider routes and recalculates the comparison when selection changes', async () => {
  const choose = jest.fn();
  const routes = [road(600), road(780, 0.01)];
  const view = await render(<RoutePreviewMapLabels preview={{ routes, index: 0 }} locked={false} onChoose={choose} />);
  expect(screen.getByText('Selected')).toBeTruthy();
  expect(screen.getByTestId('route-preview-time-0')).toHaveProp('accessibilityLabel', 'Selected route, 10 min');
  const alternative = screen.getByRole('button', { name: 'Alternative route, 13 min, 3 min slower' });
  expect(screen.getByText('3 min slower')).toBeTruthy();
  await fireEvent.press(alternative);
  expect(choose).toHaveBeenCalledWith(1);
  await view.rerender(<RoutePreviewMapLabels preview={{ routes, index: 1 }} locked={false} onChoose={choose} />);
  expect(screen.getByText('3 min faster')).toBeTruthy();
  expect(screen.getByTestId('route-preview-time-1')).toHaveProp('accessibilityState', { selected: true, disabled: false });
  expect(screen.queryByText('3 min slower')).toBeNull();
});

test('never invents an alternative or a duration for a missing or undrawable estimate', async () => {
  const choose = jest.fn();
  const route = road(60);
  const view = await render(<RoutePreviewMapLabels preview={{ routes: [route], index: 0 }} locked={false} onChoose={choose} />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByTestId('route-preview-time-0')).not.toHaveProp('onPress');
  const routes = [road(Number.NaN), road(120), { ...road(150), coordinates: [] }, road(Infinity)];
  await view.rerender(<RoutePreviewMapLabels preview={{ routes, index: 0 }} locked={false} onChoose={choose} />);
  expect(screen.getAllByText('Time unavailable')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Alternative route, 2 min, comparison unavailable' })).toBeTruthy();
  expect(screen.queryByTestId('route-preview-time-2')).toBeNull();
  await view.rerender(<RoutePreviewMapLabels preview={{ routes: [route, road(0)], index: 0 }} locked={false} onChoose={choose} />);
  expect(screen.getByRole('button', { name: 'Alternative route, Time unavailable, comparison unavailable' })).toBeTruthy();
});

test('uses a neutral caption for sub-minute differences while locking selection during replanning or Ride Safe', async () => {
  const choose = jest.fn();
  await render(<RoutePreviewMapLabels preview={{ routes: [road(720), road(741)], index: 0 }} locked onChoose={choose} />);
  expect(screen.getByText('Similar time')).toBeTruthy();
  const alternative = screen.getByTestId('route-preview-time-1');
  expect(alternative).toHaveProp('accessibilityState', { selected: false, disabled: true });
  expect(alternative).not.toHaveProp('onPress');
  expect(screen.queryByRole('button')).toBeNull();
  expect(choose).not.toHaveBeenCalled();
});
