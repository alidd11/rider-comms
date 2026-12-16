import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import type { LinkingOptions, NavigationContainerRefWithCurrent, Theme } from '@react-navigation/native';
import { AuthSplash } from '../auth/AuthContext';
import { parseNavigationLink } from '../navigationLinks';
import { OnboardingScreen, ONBOARDING_COMPLETED_KEY } from '../screens/OnboardingScreen';
import type { RootStackParamList } from './index';

const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['ridercomms://', 'https://alidd11.github.io/rider-comms'],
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

const androidLinking: LinkingOptions<RootStackParamList> = {
  ...linking,
  getInitialURL: () => Linking.getInitialURL(),
};

export function AppNavigationContainer({ navigationRef, theme, children }: {
  navigationRef?: NavigationContainerRefWithCurrent<RootStackParamList>;
  theme?: Theme;
  children: React.ReactNode;
}): React.JSX.Element {
  // The native default bounds the initial URL lookup. An unresolved bridge
  // call after onboarding must not hide the entire first Map screen.
  const ios = Platform.OS === 'ios';
  return (
    <NavigationContainer
      ref={navigationRef}
      theme={theme}
      linking={ios ? linking : androidLinking}
      fallback={ios ? <AuthSplash /> : undefined}
    >
      {children}
    </NavigationContainer>
  );
}

export function OnboardingGate({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [completed, setCompleted] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)
      .then((value) => setCompleted(value === 'true'))
      .catch(() => setCompleted(false));
  }, []);

  if (completed === null) return <AuthSplash />;
  if (!completed) return <OnboardingScreen onDone={() => setCompleted(true)} />;
  return <>{children}</>;
}
