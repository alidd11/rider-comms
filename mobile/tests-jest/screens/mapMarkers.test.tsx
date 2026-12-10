import * as React from 'react';
import { Platform, View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AVATAR_PRESETS, type HazardReport } from '@rider-comms/shared';
import { makeNavigationPuckGlide } from '../../src/navigationPuckGlide';
import {
  HazardMarker,
  NavigationPuckMarker,
  SmoothRideMemberMarker,
  SmoothSelfMarker,
  bearingDegrees,
  riderMapLabel,
  riderPuckScale,
} from '../../src/screens/mapMarkers';

const mockAnimateMarkerToCoordinate = jest.fn();

jest.mock('react-native-maps', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View: RNView } = jest.requireActual<typeof import('react-native')>('react-native');
  const Marker = ReactActual.forwardRef((props: Record<string, unknown>, ref) => {
    ReactActual.useImperativeHandle(ref, () => ({ animateMarkerToCoordinate: mockAnimateMarkerToCoordinate }));
    return ReactActual.createElement(RNView, { ...props, testID: (props.testID as string | undefined) ?? 'marker' });
  });
  return { __esModule: true, default: RNView, Marker };
});

const HERE = { lat: 51.5, lon: -0.1 };
const AHEAD = { lat: 51.5002, lon: -0.1 };

function drawing(view: Awaited<ReturnType<typeof render>>): string {
  // Map artwork is decorative (hidden from screen readers); toJSON takes this
  // option at runtime though its published type omits it.
  const toJSON = view.toJSON as (options: { includeHiddenElements: boolean }) => unknown;
  return JSON.stringify(toJSON({ includeHiddenElements: true }));
}

function puck(coneDegrees: number | null, scale = 1) {
  return (
    <NavigationPuckMarker
      now={HERE}
      target={AHEAD}
      glideMs={1000}
      coneDegrees={coneDegrees}
      avatarId="ember"
      displayName="Sam"
      description="Your location"
      scale={scale}
    />
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  mockAnimateMarkerToCoordinate.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('the navigation puck glides ahead and points its cone the way the rider travels', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const view = await render(puck(40));
  expect(mockAnimateMarkerToCoordinate).toHaveBeenCalledWith({ latitude: AHEAD.lat, longitude: AHEAD.lon }, 1000);
  expect(drawing(view)).toContain('navigation-puck-cone');
  // Turning the cone redraws the marker bitmap briefly, then stops tracking.
  expect(view.getByTestId('marker').props.tracksViewChanges).toBe(true);
  await act(async () => { jest.advanceTimersByTime(300); });
  expect(view.getByTestId('marker').props.tracksViewChanges).toBe(false);
  await view.rerender(puck(90));
  expect(view.getByTestId('marker').props.tracksViewChanges).toBe(true);
});

test('iOS immediately retargets the puck on a new fix without a queued native glide', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const draw = (now: typeof HERE, target: typeof HERE, reduceMotion = false) => (
    <NavigationPuckMarker now={now} target={target} glideMs={1000} coneDegrees={null}
      avatarId="ember" displayName="Sam" description="Your location" reduceMotion={reduceMotion} />
  );
  const next = { lat: 51.5003, lon: -0.1 };
  const later = { lat: 51.5005, lon: -0.1 };
  const view = await render(draw(HERE, AHEAD));
  const coordinate = () => view.getByTestId('marker').props.coordinate;
  expect(coordinate()).toEqual({ latitude: HERE.lat, longitude: HERE.lon });
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(coordinate().latitude).toBeCloseTo(51.5001, 6);
  await view.rerender(draw({ ...HERE }, { ...AHEAD }));
  await act(async () => { jest.advanceTimersByTime(250); });
  expect(coordinate().latitude).toBeCloseTo(51.50015, 7);
  await view.rerender(draw(next, later));
  expect(coordinate()).toEqual({ latitude: next.lat, longitude: next.lon });
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(coordinate().latitude).toBeCloseTo(later.lat, 7);
  await view.rerender(draw(later, next, true));
  await act(async () => { jest.advanceTimersByTime(1500); });
  expect(coordinate()).toEqual({ latitude: later.lat, longitude: later.lon });
  expect(mockAnimateMarkerToCoordinate).not.toHaveBeenCalled();
});

test('iPhone draws on an L-shaped route at the midpoint, rather than across the corner', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const end = { lat: AHEAD.lat, lon: AHEAD.lon + 0.0003 };
  const routeGlide = makeNavigationPuckGlide({
    points: [HERE, AHEAD, end], cumulative: [0, 20, 40], totalMeters: 40,
  }, 0, 40);
  const view = await render(<NavigationPuckMarker now={HERE} target={end} glideMs={1000} routeGlide={routeGlide}
    coneDegrees={null} avatarId="ember" displayName="Sam" description="Your location" />);
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(view.getByTestId('marker').props.coordinate).toEqual({ latitude: AHEAD.lat, longitude: AHEAD.lon });
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(view.getByTestId('marker').props.coordinate).toEqual({ latitude: end.lat, longitude: end.lon });
});

test('the iPhone puck keeps a compact high contrast location ring centred without a heading', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const view = await render(puck(null));
  const ring = view.getByTestId('navigation-puck-location-ring', { includeHiddenElements: true });
  expect(ring).toHaveStyle({ width: 42, height: 42, borderColor: '#F2FBFF' });
  expect(view.getByTestId('marker').props.anchor).toEqual({ x: 0.5, y: 0.5 });
  expect(view.getByTestId('marker').props.title).toBeUndefined();
  expect(view.getByTestId('marker').props.description).toBeUndefined();
  expect(view.getByTestId('marker').props.accessibilityLabel).toBe('Your location');
  expect(drawing(view)).not.toContain('navigation-puck-cone');
});

test('the navigation puck hides its cone when the direction is unknown', async () => {
  const view = await render(puck(null));
  expect(drawing(view)).not.toContain('navigation-puck-cone');
});

test('the iOS browse-map self marker displays the latest fix without the peer glide', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const self = (location: typeof HERE) => (
    <SmoothSelfMarker location={location} avatarId="ember" displayName="Sam" shareRideLocation={false} status="none" />
  );
  const view = await render(self(HERE));
  expect(view.getByTestId('marker').props.coordinate).toEqual({ latitude: HERE.lat, longitude: HERE.lon });
  expect(view.getByTestId('marker').props.title).toBeUndefined();
  expect(view.getByTestId('marker').props.description).toBeUndefined();
  expect(view.getByTestId('marker').props.accessibilityLabel).toBe('Your location');
  await view.rerender(self(AHEAD));
  expect(view.getByTestId('marker').props.coordinate).toEqual({ latitude: AHEAD.lat, longitude: AHEAD.lon });
  expect(mockAnimateMarkerToCoordinate).not.toHaveBeenCalled();
});

test('only a parked iOS browsing puck invokes its card handler and never adds native callout text', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const show = jest.fn();
  const draw = (onPress?: () => void) => <SmoothSelfMarker location={HERE} avatarId="ember" displayName="Sam"
    shareRideLocation={false} status="none" approximate selected={Boolean(onPress)} onPress={onPress} />;
  const view = await render(draw(show));
  expect(view.getByTestId('marker').props.tappable).toBe(true);
  expect(view.getByTestId('marker').props.title).toBeUndefined();
  expect(view.getByTestId('marker').props.description).toBeUndefined();
  await fireEvent.press(view.getByRole('button', { name: 'Your approximate location' }));
  expect(show).toHaveBeenCalledTimes(1);
  await view.rerender(draw());
  expect(view.getByTestId('marker').props.tappable).toBe(false);
  expect(view.getByTestId('marker').props.onPress).toBeUndefined();
  expect(view.queryByRole('button')).toBeNull();
  jest.replaceProperty(Platform, 'OS', 'android');
  await view.rerender(draw(show));
  expect(view.getByTestId('marker').props).toMatchObject({ title: 'Sam' });
  expect(view.getByTestId('marker').props.onPress).toBeUndefined();
  platform.restore();
});

test('Android self and ride-member markers glide to each new fix, not on first draw', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const self = await render(
    <SmoothSelfMarker location={HERE} avatarId="ember" displayName="Sam" shareRideLocation={false} status="none" />,
  );
  expect(mockAnimateMarkerToCoordinate).not.toHaveBeenCalled();
  await self.rerender(
    <SmoothSelfMarker location={AHEAD} avatarId="ember" displayName="" shareRideLocation status="online" />,
  );
  expect(mockAnimateMarkerToCoordinate).toHaveBeenCalledWith({ latitude: AHEAD.lat, longitude: AHEAD.lon }, expect.any(Number));
  expect(self.getByTestId('marker').props.title).toBe('Your location');

  mockAnimateMarkerToCoordinate.mockClear();
  const member = await render(<SmoothRideMemberMarker location={HERE} avatarId="ember" displayName="Alex Rider" status="online" />);
  expect(mockAnimateMarkerToCoordinate).not.toHaveBeenCalled();
  expect(member.getByText('Alex')).toBeTruthy();
  await member.rerender(<SmoothRideMemberMarker location={AHEAD} avatarId="ember" displayName="Alex Rider" status="stale" lastSeen="3 min ago" />);
  expect(mockAnimateMarkerToCoordinate).toHaveBeenCalledTimes(1);
  // Updates stopped: the label and callout say when they were last seen.
  expect(member.getByText(/Alex.*· 3 min ago/)).toBeTruthy();
  expect(member.getByTestId('marker').props.description).toBe('Last seen 3 min ago');
});

test('a ride member on a low battery says so on their marker', async () => {
  const member = await render(<SmoothRideMemberMarker location={HERE} avatarId="ember" displayName="Alex Rider" status="online" batteryLow />);
  expect(member.getByText(/Alex.*· low battery/)).toBeTruthy();
  expect(member.getByTestId('marker').props.description).toBe('Private ride member · live location · low battery');
});

test('every avatar draws as a ride-member marker', async () => {
  const view = await render(
    <View>
      {AVATAR_PRESETS.map((preset) => (
        <SmoothRideMemberMarker key={preset.id} location={HERE} avatarId={preset.id} displayName={preset.label} status="online" />
      ))}
    </View>,
  );
  expect(drawing(view).match(/"type":"RNSVGSvgView"/g)).toHaveLength(AVATAR_PRESETS.length);
});

test('hazard markers grow and stay redrawn while selected', async () => {
  const hazard = { id: 'h1', type: 'camera', lat: HERE.lat, lon: HERE.lon } as HazardReport;
  const onPress = jest.fn();
  const view = await render(<HazardMarker hazard={hazard} selected={false} onPress={onPress} />);
  expect(view.getByTestId('marker').props.tracksViewChanges).toBe(false);
  await view.rerender(<HazardMarker hazard={hazard} selected onPress={onPress} />);
  expect(view.getByTestId('marker').props.tracksViewChanges).toBe(true);
  expect(view.getByTestId('marker').props.zIndex).toBe(12);
  expect(view.getByTestId('marker').props.centerOffset).toEqual({ x: 0, y: 44 * (0.5 - 62 / 64) });
  expect(view.getByTestId('marker').props.anchor.y).toBe(62 / 64);
  expect(view.getByTestId('marker').props.accessibilityLabel).toBeTruthy();
  expect(view.getByTestId('marker').props.title).toBeUndefined();
});

test('bearings and map labels', () => {
  expect(bearingDegrees(HERE, AHEAD)).toBeCloseTo(0, 5);
  expect(bearingDegrees(AHEAD, HERE)).toBeCloseTo(180, 5);
  expect(riderMapLabel('  ')).toBe('Rider');
  expect(riderMapLabel('Bartholomew-Jones Smith')).toBe('Bartholomew…');
});

test('settled zoom scales down the iOS navigation puck without moving its anchor', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  expect([NaN, -1, 0.02, 0.1, 0.5, 180].map(riderPuckScale)).toEqual([1, 1, 1, 0.84, 0.68, 0.68]);
  const view = await render(puck(40));
  const base = Number(view.getByTestId('navigation-puck-cone', { includeHiddenElements: true }).props.width);
  const anchor = view.getByTestId('marker').props.anchor;
  await act(async () => { jest.advanceTimersByTime(300); });
  await view.rerender(puck(40, riderPuckScale(0.5)));
  expect(view.getByTestId('navigation-puck-cone', { includeHiddenElements: true }).props.width).toBe(Math.round(base * 0.68));
  expect(view.getByTestId('marker').props.anchor).toEqual(anchor);
  expect(view.getByTestId('marker').props.tracksViewChanges).toBe(true);
  await view.rerender(puck(40));
  expect(view.getByTestId('navigation-puck-cone', { includeHiddenElements: true }).props.width).toBe(base);
});

test('a hazard can stay visible without an interactive marker or callout', async () => {
  const hazard = { id: 'h1', type: 'road_closure', lat: HERE.lat, lon: HERE.lon } as HazardReport;
  const view = await render(<HazardMarker hazard={hazard} selected={false} />);
  const marker = view.getByTestId('marker');
  expect(marker.props.coordinate).toEqual({ latitude: HERE.lat, longitude: HERE.lon });
  expect(marker.props.tappable).toBe(false);
  expect(marker.props.title).toBeUndefined();
  expect(marker.props.onPress).toBeUndefined();
});
