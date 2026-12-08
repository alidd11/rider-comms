import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HAZARD_AUTO_CLOSE_SECONDS, HazardReportSheet } from '../../src/screens/HazardReportSheet';
import { VoiceMuteProvider, useVoiceMute } from '../../src/voice/VoiceMuteContext';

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
