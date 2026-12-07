import { renderHook, act } from '@testing-library/react-native';
import * as LiveActivity from 'expo-live-activity';
import { useTripLiveActivity } from '../../src/screens/useNavigationLiveActivity';
import type { NavigationLiveActivityInput, RideLiveActivityInput } from '../../src/navigationLiveActivity';

jest.mock('expo-live-activity', () => ({
  startActivity: jest.fn(() => 'one-trip'),
  updateActivity: jest.fn(),
  stopActivity: jest.fn(),
}));

const navigation = {
  maneuver: 'turn-left', instruction: 'Turn left', distanceLabel: '400 m',
  arrivalLabel: '', progress: 0.2,
};
const ride = { riderCount: 2 };
type Props = {
  nav: NavigationLiveActivityInput | null;
  ride: RideLiveActivityInput | null;
  arrived?: boolean;
  close?: boolean;
};
function mount(initialProps: Props) {
  return renderHook((p: Props) => useTripLiveActivity(p.nav, p.ride, !!p.arrived, p.close), { initialProps });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
});

afterEach(() => jest.useRealTimers());

it('reuses the same activity and cancels queued turn updates on returning to the ride', async () => {
  const { rerender, unmount } = await mount({ nav: null, ride });
  expect(LiveActivity.startActivity).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Group ride · 2 riders', subtitle: 'Riding together' }), expect.anything(),
  );
  await rerender({ nav: navigation, ride });
  expect(LiveActivity.updateActivity).toHaveBeenLastCalledWith('one-trip', expect.objectContaining({ title: '400 m · Turn left' }));
  await rerender({ nav: { ...navigation, distanceLabel: '390 m' }, ride });
  expect(LiveActivity.updateActivity).toHaveBeenCalledTimes(1);
  await rerender({ nav: null, ride });
  expect(LiveActivity.updateActivity).toHaveBeenLastCalledWith('one-trip', expect.objectContaining({ title: 'Group ride · 2 riders' }));
  await act(async () => { jest.advanceTimersByTime(30_000); });
  expect(LiveActivity.updateActivity).toHaveBeenCalledTimes(2);
  expect(LiveActivity.startActivity).toHaveBeenCalledTimes(1);
  expect(LiveActivity.stopActivity).not.toHaveBeenCalled();
  await rerender({ nav: null, ride: null });
  expect(LiveActivity.stopActivity).toHaveBeenCalledWith('one-trip', expect.objectContaining({ title: 'Group ride · 2 riders' }));
  await unmount();
  expect(LiveActivity.stopActivity).toHaveBeenCalledTimes(1);
});

it('honours close-turn updates and ends a solo trip with its arrival state', async () => {
  const { rerender } = await mount({ nav: navigation, ride: null });
  await rerender({ nav: { ...navigation, distanceLabel: '80 m' }, ride: null, close: true });
  expect(LiveActivity.updateActivity).toHaveBeenLastCalledWith('one-trip', expect.objectContaining({ title: '80 m · Turn left' }));
  await rerender({ nav: null, ride: null, arrived: true });
  expect(LiveActivity.stopActivity).toHaveBeenCalledWith('one-trip', expect.objectContaining({ title: 'You’ve arrived' }));
});


it('clears a queued turn and removes the old arrow and distance when GPS is lost', async () => {
  const { rerender } = await mount({ nav: navigation, ride: null });
  await rerender({ nav: { ...navigation, distanceLabel: '390 m' }, ride: null });
  expect(LiveActivity.updateActivity).not.toHaveBeenCalled();
  await rerender({ nav: { ...navigation, distanceLabel: '390 m', gpsUnavailable: true }, ride: null });
  expect(LiveActivity.updateActivity).toHaveBeenLastCalledWith('one-trip', {
    title: 'GPS unavailable', subtitle: 'Open Rider Comms to check navigation',
  });
  await act(async () => { jest.advanceTimersByTime(15_000); });
  expect(LiveActivity.updateActivity).toHaveBeenCalledTimes(1);
  await rerender({ nav: { ...navigation, distanceLabel: '340 m' }, ride: null });
  expect(LiveActivity.updateActivity).toHaveBeenLastCalledWith('one-trip', expect.objectContaining({
    title: '340 m · Turn left', dynamicIslandImageName: 'nav_left',
  }));
});
