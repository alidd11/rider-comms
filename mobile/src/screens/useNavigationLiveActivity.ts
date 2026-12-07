import * as React from 'react';
import { Platform } from 'react-native';
import * as LiveActivity from 'expo-live-activity';
import {
  NavigationLiveActivity,
  navigationLiveActivityContent,
  rideLiveActivityContent,
  type RideLiveActivityInput,
  type LiveActivityApi,
  type NavigationLiveActivityInput,
} from '../navigationLiveActivity';

const api: LiveActivityApi | null = Platform.OS === 'ios'
  ? {
    startActivity: (state, config) => LiveActivity.startActivity(state, config as LiveActivity.LiveActivityConfig),
    updateActivity: (id, state) => LiveActivity.updateActivity(id, state),
    stopActivity: (id, state) => LiveActivity.stopActivity(id, state),
  }
  : null;

/** Reuse one Lock Screen and Dynamic Island activity across group and navigation modes. */
export function useTripLiveActivity(
  navigation: NavigationLiveActivityInput | null,
  ride: RideLiveActivityInput | null,
  arrived: boolean,
  turnIsClose = false,
): void {
  const activity = React.useRef<NavigationLiveActivity | null>(null);
  if (!activity.current) activity.current = new NavigationLiveActivity(api);
  const previousMode = React.useRef<'navigation' | 'ride' | null>(null);
  const mode = navigation ? 'navigation' : ride ? 'ride' : null;
  const content = navigation
    ? navigationLiveActivityContent(navigation)
    : ride ? rideLiveActivityContent(ride) : null;
  const key = content ? JSON.stringify(content) : null;

  React.useEffect(() => {
    const modeChanged = previousMode.current !== mode;
    previousMode.current = mode;
    if (content) activity.current?.update(content, { urgent: modeChanged || mode === 'ride' || turnIsClose });
    else activity.current?.stop(arrived ? 'You’ve arrived' : undefined);
    // `key` captures every field of `content` that reaches the activity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, mode, arrived, turnIsClose]);

  React.useEffect(() => () => {
    previousMode.current = null;
    activity.current?.stop();
  }, []);
}
