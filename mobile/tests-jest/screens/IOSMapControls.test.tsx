import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { iosMapTilePosition, IOSMapControlTile, IOSMapStatusTile } from '../../src/screens/IOSMapControlTile';
import { NavigationNearbySwitch, NavigationTripSummary } from '../../src/screens/NavigationOverlay';
import { MAP_ACTION_SIZE } from '../../src/screens/MapScreen.styles';
import { spacing } from '../../src/theme';
import { NavigationNightContext } from '../../src/navigationTone';

jest.mock('../../src/screens/useInAppNavigation', () => ({ ROUTE_UPDATED_NOTICE: 'Route updated.' }));

test('left and right rails share a touch target and follow the measured panel', async () => {
  const view = await render(<IOSMapControlTile accessibilityLabel="Re-centre" onPress={jest.fn()}>{() => null}</IOSMapControlTile>);
  const tile = StyleSheet.flatten(view.getByRole('button', { name: 'Re-centre' }).props.style);
  expect(tile).toMatchObject({ width: MAP_ACTION_SIZE, height: MAP_ACTION_SIZE });
  expect(MAP_ACTION_SIZE).toBeGreaterThanOrEqual(48);
  for (const side of ['left', 'right'] as const) {
    expect(iosMapTilePosition(104, side, false, 4)).toMatchObject({ [side]: spacing.md + 4, bottom: 104 });
    expect(iosMapTilePosition(164, side, false, 4).bottom).toBe(164);
    expect(iosMapTilePosition(164, side, true, 4).bottom).toBe(164 + MAP_ACTION_SIZE + spacing.sm);
  }
});

test('the one public Nearby tile offers existing microphone options only after connecting', async () => {
  const toggle = jest.fn(), options = jest.fn(), blocked = jest.fn();
  const make = (live: boolean) => <NavigationNearbySwitch iosMapTile live={live} canJoin={false} pending={null}
    onToggle={toggle} onBlocked={blocked} onVoiceOptions={options} />;
  const view = await render(make(false));
  const button = () => view.getByRole('switch', { name: 'Nearby Voice' });
  await fireEvent.press(button());
  await fireEvent(button(), 'longPress');
  expect(blocked).toHaveBeenCalledTimes(1);
  expect(toggle).not.toHaveBeenCalled();
  expect(options).not.toHaveBeenCalled();
  await view.rerender(make(true));
  await fireEvent(button(), 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
  expect(options).toHaveBeenCalledTimes(1);
  await fireEvent.press(button());
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(view.getAllByRole('switch', { name: 'Nearby Voice' })).toHaveLength(1);
});

test('iPhone locate hold can reveal the existing inset trip panel without running any action', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const onOverview = jest.fn(), onToggleMute = jest.fn(), onEnd = jest.fn();
  const make = (optionsRequest: number) => (
    <NavigationTripSummary bottomPadding={4} arrivalLabel="19:00" remainingSeconds={300} remainingMeters={1000} unitSystem="mi"
      onHeight={() => {}} onEnd={onEnd} iosPanel={{ bottom: 38, left: 8, right: 8, optionsRequest,
        muted: false, maxDetailsHeight: 160, onToggleMute, onOverview }} />
  );
  try {
    const view = await render(make(0));
    expect(StyleSheet.flatten(view.getByTestId('navigation-summary').props.style)).toMatchObject({ bottom: 38, left: 8, right: 8 });
    expect(view.queryByRole('button', { name: 'Show route overview' })).toBeNull();
    await view.rerender(make(1));
    expect(view.getByRole('button', { name: 'Hide trip details' })).toBeTruthy();
    expect(StyleSheet.flatten(view.getByTestId('navigation-trip-details').props.style)).toMatchObject({ maxHeight: 160 });
    expect(onEnd).not.toHaveBeenCalled();
    expect(onOverview).not.toHaveBeenCalled();
    await fireEvent.press(view.getByRole('button', { name: 'Mute navigation guidance' }));
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByRole('button', { name: 'Show route overview' }));
    expect(onOverview).toHaveBeenCalledTimes(1);
    expect(view.queryByRole('button', { name: 'Show route overview' })).toBeNull();
    expect(onEnd).not.toHaveBeenCalled();
  } finally {
    platform.restore();
  }
});


test('the group ride count is a passive status, not another tappable microphone tile', async () => {
  const view = await render(<IOSMapStatusTile label="Group ride · 3 riders" style={{ left: 16, top: 160 }}>{() => null}</IOSMapStatusTile>);
  const status = view.getByLabelText('Group ride · 3 riders');
  expect(status.props.pointerEvents).toBe('none');
  expect(status.props.accessibilityRole).toBe('text');
  expect(view.queryByRole('button')).toBeNull();
  expect(StyleSheet.flatten(status.props.style)).toMatchObject({ top: 160, left: 16, width: MAP_ACTION_SIZE, height: MAP_ACTION_SIZE });
});

test.each([false, true])('Group Ride status exactly matches the iPhone control surface (night: %s)', async (night) => {
  const view = await render(<NavigationNightContext.Provider value={night}>
    <IOSMapStatusTile style={{ top: 100 }} label="Group ride">{() => null}</IOSMapStatusTile>
    <IOSMapControlTile accessibilityLabel="Music">{() => null}</IOSMapControlTile>
  </NavigationNightContext.Provider>);
  const { top, ...status } = StyleSheet.flatten(view.getByLabelText('Group ride').props.style);
  const { opacity, ...control } = StyleSheet.flatten(view.getByRole('button', { name: 'Music' }).props.style);
  expect(top).toBe(100);
  expect(opacity).toBe(1);
  expect(status).toEqual(control);
});
