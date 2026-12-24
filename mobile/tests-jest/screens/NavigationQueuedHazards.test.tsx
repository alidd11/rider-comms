import * as React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { NavigationBanner } from '../../src/screens/NavigationOverlay';
import { NavigationNightContext } from '../../src/navigationTone';
import { darkColors } from '../../src/theme';
import { queuedReportsText } from '../../src/screens/useHazardReports';

jest.mock('../../src/screens/useInAppNavigation', () => ({ ROUTE_UPDATED_NOTICE: 'Route updated.' }));

test('queued hazard feedback stays glanceable in the measured banner and clears when sent', async () => {
  const onHeight = jest.fn();
  const gpsNotice = 'GPS signal lost';
  const banner = (count: number, night = false) => (
    <NavigationNightContext.Provider value={night}>
      <NavigationBanner
        top={0}
        topSafeInset={54}
        upcomingStep={null}
        followingStep={null}
        distanceToStepEnd={200}
        unitSystem="mi"
        roadName={null}
        glanceAction="Arrive"
        guidanceInstruction="Arrive at your destination"
        roadAlerts={[]}
        notice={gpsNotice}
        controlNotice={count > 0 ? { source: 'hazard', tone: 'warning', message: queuedReportsText(count), passive: true } : null}
        onHeight={onHeight}
      />
    </NavigationNightContext.Provider>
  );
  const view = await render(banner(1));
  const status = view.getByLabelText('Road report waiting to send.');
  expect(status.props.pointerEvents).toBe('none');
  expect(status.props.accessibilityLiveRegion).toBeUndefined();
  expect(view.getByRole('alert', { name: gpsNotice })).toBeTruthy();
  expect(view.getByText('Arrive')).toBeTruthy();
  const layout = { nativeEvent: { layout: { height: 196 } } };
  await fireEvent(view.getByTestId('navigation-banner'), 'layout', layout);
  expect(onHeight.mock.calls[0][0](156)).toBe(196);

  await view.rerender(banner(2, true));
  const plural = view.getByText('2 road reports waiting to send.');
  expect(StyleSheet.flatten(plural.props.style).color).toBe(darkColors.textSecondary);
  await view.rerender(banner(0));
  expect(view.queryByTestId('navigation-queued-hazard-reports')).toBeNull();
  expect(view.getByRole('alert', { name: gpsNotice })).toBeTruthy();
});
