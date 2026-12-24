import { Platform } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import { useIosMapStatusBar } from '../../src/screens/useIosMapStatusBar';

afterEach(() => jest.restoreAllMocks());

test('iPhone native stack owns night browsing and guidance status bar and resets on tab blur', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const stack = { setOptions: jest.fn() };
  const view = await renderHook(({ focused, darkMap, guidance }: { focused: boolean; darkMap: boolean; guidance: boolean }) => useIosMapStatusBar(stack, focused, darkMap, guidance),
    { initialProps: { focused: true, darkMap: false, guidance: false } });
  expect(stack.setOptions).toHaveBeenLastCalledWith({ statusBarStyle: 'auto' });
  await view.rerender({ focused: true, darkMap: true, guidance: false });
  expect(stack.setOptions).toHaveBeenLastCalledWith({ statusBarStyle: 'light' });
  await view.rerender({ focused: false, darkMap: true, guidance: false });
  expect(stack.setOptions).toHaveBeenLastCalledWith({ statusBarStyle: 'auto' });
  await view.rerender({ focused: true, darkMap: false, guidance: true });
  expect(stack.setOptions).toHaveBeenLastCalledWith({ statusBarStyle: 'light' });
  await view.unmount();
  expect(stack.setOptions).toHaveBeenLastCalledWith({ statusBarStyle: 'auto' });
});

test('Android status bar is not changed by the iPhone map hook', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const stack = { setOptions: jest.fn() };
  await renderHook(() => useIosMapStatusBar(stack, true, true, true));
  expect(stack.setOptions).not.toHaveBeenCalled();
});
