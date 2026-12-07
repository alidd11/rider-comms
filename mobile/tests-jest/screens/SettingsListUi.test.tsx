import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  CategoryRow, CheckRow, InfoRow, PlainRow, SegmentedRow, SettingsGroup, SettingsHeader, SwitchRow,
} from '../../src/screens/SettingsListUi';
import { riderVehicleLabel } from '../../src/riderPreferences';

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
  const large = riderVehicleLabel('motorcycle_large', 'ios');
  const small = riderVehicleLabel('motorcycle_small', 'ios');
  await render(
    <SettingsGroup compact title="Motorcycles and scooters" note="Changes which rides appear in Routes.">
      <CategoryRow first title="Vehicle details" value={large} icon="bicycle" tint="#8e5cf6" onPress={open} />
      <CheckRow title={large} selected onPress={() => choose('motorcycle_large')} />
      <CheckRow title={small} selected={false} onPress={() => choose('motorcycle_small')} />
      <PlainRow title="Help" value="Vehicle types" onPress={openHelp} />
      <InfoRow title="Route directions are unchanged." />
    </SettingsGroup>,
  );
  expect(screen.getByRole('header', { name: 'Motorcycles and scooters' })).toBeTruthy();
  expect(screen.getByText('Changes which rides appear in Routes.')).toBeTruthy();
  expect(screen.getByRole('radio', { name: large }).props.accessibilityState.selected).toBe(true);
  expect(screen.getByRole('radio', { name: small }).props.accessibilityState.selected).toBe(false);
  await fireEvent.press(screen.getByRole('radio', { name: small }));
  await fireEvent.press(screen.getByRole('button', { name: `Vehicle details, ${large}` }));
  await fireEvent.press(screen.getByRole('button', { name: 'Help, Vehicle types' }));
  expect(choose).toHaveBeenCalledWith('motorcycle_small');
  expect(open).toHaveBeenCalledTimes(1);
  expect(openHelp).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Route directions are unchanged.' })).toBeNull();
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
