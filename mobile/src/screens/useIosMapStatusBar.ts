import * as React from 'react';
import { Platform } from 'react-native';

type StatusBarStyle = 'auto' | 'light';
type StackStatusBar = { setOptions: (options: { statusBarStyle: StatusBarStyle }) => void };

/** The iOS native stack owns its status bar. Apple Maps can be dark even
 * when the system appearance is light, and the guidance banner is always
 * dark enough for white glyphs. Restore native automatic appearance when
 * switching tabs so a dark map cannot leak into a light Friends screen. */
export function useIosMapStatusBar(stack: StackStatusBar | undefined, focused: boolean, darkMap: boolean, guidance: boolean): void {
  React.useLayoutEffect(() => {
    if (Platform.OS !== 'ios' || !focused || !stack?.setOptions) return;
    stack.setOptions({ statusBarStyle: darkMap || guidance ? 'light' : 'auto' });
    return () => stack.setOptions({ statusBarStyle: 'auto' });
  }, [stack, focused, darkMap, guidance]);
}
