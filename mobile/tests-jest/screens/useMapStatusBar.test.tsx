import * as React from 'react';
import { Platform, StatusBar } from 'react-native';
import { render } from '@testing-library/react-native';
import { useMapStatusBar } from '../../src/screens/useMapStatusBar';

const mockFocused = React.createContext(false);
jest.mock('@react-navigation/native', () => {
  const R: typeof React = jest.requireActual('react');
  return { useFocusEffect: (effect: React.EffectCallback) => {
    const focused = R.useContext(mockFocused);
    R.useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  } };
});

const initialPlatform = Platform.OS;
const entry: ReturnType<typeof StatusBar.pushStackEntry> = {
  barStyle: { value: 'light-content', animated: false },
  hidden: { value: false, animated: false, transition: 'none' },
};
let push: jest.SpyInstance, pop: jest.SpyInstance;
beforeEach(() => {
  Platform.OS = 'ios';
  push = jest.spyOn(StatusBar, 'pushStackEntry').mockReturnValue(entry);
  pop = jest.spyOn(StatusBar, 'popStackEntry').mockImplementation(() => {});
});
afterEach(() => {
  Platform.OS = initialPlatform;
  jest.restoreAllMocks();
});

function VisibleMap({ ready, dark, light }: { ready: boolean; dark: boolean; light: boolean }) {
  useMapStatusBar(ready, dark, light);
  return null;
}
function TestSurface({ focused = true, ready = true, dark = true, light = true }: {
  focused?: boolean; ready?: boolean; dark?: boolean; light?: boolean;
}) {
  return <mockFocused.Provider value={focused}><VisibleMap ready={ready} dark={dark} light={light} /></mockFocused.Provider>;
}

test('uses readable status icons on the focused night map and restores the app style on blur', async () => {
  const view = await render(<TestSurface />);
  expect(push).toHaveBeenLastCalledWith({ barStyle: 'light-content' });
  await view.rerender(<TestSurface focused={false} />);
  expect(pop).toHaveBeenCalledWith(entry);
  await view.rerender(<TestSurface />);
  expect(push).toHaveBeenCalledTimes(2);
  await view.rerender(<TestSurface dark={false} />);
  expect(pop).toHaveBeenCalledTimes(2);
});

test('does not override status icons on Android, the day map, dark app, or loading surface', async () => {
  const view = await render(<TestSurface ready={false} />);
  await view.rerender(<TestSurface dark={false} />);
  await view.rerender(<TestSurface light={false} />);
  Platform.OS = 'android';
  await view.rerender(<TestSurface />);
  expect(push).not.toHaveBeenCalled();
  expect(pop).not.toHaveBeenCalled();
});
