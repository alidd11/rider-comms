import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useAppInForeground } from '../src/useAppInForeground';

function emitAppState(state: string) {
  for (const [type, listener] of (AppState.addEventListener as jest.Mock).mock.calls) {
    if (type === 'change') (listener as (next: string) => void)(state);
  }
}

afterEach(() => {
  AppState.currentState = 'active';
  (AppState.addEventListener as jest.Mock).mockClear();
});

test('starts from the current app state', async () => {
  AppState.currentState = 'background';
  expect((await renderHook(() => useAppInForeground())).result.current).toBe(false);
  AppState.currentState = 'active';
  expect((await renderHook(() => useAppInForeground())).result.current).toBe(true);
});

test('follows the app into the background and back; a brief iOS "inactive" stays in the foreground', async () => {
  AppState.currentState = 'active';
  const { result } = await renderHook(() => useAppInForeground());
  await act(async () => emitAppState('inactive'));
  expect(result.current).toBe(true);
  await act(async () => emitAppState('background'));
  expect(result.current).toBe(false);
  await act(async () => emitAppState('active'));
  expect(result.current).toBe(true);
});
