import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { NavigationRoadAhead } from '../../src/components/NavigationRoadAhead';
import { NavigationNightContext } from '../../src/navigationTone';
import { darkColors, lightColors } from '../../src/theme';
import { NavigationBanner, NavigationControls, NavigationSpeedBadge, NavigationTripSummary } from '../../src/screens/NavigationOverlay';
jest.mock('../../src/screens/useInAppNavigation', () => ({ ROUTE_UPDATED_NOTICE: 'Route updated.' }));
const ROUTE_UPDATED_NOTICE = 'Route updated.';

const step = (instruction: string, maneuver?: string) => ({
  instruction, maneuver, distanceMeters: 500, durationSeconds: 60, coordinates: [{ lat: 0, lon: 0 }],
}) as never;
const alert = { hazard: { id: 'a', type: 'camera', lat: 0, lon: 0 }, distanceAheadMeters: 965 } as never;

function screen(night: boolean, notice: string | null) {
  return (
    <NavigationNightContext.Provider value={night}>
      <NavigationBanner
        top={0}
        upcomingStep={step('Turn right onto Camden Rd', 'turn-right')}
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
  expect(StyleSheet.flatten(view.getByText('11:08').props.style).color).toBe(darkColors.success);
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
        upcomingStep={step('Turn right at the lights onto Camden Rd')}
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
  expect(StyleSheet.flatten(view.getByText('11:08').props.style).color).not.toBe(darkColors.success);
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

test('the petrol-on-the-way button shows only where reporting is allowed', async () => {
  const onFindStops = jest.fn();
  const controls = (canReport: boolean) => (
    <NavigationControls bottom={0} canReport={canReport} muted={false} following onReport={() => {}} onToggleMute={() => {}} onOverviewOrFollow={() => {}} onFindStops={onFindStops} />
  );
  const view = await render(controls(true));
  await fireEvent.press(view.getByLabelText('Find petrol and stops on the way'));
  expect(onFindStops).toHaveBeenCalled();
  await view.rerender(controls(false));
  expect(view.queryByLabelText('Find petrol and stops on the way')).toBeNull();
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
  await fireEvent.press(view.getByLabelText('End navigation from trip details'));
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
