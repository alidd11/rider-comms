import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HAZARD_AUTO_CLOSE_SECONDS, HazardReportSheet } from '../../src/screens/HazardReportSheet';
import { VoiceMuteProvider, useVoiceMute } from '../../src/voice/VoiceMuteContext';

import { NavigationNightContext } from '../../src/navigationTone';
import { darkColors } from '../../src/theme';
import { mapSheetSurface } from '../../src/screens/mapSheetSurface';

const SAFE_AREA_METRICS = {
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
  frame: { x: 0, y: 0, width: 320, height: 640 },
};

describe('HazardReportSheet', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('closes itself when no hazard is picked, matching the PWA', async () => {
    const onClose = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HazardReportSheet visible onClose={onClose} onReport={jest.fn()} />
      </SafeAreaProvider>,
    );
    expect(screen.getByText(`Closes in ${HAZARD_AUTO_CLOSE_SECONDS} seconds if you don’t pick one.`)).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(3_000); });
    expect(screen.getByText(`Closes in ${HAZARD_AUTO_CLOSE_SECONDS - 3} seconds if you don’t pick one.`)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime((HAZARD_AUTO_CLOSE_SECONDS - 3) * 1_000); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('gives a parked rider time to read and dismiss without a countdown', async () => {
    const onClose = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HazardReportSheet visible stayOpenWhileParked onClose={onClose} onReport={jest.fn()} />
      </SafeAreaProvider>,
    );
    expect(screen.queryByText(/Closes in/)).toBeNull();
    await act(async () => { jest.advanceTimersByTime(30_000); });
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Close report sheet' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes an open parked picker as soon as parked evidence is lost', async () => {
    const onClose = jest.fn();
    const onReport = jest.fn();
    function sheet(visible: boolean, parked: boolean) {
      return (
        <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
          <HazardReportSheet visible={visible} stayOpenWhileParked={parked} onClose={onClose} onReport={onReport} />
        </SafeAreaProvider>
      );
    }
    const { rerender } = await render(sheet(true, true));
    await rerender(sheet(true, false));
    expect(onClose).toHaveBeenCalledTimes(1);
    await rerender(sheet(false, false));
    await rerender(sheet(true, false));
    expect(screen.getByText(/Closes in 10 seconds/)).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onReport).not.toHaveBeenCalled();
  });

  it('keeps one-tap category selection separate from dismissing the sheet', async () => {
    const onClose = jest.fn();
    const onReport = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HazardReportSheet visible onClose={onClose} onReport={onReport} />
      </SafeAreaProvider>,
    );
    expect(screen.getAllByRole('button')).toHaveLength(7);
    await fireEvent.press(screen.getByText('Mobile speed camera'));
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onReport).toHaveBeenCalledWith('camera');
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Close report sheet' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReport).toHaveBeenCalledTimes(1);
  });

  it('doesn’t run the countdown while hidden', async () => {
    const onClose = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HazardReportSheet visible={false} onClose={onClose} onReport={jest.fn()} />
      </SafeAreaProvider>,
    );
    await act(async () => { jest.advanceTimersByTime(30_000); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('only sends a map report after deliberate confirmation', async () => {
    const onReport = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HazardReportSheet visible confirmBeforeSending onClose={jest.fn()} onReport={onReport} />
      </SafeAreaProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Hidden police' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Police checkpoint' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Police' }));
    expect(screen.getByRole('button', { name: 'Hidden police' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Police checkpoint' }));
    expect(screen.getByRole('header', { name: 'Report police checkpoint?' })).toBeTruthy();
    expect(onReport).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Choose another type' }));
    await fireEvent.press(screen.getByRole('button', { name: 'All report types' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Road closure' }));
    expect(onReport).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onReport).toHaveBeenCalledWith('road_closure');
  });

  it('preserves the exact police subtype after confirming', async () => {
    const onReport = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <HazardReportSheet visible confirmBeforeSending onClose={jest.fn()} onReport={onReport} />
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Police' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Hidden police' }));
    expect(onReport).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
    expect(onReport).toHaveBeenCalledWith('hidden_police');
  });

  it('drops an unconfirmed map report when the sheet closes', async () => {
    const onReport = jest.fn();
    function sheet(visible: boolean) {
      return (
        <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
          <HazardReportSheet visible={visible} confirmBeforeSending onClose={jest.fn()} onReport={onReport} />
        </SafeAreaProvider>
      );
    }
    const { rerender } = await render(sheet(true));
    await fireEvent.press(screen.getByRole('button', { name: 'Accident' }));
    await rerender(sheet(false));
    await rerender(sheet(true));
    expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
    expect(onReport).not.toHaveBeenCalled();
  });
});

function MuteProbe(): React.JSX.Element {
  const { muted, toggleMuted, voiceConnected, reportConnected } = useVoiceMute();
  return (
    <>
      <Text>{`muted:${muted} connected:${voiceConnected}`}</Text>
      <Pressable accessibilityRole="button" onPress={toggleMuted}><Text>toggle</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => reportConnected('ride', true)}><Text>ride-on</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => reportConnected('ride', false)}><Text>ride-off</Text></Pressable>
    </>
  );
}

describe('VoiceMuteContext', () => {
  it('shares one mute across voice surfaces and tracks whether any room is connected', async () => {
    await render(<VoiceMuteProvider><MuteProbe /></VoiceMuteProvider>);
    expect(screen.getByText('muted:false connected:false')).toBeTruthy();
    await fireEvent.press(screen.getByText('ride-on'));
    await fireEvent.press(screen.getByText('toggle'));
    expect(screen.getByText('muted:true connected:true')).toBeTruthy();
    await fireEvent.press(screen.getByText('ride-off'));
    expect(screen.getByText('muted:true connected:false')).toBeTruthy();
  });
});

test('iPhone uses the same panel surface as Discover', async () => {
  const savedPlatform = Platform.OS;
  Platform.OS = 'ios';
  try {
    const view = await render(<SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}><HazardReportSheet visible onClose={jest.fn()} onReport={jest.fn()} /></SafeAreaProvider>);
    const surface = view.getByTestId('hazard-report-surface');
    expect(StyleSheet.flatten(surface.props.style)).toMatchObject({
      ...StyleSheet.flatten(mapSheetSurface.shape),
      ...StyleSheet.flatten(mapSheetSurface.fill),
    });
    await view.unmount();
  } finally {
    Platform.OS = savedPlatform;
  }
});


it('uses the map night palette for the parked report picker', async () => {
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <NavigationNightContext.Provider value>
        <HazardReportSheet visible stayOpenWhileParked onClose={jest.fn()} onReport={jest.fn()} />
      </NavigationNightContext.Provider>
    </SafeAreaProvider>,
  );
  expect(StyleSheet.flatten(screen.getByTestId('hazard-report-surface').props.style)).toMatchObject({
    backgroundColor: darkColors.background,
    borderColor: darkColors.border,
  });
});
