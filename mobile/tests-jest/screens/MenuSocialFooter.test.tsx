import * as React from 'react';
import { Alert, Linking, Platform } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MenuSocialFooter } from '../../src/components/MenuSocialFooter';
import { ScreenHeaderAction } from '../../src/components/ScreenHeader';
import { RidingHud } from '../../src/screens/RidingHud';

afterEach(() => jest.restoreAllMocks());

test('opens the configured BTS Labs invite and shows no unconfigured networks', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<MenuSocialFooter />);
  expect(screen.getByRole('header', { name: 'Social' })).toBeTruthy();
  expect(screen.queryByText('Discord')).toBeNull();
  expect(screen.getAllByRole('link')).toHaveLength(1);
  await fireEvent.press(screen.getByRole('link', { name: 'BTS Labs on Discord' }));
  expect(open).toHaveBeenCalledWith('https://discord.gg/fh2DnjpQEj');
});

test('a link failure has a readable message', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<MenuSocialFooter />);
  await fireEvent.press(screen.getByRole('link', { name: 'BTS Labs on Discord' }));
  expect(alert).toHaveBeenCalledWith('Couldn’t open Discord', 'Try again in a moment.');
});

test('reports an unavailable Social. link without hiding Discord', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<MenuSocialFooter showSocial />);
  await fireEvent.press(screen.getByRole('link', { name: 'Social., Beta' }));
  expect(alert).toHaveBeenCalledWith('Couldn’t open Social.', 'Try again in a moment.');
  expect(screen.getByRole('link', { name: 'BTS Labs on Discord' })).toBeTruthy();
});

test('iPhone filters and riding controls are icon-only with named actions and visible safety status', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const onReport = jest.fn();
  const onMute = jest.fn();
  const onFilters = jest.fn();
  await render(<>
    <ScreenHeaderAction open={false} onPress={onFilters} label="Filters" closeLabel="Close filters" icon="options-outline" showLabel />
    <RidingHud top={10} bottom={20} inRide rosterCount={2} speed={25} unitSystem="mi" voiceConnected voiceMuted={false} onToggleMute={onMute} onReport={onReport} />
  </>);
  for (const copy of ['Filters', 'Hazard', 'Mute']) expect(screen.queryByText(copy)).toBeNull();
  expect(screen.getByText('Ride Safe')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Report on the road' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Mute your microphone' }));
  expect(onFilters).toHaveBeenCalledTimes(1);
  expect(onReport).toHaveBeenCalledTimes(1);
  expect(onMute).toHaveBeenCalledTimes(1);
});
