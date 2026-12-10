import * as React from 'react';
import { Platform, StatusBar } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

/** The night map can be dark even while the rest of iOS is set to Light. */
export function useMapStatusBar(readyMapVisible: boolean, mapIsDark: boolean, appIsLight: boolean): void {
  useFocusEffect(React.useCallback(() => {
    if (Platform.OS !== 'ios' || !readyMapVisible || !mapIsDark || !appIsLight) return undefined;
    const entry = StatusBar.pushStackEntry({ barStyle: 'light-content' });
    return () => StatusBar.popStackEntry(entry);
  }, [appIsLight, mapIsDark, readyMapVisible]));
}
