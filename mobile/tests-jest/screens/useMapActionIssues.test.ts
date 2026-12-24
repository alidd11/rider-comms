import { act, renderHook } from '@testing-library/react-native';
import { MAP_ACTION_ISSUE_MS } from '../../src/screens/mapActionIssue';
import { useMapActionIssues } from '../../src/screens/useMapActionIssues';

const offline = { message: 'Check your connection.', tone: 'error' } as const;
const gps = { message: 'Waiting for an accurate fix.', tone: 'warning' } as const;

test('a newer attempt replaces its source only, and expired text clears without touching other controls', async () => {
  jest.useFakeTimers();
  const scope = { current: { key: 'map route 1', enabled: true } };
  const { result, unmount } = await renderHook(() => useMapActionIssues(scope));
  try {
    await act(() => result.current.begin('hazard-report')?.(offline));
    const first = await act(() => result.current.begin('nearby-join'));
    await act(() => result.current.begin('nearby-join')?.(gps));
    await act(() => first?.(offline));
    expect(result.current.issueFor('nearby-join')).toEqual(gps);
    expect(result.current.issueFor('hazard-report')).toEqual(offline);
    await act(() => { result.current.begin('nearby-join'); });
    expect(result.current.issueFor('nearby-join')).toBeNull();
    expect(result.current.issueFor('hazard-report')).toEqual(offline);
    await act(() => { jest.advanceTimersByTime(MAP_ACTION_ISSUE_MS); });
    expect(result.current.issueFor('hazard-report')).toBeNull();
  } finally {
    await unmount();
    jest.useRealTimers();
  }
});

test('leaving and returning to the same map ignores prior requests and does not reuse their banners', async () => {
  const scope = { current: { key: 'same map', enabled: true } };
  const { result, rerender } = await renderHook(() => useMapActionIssues(scope));
  const original = await act(() => result.current.begin('hazard-vote'));
  await act(() => original?.(offline));
  expect(result.current.issueFor('hazard-vote')).toEqual(offline);
  scope.current = { key: 'unfocused', enabled: false };
  await rerender(undefined);
  expect(result.current.begin('hazard-vote')).toBeUndefined();
  scope.current = { key: 'same map', enabled: true };
  await rerender(undefined);
  await act(() => original?.(gps));
  expect(result.current.issueFor('hazard-vote')).toBeNull();
});
