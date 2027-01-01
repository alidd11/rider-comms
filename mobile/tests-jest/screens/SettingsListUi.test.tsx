import * as React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  CategoryRow, CheckRow, InfoRow, PlainRow, SegmentedRow, SettingsGroup, SettingsHeader, SwitchRow,
} from '../../src/screens/SettingsListUi';
import { riderVehicleLabel, riderVehicleSummary } from '../../src/riderPreferences';
import { colors, darkColors, lightColors } from '../../src/theme';

test('uses a shared Settings header with reachable back and close actions', async () => {
  const back = jest.fn();
  const close = jest.fn();
  await render(<SettingsHeader title="Vehicle details" titleTestID="vehicle-title" topInset={47} onBack={back} onClose={close} />);
  expect(screen.getByTestId('vehicle-title')).toHaveTextContent('Vehicle details');
  expect(screen.getByRole('header', { name: 'Vehicle details' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close settings' }));
  expect(back).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

test('vehicle labels describe the selection without changing the stored option', async () => {
  const choose = jest.fn();
  const open = jest.fn();
  const openHelp = jest.fn();
  const large = riderVehicleLabel('motorcycle', 'ios');
  const small = riderVehicleLabel('scooter', 'ios');
  await render(
    <SettingsGroup compact title="Motorcycles and scooters" note="Changes which rides appear in Routes.">
      <CategoryRow first title="Vehicle details" value={riderVehicleSummary('motorcycle', 'ios')} spokenValue={large} icon="bicycle" tint="#8e5cf6" onPress={open} />
      <CheckRow title={large} selected onPress={() => choose('motorcycle')} />
      <CheckRow title={small} selected={false} onPress={() => choose('scooter')} />
      <PlainRow title="Help" value="Vehicle types" onPress={openHelp} />
      <InfoRow title="Route directions are unchanged." />
    </SettingsGroup>,
  );
  expect(screen.getByRole('header', { name: 'Motorcycles and scooters' })).toBeTruthy();
  expect(screen.getByText('Changes which rides appear in Routes.')).toBeTruthy();
  expect(screen.getAllByText('Motorcycle')).toHaveLength(2);
  expect(screen.getByRole('radio', { name: large }).props.accessibilityState.selected).toBe(true);
  expect(screen.getByRole('radio', { name: small }).props.accessibilityState.selected).toBe(false);
  await fireEvent.press(screen.getByRole('radio', { name: small }));
  await fireEvent.press(screen.getByRole('button', { name: `Vehicle details, ${large}` }));
  await fireEvent.press(screen.getByRole('button', { name: 'Help, Vehicle types' }));
  expect(choose).toHaveBeenCalledWith('scooter');
  expect(open).toHaveBeenCalledTimes(1);
  expect(openHelp).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Route directions are unchanged.' })).toBeNull();
});

test('iOS destructive labels use the theme danger colour and retain their action', async () => {
  const open = jest.fn();
  await render(<PlainRow first title="Delete account" danger chevron={false} onPress={open} />);
  expect(screen.getByText('Delete account')).toHaveStyle({ color: colors.danger });
  await fireEvent.press(screen.getByRole('button', { name: 'Delete account' }));
  expect(open).toHaveBeenCalledTimes(1);
});

test('iOS vehicle summaries retain all categories and fall back to existing Android wording', () => {
  expect(riderVehicleSummary('motorcycle_small', 'ios')).toBe('Motorcycle');
  expect(riderVehicleSummary('scooter', 'ios')).toBe('Scooter');
  expect(riderVehicleSummary('van', 'ios')).toBe('Van');
  expect(riderVehicleSummary('car', 'ios')).toBe('Car');
  expect(riderVehicleSummary('motorcycle_small', 'android')).toBe(riderVehicleLabel('motorcycle_small', 'android'));
});

test('switches and segmented radio controls only dispatch their intended action', async () => {
  const toggle = jest.fn();
  const units = jest.fn();
  await render(
    <SettingsGroup>
      <SwitchRow title="Spoken directions" value={false} onValueChange={toggle} />
      <SegmentedRow title="Distance units" value="mi" options={[['mi', 'Miles'], ['km', 'Kilometres']]} onChange={units} />
    </SettingsGroup>,
  );
  await fireEvent(screen.getByLabelText('Spoken directions'), 'valueChange', true);
  await fireEvent.press(screen.getByRole('radio', { name: 'Miles' }));
  expect(units).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('radio', { name: 'Kilometres' }));
  expect(toggle).toHaveBeenCalledWith(true);
  expect(units).toHaveBeenCalledTimes(1);
  expect(units).toHaveBeenCalledWith('km');
});

test('large text and narrow screens show full titles and values, with vertical distance choices', async () => {
  const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 600, scale: 2, fontScale: 2 });
  try {
    await render(<SettingsGroup>
      <CategoryRow title="Map & navigation" value="Rider Comms" icon="map" tint="#123456" onPress={jest.fn()} />
      <PlainRow title="Navigation app" value="Rider Comms" onPress={jest.fn()} />
      <SegmentedRow title="Distance units" value="km" options={[['mi', 'Miles'], ['km', 'Kilometres']]} onChange={jest.fn()} />
      <CheckRow title="Moped" selected onPress={jest.fn()} />
    </SettingsGroup>);
    expect(screen.getByText('Map & navigation').props.numberOfLines).toBeUndefined();
    expect(screen.getAllByText('Rider Comms')).toHaveLength(2);
    for (const value of screen.getAllByText('Rider Comms')) {
      expect(value.props.numberOfLines).toBeUndefined();
      expect(value).toHaveStyle({ maxWidth: '100%', textAlign: 'left' });
    }
    expect(screen.getByTestId('settings-segmented-options')).toHaveStyle({ flexDirection: 'column' });
    expect(screen.getByRole('radio', { name: 'Kilometres' })).toHaveStyle({ width: '100%', minHeight: 48, borderColor: colors.accentInk });
    expect(screen.getByRole('radio', { name: 'Moped' })).toHaveStyle({ backgroundColor: colors.accentSoft });
    expect(screen.getByText('Moped')).toHaveStyle({ color: colors.accentInk, fontWeight: '700' });
  } finally {
    dimensions.mockRestore();
  }
});

test('busy switches stay unavailable and announce their checked and busy state', async () => {
  const toggle = jest.fn();
  await render(<SwitchRow title="Notifications" value busy onValueChange={toggle} />);
  const control = screen.getByLabelText('Notifications');
  expect(control.props.disabled).toBe(true);
  expect(control.props.accessibilityState).toEqual({ checked: true, disabled: true, busy: true });
  expect(toggle).not.toHaveBeenCalled();
});

function luminance(hex: string): number {
  const components = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return components[0] * 0.2126 + components[1] * 0.7152 + components[2] * 0.0722;
}
function contrast(a: string, b: string): number {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
test.each([lightColors, darkColors])('settings selection, notes and controls have readable contrast in both appearances', (palette) => {
  expect(contrast(palette.accentInk, palette.accentSoft)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.textSecondary, palette.surfaceRaised)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.textPrimary, palette.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.danger, palette.surface)).toBeGreaterThanOrEqual(4.5);
});

test('regular text keeps horizontally grouped choices and min touch targets', async () => {
  const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  try {
    await render(<SettingsGroup><CategoryRow title="General" value="Miles" icon="settings" tint="#123456" onPress={jest.fn()} />
      <SegmentedRow title="Distance units" value="mi" options={[['mi', 'Miles'], ['km', 'Kilometres']]} onChange={jest.fn()} /></SettingsGroup>);
    expect(screen.getByRole('button', { name: 'General, Miles' })).toHaveStyle({ minHeight: 48 });
    expect(StyleSheet.flatten(screen.getByTestId('settings-segmented-options').props.style).flexDirection).toBe('row');
  } finally {
    dimensions.mockRestore();
  }
});
