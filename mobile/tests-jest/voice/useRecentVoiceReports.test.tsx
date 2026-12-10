import { act, renderHook } from '@testing-library/react-native';
import { NEARBY_REPORT_WINDOW_MS, useRecentVoiceReports } from '../../src/voice/useRecentVoiceReports';

const t = 1_800_000_000_000;
const names = new Map([['rider-2', 'Maya'], ['token-only', 'Jay']]);
const empty = new Set<string>();

beforeEach(() => jest.useFakeTimers({ now: t }));
afterEach(() => jest.useRealTimers());

test('only connected riders qualify, remain reportable after leaving, then expire', async () => {
  const connected = new Set(['rider-2']);
  const view = await renderHook(({ active }: { active: boolean }) => useRecentVoiceReports('me', active, true, active ? connected : empty, names), { initialProps: { active: true } });
  expect([...view.result.current.peers]).toEqual([['rider-2', 'Maya']]);
  expect(view.result.current.canReport('token-only')).toBe(false);
  expect(view.result.current.canReport('rider-2')).toBe(true);
  await view.rerender({ active: false });
  expect(view.result.current.canReport('rider-2')).toBe(true);
  // A suspended JS timer can't extend the report button's permission.
  jest.setSystemTime(t + NEARBY_REPORT_WINDOW_MS);
  expect(view.result.current.canReport('rider-2')).toBe(false);
  await act(() => jest.runOnlyPendingTimers());
  expect(view.result.current.peers.size).toBe(0);
});

test('updates display names, discards forgotten riders, and resets on a new session or account', async () => {
  const connection = new Set(['rider-2']);
  const unnamed = new Map<string, string>();
  const view = await renderHook(({ active, allowed, rider, named }: { active: boolean; allowed: boolean; rider: string; named: boolean }) =>
    useRecentVoiceReports(rider, active, allowed, active && rider === 'me' ? connection : empty, named ? names : unnamed),
  { initialProps: { active: true, allowed: true, rider: 'me', named: false } });
  expect(view.result.current.peers.get('rider-2')).toBe('Nearby rider');
  await view.rerender({ active: true, allowed: true, rider: 'me', named: true });
  expect(view.result.current.peers.get('rider-2')).toBe('Maya');
  await act(() => { view.result.current.forget('missing'); view.result.current.forget('rider-2'); });
  expect(view.result.current.canReport('rider-2')).toBe(false);
  await view.rerender({ active: false, allowed: false, rider: 'me', named: true });
  expect(view.result.current.peers.size).toBe(0);
  await view.rerender({ active: true, allowed: true, rider: 'me', named: true });
  expect(view.result.current.canReport('rider-2')).toBe(true);
  const staleAlert = view.result.current.canReport;
  await view.rerender({ active: false, allowed: true, rider: 'other', named: true });
  expect(staleAlert('rider-2')).toBe(false);
  expect(view.result.current.peers.size).toBe(0);
});

test('caps the ledger, and joining a fresh session does not inherit earlier peers', async () => {
  const many = new Set(Array.from({ length: 21 }, (_, i) => String(i)));
  const view = await renderHook(({ phase }: { phase: number }) =>
    useRecentVoiceReports('me', phase !== 1, true, phase === 0 ? many : empty, names), { initialProps: { phase: 0 } });
  expect(view.result.current.peers.size).toBe(20);
  expect(view.result.current.canReport('0')).toBe(false);
  await view.rerender({ phase: 1 });
  expect(view.result.current.canReport('1')).toBe(true);
  await view.rerender({ phase: 2 });
  expect(view.result.current.peers.size).toBe(0);
});

test('an open alert loses report permission when its owner screen unmounts', async () => {
  const connected = new Set(['rider-2']);
  const view = await renderHook(() => useRecentVoiceReports('me', true, true, connected, names));
  const staleAlert = view.result.current.canReport;
  expect(staleAlert('rider-2')).toBe(true);
  await view.unmount();
  expect(staleAlert('rider-2')).toBe(false);
});

test('never grants access to report peers without a loaded rider account', async () => {
  const connected = new Set(['rider-2']);
  const view = await renderHook(({ riderId }: { riderId?: string }) =>
    useRecentVoiceReports(riderId, true, true, connected, names), { initialProps: { riderId: undefined } as { riderId?: string } });
  expect(view.result.current.peers.size).toBe(0);
  await act(() => view.result.current.forget('rider-2'));
  expect(view.result.current.canReport('rider-2')).toBe(false);
  await view.rerender({ riderId: 'me' });
  expect(view.result.current.canReport('rider-2')).toBe(true);
  const oldAlert = view.result.current.canReport;
  await view.rerender({ riderId: undefined });
  expect(oldAlert('rider-2')).toBe(false);
  expect(view.result.current.peers.size).toBe(0);
});
