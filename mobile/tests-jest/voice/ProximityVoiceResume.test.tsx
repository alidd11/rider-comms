import { AppState } from 'react-native';
import type { AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useNearbyVoiceAuthorization } from '../../src/voice/useNearbyVoiceAuthorization';

const time = 1_800_000_000_000;
const lease = 60_000;
let changeState: (state: AppStateStatus) => void;
const removeListener = jest.fn();

beforeEach(() => {
  jest.useFakeTimers({ now: time });
  removeListener.mockReset();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    changeState = listener;
    return { remove: removeListener };
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('foreground closes a stale room before a fresh request can authorize, even if timers were suspended', async () => {
  const expired = jest.fn();
  const { result } = await renderHook(() => useNearbyVoiceAuthorization(true, expired));
  expect(result.current.hasAuthorized()).toBe(false);
  await act(() => changeState('active'));
  expect(result.current.resumeVersion).toBe(0);
  expect(result.current.acceptResponse(result.current.startRequest(), lease)).toBe(true);
  expect(result.current.hasAuthorized()).toBe(true);

  jest.setSystemTime(time + lease - 1);
  await act(() => changeState('active'));
  expect(expired).not.toHaveBeenCalled();
  expect(result.current.resumeVersion).toBe(0);

  const pausedRequest = result.current.startRequest();
  jest.setSystemTime(time + lease);
  await act(() => {
    changeState('background');
    expect(expired).not.toHaveBeenCalled();
    changeState('active');
    // No React effect cleanup is needed to fence this late reply.
    expect(result.current.acceptResponse(pausedRequest, lease)).toBe(false);
  });
  expect(expired).toHaveBeenCalledTimes(1);
  expect(result.current.resumeVersion).toBe(1);
  expect(result.current.acceptResponse(result.current.startRequest(), lease)).toBe(true);
});

test('response latency is deducted and a stalled request cannot authorize after the full window', async () => {
  const expired = jest.fn();
  const { result } = await renderHook(() => useNearbyVoiceAuthorization(true, expired));
  const stalled = result.current.startRequest();
  jest.setSystemTime(time + lease);
  expect(result.current.acceptResponse(stalled, lease)).toBe(false);
  expect(result.current.hasAuthorized()).toBe(false);

  const slow = result.current.startRequest();
  jest.setSystemTime(time + lease + 20_000);
  expect(result.current.acceptResponse(slow, lease)).toBe(true);
  await act(() => jest.advanceTimersByTime(39_999));
  expect(expired).not.toHaveBeenCalled();
  await act(() => jest.advanceTimersByTime(1));
  expect(expired).toHaveBeenCalledTimes(1);
  await act(() => changeState('active'));
  expect(result.current.resumeVersion).toBe(1);
});

test('a delayed polling response expires the old lease before accepting replacement', async () => {
  const expired = jest.fn();
  const { result } = await renderHook(() => useNearbyVoiceAuthorization(true, expired));
  expect(result.current.acceptResponse(result.current.startRequest(), lease)).toBe(true);
  jest.setSystemTime(time + lease - 1);
  const refresh = result.current.startRequest();
  jest.setSystemTime(time + lease);
  expect(result.current.acceptResponse(refresh, lease)).toBe(true);
  expect(expired).toHaveBeenCalledTimes(1);
});

test('disabling and unmount clean up listeners, deadlines and pending credentials', async () => {
  const expired = jest.fn();
  const { result, rerender, unmount } = await renderHook(({ active }: { active: boolean }) => useNearbyVoiceAuthorization(active, expired), {
    initialProps: { active: true },
  });
  const prior = result.current.startRequest();
  expect(result.current.acceptResponse(prior, lease)).toBe(true);
  await rerender({ active: false });
  expect(removeListener).toHaveBeenCalledTimes(1);
  expect(result.current.hasAuthorized()).toBe(false);
  expect(result.current.acceptResponse(prior, lease)).toBe(false);
  await act(() => jest.advanceTimersByTime(lease + 1));
  expect(expired).not.toHaveBeenCalled();
  await rerender({ active: true });
  expect(result.current.acceptResponse(result.current.startRequest(), lease)).toBe(true);
  await unmount();
  expect(removeListener).toHaveBeenCalledTimes(2);
  await act(() => jest.advanceTimersByTime(lease + 1));
  expect(expired).not.toHaveBeenCalled();
});
