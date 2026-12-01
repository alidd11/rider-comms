import * as React from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/**
 * False while the app is in the background (home screen, another app, or
 * locked with Nearby Voice keeping it alive on Android). Work that only feeds
 * what is on screen pauses then and catches up on return. iOS "inactive"
 * (Control Centre, an incoming call banner) counts as foreground: it is brief
 * and the screen is still showing the app.
 */
export function useAppInForeground(): boolean {
  const [foreground, setForeground] = React.useState(AppState.currentState !== 'background');
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (state: AppStateStatus) => {
      setForeground(state !== 'background');
    });
    return () => subscription.remove();
  }, []);
  return foreground;
}
