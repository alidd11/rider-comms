import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { BrowseMapFix } from '../../src/screens/useBrowseMapLocation';
import { nextGuidedRideStop, useGuidedRideStop } from '../../src/screens/useGuidedRideStop';

const arrival = 100_000;
const stopped = (timestamp: number, overrides: Partial<BrowseMapFix> = {}): BrowseMapFix => ({
  lat: 51.5, lon: -0.1, accuracy: 5, speedMps: 0, timestamp, ...overrides,
});

beforeEach(() => {
  AppState.currentState = 'active';
  jest.useFakeTimers();
  jest.setSystemTime(arrival);
});
afterEach(() => { jest.useRealTimers(); });

test.each([
  ['before arrival', stopped(arrival - 1)],
  ['from the future', stopped(arrival + 1)],
  ['inaccurate', stopped(arrival, { accuracy: 90 })],
  ['moving', stopped(arrival, { speedMps: 0.6 })],
  ['speed unknown', stopped(arrival, { speedMps: null })],
  ['speed out of range', stopped(arrival, { speedMps: -1 })],
  ['GPS unavailable', null],
])('does not use a %s sample as proof of a stop', (_case, fix) => {
  expect(nextGuidedRideStop(null, arrival, fix, arrival)).toBeNull();
});

test('does not combine evidence from different arrivals, old gaps, or duplicate samples', () => {
  const first = nextGuidedRideStop(null, arrival, stopped(arrival), arrival);
  expect(nextGuidedRideStop(first, arrival, stopped(arrival), arrival)).toBe(first);
  expect(nextGuidedRideStop(first, arrival, stopped(arrival + 5_000), arrival + 5_000))
    .toMatchObject({ firstAt: arrival + 5_000 });
  expect(nextGuidedRideStop(first, arrival + 1, stopped(arrival + 1), arrival + 1))
    .toMatchObject({ firstAt: arrival + 1 });
  expect(nextGuidedRideStop(first, arrival, stopped(arrival), arrival + 5_000)).toBeNull();
});

type Props = { ended: number | null; fix: BrowseMapFix | null };
const setup = () => renderHook(({ ended, fix }: Props) => useGuidedRideStop(ended, fix), {
  initialProps: { ended: arrival, fix: stopped(arrival) } as Props,
});

test('confirmation takes a sustained stop and expires without another fresh sample', async () => {
  const { result, rerender } = await setup();
  expect(result.current()).toBe(false);
  jest.setSystemTime(arrival + 2_000);
  await rerender({ ended: arrival, fix: stopped(arrival + 2_000) });
  expect(result.current()).toBe(false);
  jest.setSystemTime(arrival + 3_000);
  await rerender({ ended: arrival, fix: stopped(arrival + 3_000) });
  expect(result.current()).toBe(true);
  const hadProof = result.current;
  await act(() => jest.advanceTimersByTime(5_000));
  expect(result.current()).toBe(false);
  expect(hadProof()).toBe(false); // press-time check, not only a hidden button
});

test('motion, backgrounding and a blurred arrival must not permit an immediate save', async () => {
  const { result, rerender } = await setup();
  jest.setSystemTime(arrival + 3_000);
  await rerender({ ended: arrival, fix: stopped(arrival + 3_000) });
  expect(result.current()).toBe(true);
  AppState.currentState = 'background';
  expect(result.current()).toBe(false);
  AppState.currentState = 'active';
  await rerender({ ended: arrival, fix: stopped(arrival + 3_000, { speedMps: 3 }) });
  expect(result.current()).toBe(false);
  await rerender({ ended: null, fix: null });
  expect(result.current()).toBe(false);
  await rerender({ ended: arrival, fix: stopped(arrival + 3_000) });
  expect(result.current()).toBe(false);
});
