import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform, Pressable, Text, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import type { LinkingOptions, NavigationContainerRefWithCurrent, Theme } from '@react-navigation/native';
import { AuthSplash } from '../auth/AuthContext';
import { parseNavigationLink } from '../navigationLinks';
import { OnboardingScreen, ONBOARDING_COMPLETED_KEY } from '../screens/OnboardingScreen';
import { colors, spacing, type as typography } from '../theme';
import { ANDROID_LAUNCH_URL_DEADLINE_MS, IOS_LAUNCH_URL_DEADLINE_MS, STARTUP_STORAGE_DEADLINE_MS, withNativeDeadline } from './startupDeadline';
import type { RootStackParamList } from './index';

const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['ridercomms://'],
  filter: (url) => parseNavigationLink(url) !== null,
  config: {
    screens: {
      Tabs: {
        screens: {
          Map: {
            path: 'navigate',
            parse: { lat: Number, lon: Number, label: String },
          },
        },
      },
    },
  },
};

const iosLinking: LinkingOptions<RootStackParamList> = {
  ...linking,
  getInitialURL: async () => {
    try {
      return await withNativeDeadline(Linking.getInitialURL(), IOS_LAUNCH_URL_DEADLINE_MS);
    } catch {
      // A failed native launch-link lookup must not prevent normal Map entry.
      return null;
    }
  },
};

const androidLinking: LinkingOptions<RootStackParamList> = {
  ...linking,
  getInitialURL: () => withNativeDeadline(Linking.getInitialURL(), ANDROID_LAUNCH_URL_DEADLINE_MS).catch(() => null),
};

export function AppNavigationContainer({ navigationRef, theme, children }: {
  navigationRef?: NavigationContainerRefWithCurrent<RootStackParamList>;
  theme?: Theme;
  children: React.ReactNode;
}): React.JSX.Element {
  // Keep launch-link lookup bounded without losing live link handling.
  const ios = Platform.OS === 'ios';
  return (
    <NavigationContainer
      ref={navigationRef}
      theme={theme}
      linking={ios ? iosLinking : androidLinking}
      fallback={<AuthSplash testID="startup-navigation-splash" />}
    >
      {children}
    </NavigationContainer>
  );
}

export function OnboardingGate({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [completed, setCompleted] = React.useState<boolean | 'retry' | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let active = true;
    void withNativeDeadline(AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY), STARTUP_STORAGE_DEADLINE_MS)
      .then((value) => { if (active) setCompleted(value === 'true'); })
      .catch(() => { if (active) setCompleted('retry'); });
    return () => { active = false; };
  }, [attempt]);

  if (completed === null) return <AuthSplash testID="startup-setup-splash" />;
  if (completed === 'retry') {
    return <View style={{ flex: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.md, backgroundColor: colors.background }}>
      <Text accessibilityRole="alert" style={typography.body}>Couldn’t load setup. Try again.</Text>
      <Pressable accessibilityRole="button" style={{ alignSelf: 'flex-start', padding: spacing.md }}
        onPress={() => { setCompleted(null); setAttempt((value) => value + 1); }}>
        <Text style={[typography.body, { color: colors.accentInk }]}>Retry setup</Text>
      </Pressable>
    </View>;
  }
  if (!completed) return <OnboardingScreen onDone={() => setCompleted(true)} />;
  return <>{children}</>;
}
