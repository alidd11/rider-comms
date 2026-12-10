import * as React from 'react';
import { PanResponder, Platform, StyleSheet, type PanResponderGestureState } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { NavigationRoadAhead } from '../../src/components/NavigationRoadAhead';
import { NavigationNightContext } from '../../src/navigationTone';
import { darkColors, lightColors } from '../../src/theme';
import { NavigationBanner, NavigationControls, NavigationNearbySwitch, NavigationSpeedBadge, NavigationTripSummary } from '../../src/screens/NavigationOverlay';
jest.mock('../../src/screens/useInAppNavigation', () => ({ ROUTE_UPDATED_NOTICE: 'Route updated.' }));
const ROUTE_UPDATED_NOTICE = 'Route updated.';

const step = (instruction: string, maneuver?: string) => ({
  instruction, maneuver, distanceMeters: 500, durationSeconds: 60, coordinates: [{ lat: 0, lon: 0 }],
}) as never;
const alert = { hazard: { id: 'a', type: 'camera', lat: 0, lon: 0 }, distanceAheadMeters: 965 } as never;

function screen(night: boolean, notice: string | null, topSafeInset?: number, followingLegMeters = 120) {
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
  expect(StyleSheet.flatten(view.getByText(Platform.OS === 'ios' ? '29 min left' : '11:08').props.style).color).toBe(Platform.OS === 'ios' ? darkColors.textPrimary : darkColors.success);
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
        upcomingStep={{ ...(step('Turn right at the lights onto Camden Rd') as object), distanceMeters: 100 } as never}
        followingStep={step('At the junction, keep left towards Caledonian Rd', 'unrecognised')}
        distanceToStepEnd={965}
        unitSystem="mi"
        roadName="Camden Rd"
        glanceAction="Arrive"
        guidanceInstruction="Turn right at the lights onto Camden Rd"
        roadAlerts={[]}
        notice={null}
        onHeight={() => {}}
      />,
    );
    expect(view.getByText('Turn right at the lights onto Camden Rd')).toBeTruthy();
    expect(view.getByText('At the junction, keep left towards Caledonian Rd')).toBeTruthy();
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

test('by day the cards keep the theme colours', async () => {
  const view = await render(screen(false, ROUTE_UPDATED_NOTICE));
  expect(background(view.getByTestId('navigation-summary'))).not.toBe(darkColors.surface);
  expect(background(view.getByTestId('navigation-banner'))).toBe(lightColors.guidance);
  expect(StyleSheet.flatten(view.getByText(Platform.OS === 'ios' ? '29 min left' : '11:08').props.style).color).not.toBe(Platform.OS === 'ios' ? darkColors.textPrimary : darkColors.success);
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
    expect(view.queryByTestId('navigation-trip-swipe')).toBeNull();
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

  // Ride Safe leaves the details out: the handle is no longer a button and the card folds away.
  await fireEvent.press(view.getByLabelText('Show trip details'));
  expect(view.getByTestId('navigation-trip-details')).toBeTruthy();
  await view.rerender(summary(undefined));
  expect(view.queryByTestId('navigation-trip-details')).toBeNull();
  expect(view.queryByLabelText('Show trip details')).toBeNull();
  expect(view.getAllByRole('button', { name: 'End navigation' })).toHaveLength(1);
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


test('Nearby can join parked, shows pending state, and can leave while moving independently of mute', async () => {
  const onToggle = jest.fn();
  const widget = (live: boolean, canJoin: boolean, pending: string | null = null) => (
    <NavigationNearbySwitch bottom={120} live={live} canJoin={canJoin} pending={pending} onToggle={onToggle} />
  );
  const view = await render(widget(false, false));
  const control = () => view.getByRole('switch', { name: 'Nearby Voice' });
  expect(view.getByText('Park to join')).toBeTruthy();
  await fireEvent.press(control());
  expect(onToggle).not.toHaveBeenCalled();

  await view.rerender(widget(false, true));
  expect(control().props.accessibilityState.checked).toBe(false);
  await fireEvent.press(control());
  expect(onToggle).toHaveBeenCalledTimes(1);

  await view.rerender(widget(false, true, 'Getting your location…'));
  expect(control().props.accessibilityState.busy).toBe(true);
  expect(control().props.accessibilityValue.text).toBe('Getting your location…');
  await fireEvent.press(control());
  expect(onToggle).toHaveBeenCalledTimes(1);

  await view.rerender(widget(true, false));
  expect(control().props.accessibilityState.checked).toBe(true);
  expect(view.getByText('On')).toBeTruthy();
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

test('iPhone trip summary leads with remaining time, groups ETA and distance, and keeps one named End control', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const onEnd = jest.fn();
  const tripDetails = { upcomingSteps: [], destinationLabel: 'Destination', onAddStop: jest.fn(), onShareEta: jest.fn() };
  try {
    const view = await render(<NavigationTripSummary bottomPadding={10} arrivalLabel="19:02" remainingSeconds={300} remainingMeters={1290} unitSystem="mi" onHeight={() => {}} onEnd={onEnd} tripDetails={tripDetails} />);
    expect(view.getByText('5 min left')).toBeTruthy();
    expect(view.getByText('0.8 mi · Arrive 19:02')).toBeTruthy();
    expect(view.getByText('End')).toBeTruthy();
    expect(view.getByText('Trip details')).toBeTruthy();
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
