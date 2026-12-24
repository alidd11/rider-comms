import * as React from 'react';
import { PanResponder, Platform, StyleSheet, type PanResponderGestureState } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { ROAD_REPORT_FG, ROAD_REPORT_LABEL, RoadHazardIcon } from '../../src/components/RoadHazardIcon';
import { IOSMapHazardTile } from '../../src/screens/IOSMapControlTile';
import { NavigationRoadAhead } from '../../src/components/NavigationRoadAhead';
import { MATERIAL_NAVIGATION_PATHS } from '../../src/components/materialNavigationPaths';
import { NavigationNightContext } from '../../src/navigationTone';
import { colors, darkColors, lightColors, spacing } from '../../src/theme';
import { NavigationBanner, NavigationControls, NavigationNearbySwitch, NavigationSpeedBadge, NavigationTripSummary, mapControlNoticeTone, selectNavigationMapControlNotice, type NavigationMapControlNotice } from '../../src/screens/NavigationOverlay';
import { MAP_ACTION_SIZE, NAVIGATION_ACTION_SIZE, NAVIGATION_SPEED_SIZE } from '../../src/screens/MapScreen.styles';
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  const { Text } = jest.requireActual('react-native');
  return ({ name, size, color }: { name: string; size: number; color: string }) => (
    <Text testID={`material-icon-${name}`} style={{ color, fontSize: size }}>{name}</Text>
  );
});
jest.mock('../../src/screens/useInAppNavigation', () => ({ ROUTE_UPDATED_NOTICE: 'Route updated.' }));
const ROUTE_UPDATED_NOTICE = 'Route updated.';

const step = (instruction: string, maneuver?: string) => ({
  instruction, maneuver, distanceMeters: 500, durationSeconds: 60, coordinates: [{ lat: 0, lon: 0 }],
}) as never;
const alert = { hazard: { id: 'a', type: 'camera', lat: 0, lon: 0 }, distanceAheadMeters: 965 } as never;

function screen(night: boolean, notice: string | null, topSafeInset?: number, followingLegMeters = 120, controlNotice?: NavigationMapControlNotice) {
  return (
    <NavigationNightContext.Provider value={night}>
      <NavigationBanner
        top={65}
        topSafeInset={topSafeInset}
        upcomingStep={{ ...(step('Turn right onto Camden Rd', 'turn-right') as object), distanceMeters: followingLegMeters, durationSeconds: 25 } as never}
        followingStep={step('Turn left onto Caledonian Rd', 'turn-left')}
        distanceToStepEnd={965}
        unitSystem="mi"
        roadName={null}
        glanceAction="Turn right"
        guidanceInstruction="Turn right onto Camden Rd"
        roadAlerts={[alert]}
        notice={notice}
        controlNotice={controlNotice}
        onHeight={() => {}}
      />
      <NavigationSpeedBadge bottom={0} navigationSpeedMps={12} unitSystem="mi" />
      <NavigationTripSummary bottomPadding={0} arrivalLabel="11:08" remainingSeconds={1740} remainingMeters={7400} unitSystem="mi" onHeight={() => {}} onEnd={() => {}} />
    </NavigationNightContext.Provider>
  );
}

const background = (node: { props: Record<string, unknown> }) => StyleSheet.flatten(node.props.style as never)?.backgroundColor;

test('navigation cards take the dark colours over the night map, whatever the phone theme', async () => {
  const view = await render(screen(true, 'GPS signal lost'));
  expect(background(view.getByTestId('navigation-summary'))).toBe(darkColors.surface);
  // The turn banner is the guidance colour day and night, as in Google Maps.
  expect(background(view.getByTestId('navigation-banner'))).toBe(darkColors.guidance);
  expect(StyleSheet.flatten(view.getByText(Platform.OS === 'ios' ? '29 min' : '11:08').props.style).color).toBe(Platform.OS === 'ios' ? darkColors.textPrimary : darkColors.success);
  expect(StyleSheet.flatten(view.getByText('Mobile speed camera reported').props.style).color).toBe(darkColors.textPrimary);
  expect(view.getByText('GPS signal lost')).toBeTruthy();

  const info = await render(screen(true, ROUTE_UPDATED_NOTICE));
  expect(info.getByText(ROUTE_UPDATED_NOTICE)).toBeTruthy();
});

test('exposes the visible foreground-only warning as an accessibility alert', async () => {
  const warning = 'Keep Rider Comms open for directions. Guidance pauses when the screen locks.';
  const view = await render(screen(false, warning));
  expect(view.getByText(warning)).toBeTruthy();
  expect(view.getByRole('alert', { name: warning }).props.accessibilityLiveRegion).toBe('polite');
});

test('iOS text-only route cues display the provider instruction without inventing an arrow', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const view = await render(
      <NavigationBanner
        top={0}
        upcomingStep={{ ...(step('At the roundabout, take the second exit onto Camden Rd') as object), distanceMeters: 100 } as never}
        followingStep={step('Follow signs for Caledonian Rd', 'unrecognised')}
        distanceToStepEnd={965}
        unitSystem="mi"
        roadName="Camden Rd"
        glanceAction="Arrive"
        guidanceInstruction="At the roundabout, take the second exit onto Camden Rd"
        roadAlerts={[]}
        notice={null}
        onHeight={() => {}}
      />,
    );
    expect(view.getByText('At the roundabout, take the second exit onto Camden Rd')).toBeTruthy();
    expect(view.getByText('Follow signs for Caledonian Rd')).toBeTruthy();
    expect(view.queryByText('Arrive')).toBeNull();
    expect(view.queryByTestId('navigation-current-maneuver')).toBeNull();
    expect(view.queryByTestId('navigation-following-maneuver')).toBeNull();

    await view.rerender(screen(false, null));
    expect(view.getByTestId('navigation-current-maneuver')).toBeTruthy();
    expect(view.getByTestId('navigation-following-maneuver')).toBeTruthy();
  } finally {
    jest.restoreAllMocks();
  }
});

test('iPhone shows the upcoming left turn separately from the following bear right', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const banner = (instruction: string, maneuver?: string, nextInstruction = "Bear right onto Baker’s Lane") => (
      <NavigationBanner top={0} topSafeInset={59}
        upcomingStep={{ ...(step(instruction, maneuver) as object), distanceMeters: 100 } as never}
        followingStep={step(nextInstruction)}
        distanceToStepEnd={644} unitSystem="mi" roadName="Archway Road" glanceAction="Turn left"
        guidanceInstruction={instruction} roadAlerts={[]} notice={null} onHeight={() => {}} />
    );
    const view = await render(banner('Turn left onto Archway Road', 'turn-left'));
    const cue = (id: string) => view.getByTestId(id).queryAll((node) => node.type === 'RNSVGPath')[0]?.props.d;
    expect(view.getByTestId('navigation-approach-distance')).toHaveTextContent('0.4 mi');
    expect(view.getByTestId('navigation-turn-road')).toHaveTextContent('Archway Road');
    expect(view.getByLabelText('Turn left onto Archway Road')).toBeTruthy();
    expect(cue('navigation-current-maneuver')).toBe(MATERIAL_NAVIGATION_PATHS.left);
    expect(view.getByLabelText("Bear right onto Baker’s Lane")).toBeTruthy();
    expect(cue('navigation-following-maneuver')).toBe(MATERIAL_NAVIGATION_PATHS['slight-right']);

    await view.rerender(banner('At the fork, keep left onto Archway Road', 'fork-left'));
    expect(cue('navigation-current-maneuver')).toBe(MATERIAL_NAVIGATION_PATHS['slight-left']);

    await view.rerender(banner('Turn right onto Archway Road', 'turn-left'));
    expect(view.queryByTestId('navigation-current-maneuver')).toBeNull();
    expect(view.getByText('Turn right onto Archway Road')).toBeTruthy();
    expect(cue('navigation-following-maneuver')).toBe(MATERIAL_NAVIGATION_PATHS['slight-right']);

    await view.rerender(banner('Turn left onto Archway Road, then turn right onto Watford Way', 'turn-left',
      'At the roundabout, take the second exit onto Baker’s Lane'));
    expect(view.queryByTestId('navigation-current-maneuver')).toBeNull();
    expect(view.queryByTestId('navigation-following-maneuver')).toBeNull();
    expect(view.getByText('Turn left onto Archway Road, then turn right onto Watford Way')).toBeTruthy();
    expect(view.getByText('At the roundabout, take the second exit onto Baker’s Lane')).toBeTruthy();

    await view.rerender(banner('Turn left onto Archway Road. Bear right onto Watford Way.', 'turn-left'));
    expect(view.queryByTestId('navigation-current-maneuver')).toBeNull();
    expect(view.getByText('Turn left onto Archway Road. Bear right onto Watford Way.')).toBeTruthy();
  } finally {
    platform.restore();
  }
});

test('by day the cards keep the theme colours', async () => {
  const view = await render(screen(false, ROUTE_UPDATED_NOTICE));
  expect(background(view.getByTestId('navigation-summary'))).not.toBe(darkColors.surface);
  expect(background(view.getByTestId('navigation-banner'))).toBe(lightColors.guidance);
  expect(StyleSheet.flatten(view.getByText(Platform.OS === 'ios' ? '29 min' : '11:08').props.style).color).not.toBe(Platform.OS === 'ios' ? darkColors.textPrimary : darkColors.success);
});

test('road ahead outside navigation uses the day look', async () => {
  const view = await render(<NavigationRoadAhead alerts={[alert]} unit="mi" />);
  expect(StyleSheet.flatten(view.getByText('Mobile speed camera reported').props.style).color).not.toBe(darkColors.textPrimary);
});

test('the trip card says when traffic adds time', async () => {
  const summary = (trafficText?: string) => (
    <NavigationNightContext.Provider value>
      <NavigationTripSummary
        bottomPadding={0} arrivalLabel="11:08" remainingSeconds={1380} remainingMeters={7400} unitSystem="mi" onHeight={() => {}} onEnd={() => {}}
        trafficText={trafficText}
      />
    </NavigationNightContext.Provider>
  );
  const view = await render(summary('+8 min traffic'));
  expect(view.getByTestId('navigation-traffic').props.children).toBe('+8 min traffic');
  // The ways there are chosen before Start (RoutePreviewSheet), not here.
  expect(view.queryByRole('radio')).toBeNull();
  await view.rerender(summary());
  expect(view.queryByTestId('navigation-traffic')).toBeNull();
});

test('the parked navigation dock has reporting but no floating Add stop control', async () => {
  const view = await render(
    <NavigationControls bottom={0} canReport muted={false} following onReport={() => {}} onToggleMute={() => {}} onOverviewOrFollow={() => {}} />,
  );
  expect(view.getByRole('button', { name: 'Report on the road' })).toBeTruthy();
  expect(view.queryByRole('button', { name: 'Add stop' })).toBeNull();
});

test('parked riders can swipe the trip handle both ways without stealing taps or horizontal drags', async () => {
  const createResponder = jest.spyOn(PanResponder, 'create');
  const details = { upcomingSteps: [step('Keep left', 'keep-left')], destinationLabel: 'Home', onAddStop: jest.fn(), onShareEta: jest.fn() };
  const summary = (tripDetails?: typeof details) => (
    <NavigationTripSummary bottomPadding={0} arrivalLabel="11:08" remainingSeconds={1000} remainingMeters={5000}
      unitSystem="mi" onHeight={() => {}} onEnd={() => {}} tripDetails={tripDetails} />
  );
  try {
    const view = await render(summary(details));
    expect(view.getByTestId('navigation-trip-swipe')).toBeTruthy();
    const gesture = (dx: number, dy: number) => ({ dx, dy }) as PanResponderGestureState;
    const config = () => createResponder.mock.lastCall![0];
    expect(config().onMoveShouldSetPanResponder?.({} as never, gesture(42, -10))).toBe(false);
    expect(config().onMoveShouldSetPanResponder?.({} as never, gesture(1, -6))).toBe(false);
    expect(config().onMoveShouldSetPanResponder?.({} as never, gesture(0, -45))).toBe(true);
    const drag = (dx: number, dy: number) => act(() => config().onPanResponderRelease?.({} as never, gesture(dx, dy)));
    await drag(0, -20);
    expect(view.queryByTestId('navigation-trip-details')).toBeNull();
    await drag(1, -55);
    expect(view.getByTestId('navigation-trip-details')).toBeTruthy();
    await drag(2, 62);
    expect(view.queryByTestId('navigation-trip-details')).toBeNull();
    await fireEvent.press(view.getByRole('button', { name: 'Show trip details' }));
    expect(view.getByTestId('navigation-trip-details')).toBeTruthy();
    await view.rerender(summary());
    expect(Boolean(view.queryByTestId('navigation-trip-swipe'))).toBe(Platform.OS === 'ios');
    expect(view.queryByTestId('navigation-trip-details')).toBeNull();
  } finally {
    createResponder.mockRestore();
  }
});

test('the trip card opens while parked with the turns left, Add stop, Share ETA and End', async () => {
  const onAddStop = jest.fn();
  const onShareEta = jest.fn();
  const onEnd = jest.fn();
  const details = { upcomingSteps: [step('Turn left onto High Street', 'turn-left')], destinationLabel: 'Home', onAddStop, onShareEta };
  const summary = (tripDetails?: typeof details) => (
    <NavigationTripSummary bottomPadding={0} arrivalLabel="11:08" remainingSeconds={1740} remainingMeters={7400} unitSystem="mi" onHeight={() => {}} onEnd={onEnd} tripDetails={tripDetails} />
  );
  const view = await render(summary(details));
  expect(view.queryByTestId('navigation-trip-details')).toBeNull();
  await fireEvent.press(view.getByLabelText('Show trip details'));
  expect(view.getByText('Turn left onto High Street')).toBeTruthy();
  expect(view.getByText('Arrive at Home')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('Share ETA'));
  expect(onShareEta).toHaveBeenCalledTimes(1);
  await fireEvent.press(view.getByLabelText(Platform.OS === 'ios' ? 'End trip' : 'End navigation from trip details'));
  expect(onEnd).toHaveBeenCalledTimes(1);
  await fireEvent.press(view.getByLabelText('Add stop'));
  expect(onAddStop).toHaveBeenCalledTimes(1);
  expect(view.queryByTestId('navigation-trip-details')).toBeNull();

  // An omitted details payload leaves the End-only panel.
  await fireEvent.press(view.getByLabelText('Show trip details'));
  expect(view.getByTestId('navigation-trip-details')).toBeTruthy();
  await view.rerender(summary(undefined));
  expect(view.queryByTestId('navigation-trip-details')).toBeNull();
  expect(Boolean(view.queryByLabelText('Show trip details'))).toBe(Platform.OS === 'ios');
  expect(Boolean(view.queryByRole('button', { name: 'End navigation' }))).toBe(Platform.OS !== 'ios');
  await view.rerender(summary({ ...details, upcomingSteps: [], destinationLabel: '' }));
  await fireEvent.press(view.getByLabelText('Show trip details'));
  expect(view.getByText('Arrive at your destination')).toBeTruthy();

  // With a stop on the way, Add stop becomes Skip it.
  const onSkipStop = jest.fn();
  await view.rerender(summary({ ...details, stopLabel: 'Shell', onSkipStop } as typeof details));
  expect(view.queryByLabelText('Add stop')).toBeNull();
  await fireEvent.press(view.getByLabelText('Skip the stop at Shell'));
  expect(onSkipStop).toHaveBeenCalledTimes(1);
  expect(view.queryByTestId('navigation-trip-details')).toBeNull();
});


test('solid guidance reaches the screen edge while instructions stay below the status area', async () => {
  const view = await render(screen(false, null, 59));
  expect(StyleSheet.flatten(view.getByTestId('navigation-banner').props.style)).toMatchObject({
    top: 0, left: 0, right: 0, backgroundColor: lightColors.guidance,
  });
  expect(StyleSheet.flatten(view.getByTestId('navigation-banner-main').props.style).paddingTop).toBeGreaterThan(59);
  expect(view.getByText('Then')).toBeTruthy();
  await view.rerender(screen(true, null, 20));
  expect(background(view.getByTestId('navigation-banner'))).toBe(darkColors.guidance);
  await view.rerender(screen(false, null));
  expect(StyleSheet.flatten(view.getByTestId('navigation-banner').props.style).top).toBe(65);
});


test('the icon-only Nearby switch exposes eligibility and can always leave while active', async () => {
  const onToggle = jest.fn();
  const widget = (live: boolean, canJoin: boolean, pending: string | null = null) => (
    <NavigationNearbySwitch bottom={120} live={live} canJoin={canJoin} pending={pending} onToggle={onToggle} />
  );
  const view = await render(widget(false, false));
  const control = () => view.getByRole('switch', { name: 'Nearby Voice' });
  expect(view.queryByText('Nearby')).toBeNull();
  expect(view.queryByText('Unavailable')).toBeNull();
  expect(control().props.accessibilityValue.text).toBe('Unavailable');
  expect(control().props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(control());
  expect(onToggle).not.toHaveBeenCalled();

  await view.rerender(widget(false, true));
  expect(control().props.accessibilityState.checked).toBe(false);
  expect(view.queryByText('Off')).toBeNull();
  expect(control().props.accessibilityValue.text).toBe('Off');
  await fireEvent.press(control());
  expect(onToggle).toHaveBeenCalledTimes(1);

  await view.rerender(widget(false, true, 'Getting your location…'));
  expect(control().props.accessibilityState.busy).toBe(true);
  expect(view.queryByText('Joining…')).toBeNull();
  expect(control().props.accessibilityValue.text).toBe('Getting your location…');
  await fireEvent.press(control());
  expect(onToggle).toHaveBeenCalledTimes(1);

  await view.rerender(widget(true, false));
  expect(control().props.accessibilityState.checked).toBe(true);
  expect(view.queryByText('On')).toBeNull();
  expect(control().props.accessibilityValue.text).toBe('On');
  await fireEvent.press(control());
  expect(onToggle).toHaveBeenCalledTimes(2);
});

test('iPhone uses one camera control that changes from Overview to Re-centre', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const onOverviewOrFollow = jest.fn();
  const dock = (following: boolean) => (
    <NavigationControls bottom={0} canReport={false} muted={false} following={following} onReport={() => {}} onToggleMute={() => {}} onOverviewOrFollow={onOverviewOrFollow} />
  );
  try {
    const view = await render(dock(true));
    expect(view.queryByRole('button', { name: 'Re-centre' })).toBeNull();
    await fireEvent.press(view.getByRole('button', { name: 'Show route overview' }));
    expect(onOverviewOrFollow).toHaveBeenCalledTimes(1);
    await view.rerender(dock(false));
    expect(view.queryByRole('button', { name: 'Show route overview' })).toBeNull();
    expect(view.getAllByRole('button', { name: 'Re-centre' })).toHaveLength(1);
    await fireEvent.press(view.getByRole('button', { name: 'Re-centre' }));
    expect(onOverviewOrFollow).toHaveBeenCalledTimes(2);
  } finally {
    platform.restore();
  }
});

test('iPhone trip summary shows End Trip only inside the opened panel', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const onEnd = jest.fn();
  const tripDetails = { upcomingSteps: [], destinationLabel: 'Destination', onAddStop: jest.fn(), onShareEta: jest.fn() };
  try {
    const view = await render(<NavigationTripSummary bottomPadding={10} arrivalLabel="19:02" remainingSeconds={300} remainingMeters={1290} unitSystem="mi" onHeight={() => {}} onEnd={onEnd} tripDetails={tripDetails} />);
    expect(view.getByText('5 min')).toBeTruthy();
    expect(view.getByText('19:02')).toBeTruthy();
    expect(view.getByText('0.8 mi')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Show trip details' }).props.accessibilityValue.text)
      .toBe('5 min left. Arrival 19:02. 0.8 mi remaining.');
    expect(view.queryByText('End')).toBeNull();
    expect(view.queryByRole('button', { name: /end (navigation|trip)/i })).toBeNull();
    expect(view.getByTestId('navigation-trip-grabber')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('Show trip details'));
    expect(view.queryByRole('button', { name: 'End navigation' })).toBeNull();
    const tripActions = view.getAllByRole('button').map((button) => button.props.accessibilityLabel);
    expect(tripActions.indexOf('End trip')).toBe(tripActions.indexOf('Share ETA') + 1);
    expect(view.queryByText('Share ETA')).toBeNull();
    expect(view.queryByText('Add stop')).toBeNull();
    expect(view.getByText('End trip')).toBeTruthy();
    await fireEvent.press(view.getByRole('button', { name: 'Share ETA' }));
    expect(tripDetails.onShareEta).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByRole('button', { name: 'End trip' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
  } finally {
    platform.restore();
  }
});


test('iPhone only shows the secondary Then cue for a nearby following turn', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const view = await render(screen(false, null, 59, 120));
    expect(view.getByText('Then')).toBeTruthy();
    await view.rerender(screen(false, null, 59, 1500));
    expect(view.queryByText('Then')).toBeNull();
    expect(view.getByTestId('navigation-banner-main')).toBeTruthy();
  } finally {
    platform.restore();
  }
});

test('the speed badge can sit under the right side of the banner without keeping a bottom position', async () => {
  const view = await render(<NavigationSpeedBadge top={130} bottom={25} navigationSpeedMps={12} unitSystem="mi" />);
  expect(StyleSheet.flatten(view.getByLabelText(/Current speed/).props.style)).toMatchObject({ top: 130, left: 'auto' });
  expect(StyleSheet.flatten(view.getByLabelText(/Current speed/).props.style).bottom).toBeUndefined();
});

test('iPhone expanded trip actions have separate, at least 48pt touch targets', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const view = await render(<NavigationTripSummary bottomPadding={10} arrivalLabel="19:02"
      remainingSeconds={300} remainingMeters={7400} unitSystem="mi" onHeight={() => {}} onEnd={() => {}}
      tripDetails={{ upcomingSteps: [], destinationLabel: 'Home', onAddStop: jest.fn(), onShareEta: jest.fn(), onOpenNearbyRiders: jest.fn() }} />);
    await fireEvent.press(view.getByRole('button', { name: 'Show trip details' }));
    expect(StyleSheet.flatten(view.getByRole('button', { name: 'Add stop' }).props.style)).toMatchObject({ minHeight: 52 });
    expect(StyleSheet.flatten(view.getByRole('button', { name: 'Nearby riders' }).props.style)).toMatchObject({ minHeight: 52, marginTop: spacing.sm, flexDirection: 'row' });
  } finally { platform.restore(); }
});

test('Trip details opens the parked Nearby riders controls and hides the action when unavailable', async () => {
  const openNearby = jest.fn();
  const base = { bottomPadding: 0, arrivalLabel: '11:08', remainingSeconds: 1740,
    remainingMeters: 7400, unitSystem: 'mi' as const, onHeight: jest.fn(), onEnd: jest.fn() };
  const trip = { upcomingSteps: [], destinationLabel: 'Home', onAddStop: jest.fn(), onShareEta: jest.fn() };
  const view = await render(<NavigationTripSummary {...base} tripDetails={{ ...trip, onOpenNearbyRiders: openNearby }} />);
  await fireEvent.press(view.getByRole('button', { name: 'Show trip details' }));
  await fireEvent.press(view.getByRole('button', { name: 'Nearby riders' }));
  expect(openNearby).toHaveBeenCalledTimes(1);
  expect(view.queryByRole('button', { name: 'Nearby riders' })).toBeNull();
  await view.rerender(<NavigationTripSummary {...base} tripDetails={trip} />);
  await fireEvent.press(view.getByRole('button', { name: 'Show trip details' }));
  expect(view.queryByRole('button', { name: 'Nearby riders' })).toBeNull();
});


test('iPhone puts Hazard in the left map slot and Nearby Voice above guidance mute', async () => {
  const onReport = jest.fn();
  const onToggle = jest.fn();
  const view = await render(<NavigationControls bottom={110} canReport leftHazard muted={false} following
    onReport={onReport} onToggleMute={jest.fn()} onOverviewOrFollow={jest.fn()}
    voice={{ muted: false, onToggleMute: jest.fn(), onMore: jest.fn() }}
    nearbyControl={<NavigationNearbySwitch live={false} canJoin pending={null} onToggle={onToggle} />} />);
  const left = view.getByTestId('navigation-hazard-left');
  expect(StyleSheet.flatten(left.props.style)).toMatchObject({ left: spacing.md, bottom: 110 + NAVIGATION_SPEED_SIZE + spacing.sm });
  const right = within(view.getByTestId('navigation-actions'));
  expect(right.queryByRole('button', { name: 'Report on the road' })).toBeNull();
  const nearby = right.getByRole('switch', { name: 'Nearby Voice' });
  const mute = right.getByRole('button', { name: 'Mute navigation guidance' });
  const labels = right.getAllByLabelText(/^(Nearby Voice|Mute navigation guidance)$/);
  expect(labels).toEqual([nearby, mute]);
  await fireEvent.press(within(left).getByRole('button', { name: 'Report on the road' }));
  await fireEvent.press(nearby);
  expect(onReport).toHaveBeenCalledTimes(1);
  expect(onToggle).toHaveBeenCalledTimes(1);
});

test('Music stays directly below speed and above the left Hazard on short screens', async () => {
  const props = { bottom: 90, navigationSpeedMps: 12, unitSystem: 'mi' as const, leftHazard: true, musicControl: <></> };
  const view = await render(<NavigationSpeedBadge {...props} top={135} />);
  const dock = () => StyleSheet.flatten(view.getByTestId('navigation-music-dock').props.style);
  const speed = () => StyleSheet.flatten(view.getByLabelText(/Current speed/).props.style);
  expect(dock()).toMatchObject({ top: speed().top! + NAVIGATION_SPEED_SIZE + spacing.sm,
    right: spacing.md + (NAVIGATION_SPEED_SIZE - MAP_ACTION_SIZE) / 2 });
  await view.rerender(<NavigationSpeedBadge {...props} />);
  expect(dock()).toMatchObject({ left: spacing.md + (NAVIGATION_SPEED_SIZE - MAP_ACTION_SIZE) / 2,
    bottom: props.bottom + NAVIGATION_SPEED_SIZE + NAVIGATION_ACTION_SIZE + 2 * spacing.sm });
  expect(speed().bottom).toBe(dock().bottom! + MAP_ACTION_SIZE + spacing.sm);
  await view.rerender(<NavigationSpeedBadge {...props} showSpeed={false} />);
  expect(view.queryByLabelText(/Current speed/)).toBeNull();
  expect(view.getByTestId('navigation-music-dock')).toBeTruthy();
});


test('iPhone turn list uses the banner’s approach distance, not each manoeuvre’s outgoing leg', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const left = { ...(step('Turn left onto Mill Lane', 'turn-left') as object), distanceMeters: 27.4 } as never;
    const keepLeft = { ...(step('Keep left onto High Street', 'keep-left') as object), distanceMeters: 640 } as never;
    const right = { ...(step('Turn right onto Station Road', 'turn-right') as object), distanceMeters: 300 } as never;
    const distanceToUpcomingTurn = 640;
    const tripDetails = { upcomingSteps: [left, keepLeft, right], destinationLabel: 'Station',
      distanceToUpcomingTurn, onAddStop: jest.fn(), onShareEta: jest.fn() };
    const view = await render(<>
      <NavigationBanner top={65} topSafeInset={59} upcomingStep={left} followingStep={keepLeft}
        distanceToStepEnd={distanceToUpcomingTurn} roadName="Mill Lane" glanceAction="Turn left"
        guidanceInstruction="Turn left onto Mill Lane" unitSystem="mi" roadAlerts={[]} notice={null} onHeight={() => {}} />
      <NavigationTripSummary bottomPadding={10} arrivalLabel="19:02" remainingSeconds={300} remainingMeters={1608}
        unitSystem="mi" onHeight={() => {}} onEnd={() => {}} tripDetails={tripDetails} />
    </>);
    expect(view.getByTestId('navigation-approach-distance')).toHaveTextContent('0.4 mi');
    await fireEvent.press(view.getByRole('button', { name: 'Show trip details' }));
    const turns = within(view.getByTestId('navigation-trip-details'));
    expect(turns.getAllByText('0.4 mi')).toHaveLength(2);
    expect(turns.getByText('0.8 mi')).toBeTruthy();
    expect(turns.queryByText('90 ft')).toBeNull();
  } finally {
    platform.restore();
  }
});

test('iPhone can end navigation from a reduced detail panel', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const onEnd = jest.fn();
  try {
    const view = await render(<NavigationTripSummary bottomPadding={10} arrivalLabel="19:02"
      remainingSeconds={300} remainingMeters={7400} unitSystem="mi" onHeight={() => {}} onEnd={onEnd} />);
    expect(view.queryByRole('button', { name: /end (navigation|trip)/i })).toBeNull();
    await fireEvent.press(view.getByRole('button', { name: 'Show trip details' }));
    expect(within(view.getByTestId('navigation-trip-details')).getAllByRole('button'))
      .toEqual([view.getByRole('button', { name: 'End trip' })]);
    expect(view.queryByText('Turns')).toBeNull();
    await fireEvent.press(view.getByRole('button', { name: 'End trip' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
  } finally {
    platform.restore();
  }
});

test('blocked Nearby tap explains the GPS wait without triggering join or obscuring turn guidance', async () => {
  const join = jest.fn();
  function Scenario() {
    const [hint, setHint] = React.useState<string>();
    return <>{screen(false, 'GPS signal lost.', 60, 120, hint ? { source: 'nearby', tone: 'warning', message: hint } : undefined)}
      <NavigationNearbySwitch iosMapTile showStatusGlow live={false} canJoin={false} pending={null} onToggle={join} issueTone={hint ? 'warning' : null}
        onBlocked={() => setHint('Waiting for GPS to confirm you’re parked.')} /></>;
  }
  const view = await render(<Scenario />);
  expect(view.queryByText('Waiting for GPS to confirm you’re parked.')).toBeNull();
  await fireEvent.press(view.getByRole('switch', { name: 'Nearby Voice' }));
  expect(join).not.toHaveBeenCalled();
  expect(view.getAllByText('Waiting for GPS to confirm you’re parked.')).toHaveLength(1);
  expect(view.getByTestId('navigation-map-control-notice')).toBeTruthy();
  expect(view.getByTestId('navigation-nearby-glow-rim', { includeHiddenElements: true })).toBeTruthy();
  expect(view.getAllByTestId(/glow-rim$/, { includeHiddenElements: true })).toHaveLength(1);
  expect(view.getByText('GPS signal lost.')).toBeTruthy();
  expect(view.getByTestId('navigation-banner-main')).toBeTruthy();
});

test('guidance status halos belong to the affected controls and can be suppressed while riding', async () => {
  const press = jest.fn();
  const renderControls = (showStatusGlow: boolean, hazardQueued: boolean) => (
    <NavigationNightContext.Provider value>
      <NavigationControls bottom={110} canReport muted={false} following onReport={press}
        onToggleMute={press} onOverviewOrFollow={press} hazardQueued={hazardQueued}
        nearbyControl={<NavigationNearbySwitch live canJoin pending="Reconnecting" onToggle={press}
          issueTone="error" showStatusGlow={showStatusGlow} />} />
    </NavigationNightContext.Provider>
  );
  const view = await render(renderControls(true, false));
  const find = (id: string) => view.queryByTestId(id, { includeHiddenElements: true });
  expect(StyleSheet.flatten(find('navigation-nearby-glow-rim')?.props.style).borderColor).toBe(darkColors.danger);
  expect(find('navigation-hazard-glow')).toBeNull();
  await view.rerender(renderControls(false, true));
  expect(find('navigation-nearby-glow')).toBeNull();
  expect(StyleSheet.flatten(find('navigation-hazard-glow-rim')?.props.style).borderColor).toBe(darkColors.warning);
  await fireEvent.press(view.getByRole('button', { name: 'Report on the road' }));
  expect(press).toHaveBeenCalledTimes(1);
});

test('one owned control message wins by severity without hiding route safety, and keeps its retry', async () => {
  const retry = jest.fn();
  const queued: NavigationMapControlNotice = { source: 'hazard', tone: 'warning', message: 'Road report waiting to send.' };
  const failure: NavigationMapControlNotice = { source: 'nearby', tone: 'error', message: 'Voice could not connect.', onRetry: retry };
  const music: NavigationMapControlNotice = { source: 'music', tone: 'warning', message: 'Checking whether you’re parked.' };
  expect(selectNavigationMapControlNotice(queued, failure, music)).toBe(failure);
  expect(selectNavigationMapControlNotice(null, queued)).toBe(queued);
  expect(selectNavigationMapControlNotice(music, queued)).toBe(music);
  const musicError: NavigationMapControlNotice = { ...music, tone: 'error', message: 'Can’t load Music.' };
  expect(selectNavigationMapControlNotice(queued, musicError)).toBe(musicError);
  expect(selectNavigationMapControlNotice(null)).toBeNull();
  const view = await render(screen(false, 'GPS signal lost.', 60, 120, failure));
  expect(view.getByRole('alert', { name: 'GPS signal lost.' })).toBeTruthy();
  expect(view.getAllByText(failure.message)).toHaveLength(1);
  await fireEvent.press(view.getByRole('button', { name: 'Retry Nearby Voice' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

test('the shared alert selects only its actual tile, including a banner-only hazard vote failure', async () => {
  const vote = { source: 'hazard-vote', tone: 'error', message: 'Couldn’t update that road report.' } as const;
  const report = { source: 'hazard', tone: 'error', message: 'Couldn’t send that road report.' } as const;
  expect(mapControlNoticeTone(report, 'hazard')).toBe('error');
  for (const source of ['hazard', 'nearby', 'music'] as const) expect(mapControlNoticeTone(vote, source)).toBeNull();
  const view = await render(screen(false, 'GPS signal lost.', 60, 120, vote));
  expect(view.getByTestId('navigation-map-control-notice').props.accessibilityLiveRegion).toBe('polite');
  expect(view.getByRole('alert', { name: 'GPS signal lost.' })).toBeTruthy();
  expect(view.queryByTestId('navigation-queued-hazard-reports')).toBeNull();
});

test('iPhone trip details show the host route to a guest and expose a separate host share action', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const onShareRideRoute = jest.fn();
    const details = { upcomingSteps: [], destinationLabel: 'Own destination', onAddStop: jest.fn(), onShareEta: jest.fn() };
    const summary = (tripDetails: typeof details & { hostRouteLabel?: string; onShareRideRoute?: () => void }) => (
      <NavigationTripSummary bottomPadding={0} arrivalLabel="11:08" remainingSeconds={600} remainingMeters={2000}
        unitSystem="mi" onHeight={jest.fn()} onEnd={jest.fn()} tripDetails={tripDetails} />
    );
    const view = await render(summary({ ...details, hostRouteLabel: 'Fixture Road' }));
    await fireEvent.press(view.getByRole('button', { name: 'Show trip details' }));
    expect(view.getByText('Host’s route · Fixture Road')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Share route with ride' })).toBeNull();
    await view.rerender(summary({ ...details, onShareRideRoute }));
    await fireEvent.press(view.getByRole('button', { name: 'Share route with ride' }));
    expect(onShareRideRoute).toHaveBeenCalledTimes(1);
  } finally { platform.restore(); }
});

test('the iPhone Hazard tile uses the shared day and night glyph tint and keeps its glow', async () => {
  const onPress = jest.fn();
  const rail = (night: boolean) => (
    <NavigationNightContext.Provider value={night}>
      <IOSMapHazardTile accessibilityLabel={ROAD_REPORT_LABEL} onPress={onPress}
        testID="rail-hazard" tone="warning" glowTestID="rail-hazard-glow" />
    </NavigationNightContext.Provider>
  );
  const view = await render(rail(false));
  const glyphStyle = () => StyleSheet.flatten(view.getByTestId('material-icon-alert-outline', { includeHiddenElements: true }).props.style);
  expect(glyphStyle()).toMatchObject({ fontSize: 24, color: colors.textPrimary });
  await view.rerender(rail(true));
  expect(glyphStyle()).toMatchObject({ fontSize: 24, color: darkColors.textPrimary });
  expect(view.getByTestId('rail-hazard-glow', { includeHiddenElements: true })).toBeTruthy();
  const control = view.getByRole('button', { name: ROAD_REPORT_LABEL });
  expect(StyleSheet.flatten(control.props.style)).toMatchObject({
    width: MAP_ACTION_SIZE, height: MAP_ACTION_SIZE, alignItems: 'center', justifyContent: 'center',
  });
  await fireEvent.press(control);
  expect(onPress).toHaveBeenCalledTimes(1);
  await view.rerender(<RoadHazardIcon size={28} />);
  expect(glyphStyle()).toMatchObject({ fontSize: 28, color: ROAD_REPORT_FG });
});

test('the iPhone Nearby switch describes the route and focus requirement without a parking status', async () => {
  const onToggle = jest.fn();
  const view = await render(<NavigationNearbySwitch iosMapTile live={false} canJoin={false}
    pending={null} onToggle={onToggle} />);
  const control = () => view.getByRole('switch', { name: 'Nearby Voice' });
  expect(control().props.accessibilityValue.text).toBe('Unavailable');
  expect(control().props.accessibilityHint).toBe('Nearby Voice needs active directions and the map in view');
  await view.rerender(<NavigationNearbySwitch iosMapTile live={false} canJoin
    pending={null} onToggle={onToggle} />);
  expect(control().props.accessibilityValue.text).toBe('Off');
  await fireEvent.press(control());
  expect(onToggle).toHaveBeenCalledTimes(1);
});
