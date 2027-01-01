import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type, pressedFeedback } from '../theme';
import { reportClientError } from './errorReporting';

interface Props {
  /** Short screen name for the report, e.g. 'settings'. Never user content. */
  section: string;
  children: React.ReactNode;
}

interface State {
  failed: boolean;
}

/**
 * Catches a render error in one screen, so a fault in Settings or Friends
 * doesn't reach the app-wide boundary, which would remount every provider
 * and drop the rider's ride, voice and navigation with it. The map, ride
 * and voice live above these screens and keep running.
 */
export class ScreenErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    reportClientError({ error, fatal: false, context: `render:${this.props.section}` });
  }

  private retry = (): void => {
    this.setState({ failed: false });
  };

  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children;
    return <ScreenErrorFallback onRetry={this.retry} />;
  }
}

function ScreenErrorFallback({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const navigation = useNavigation();
  const close = (): void => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Tabs' as never);
  };
  return (
    <View style={styles.container} accessibilityRole="alert">
      <Text style={styles.title}>This page didn’t load</Text>
      <Text style={styles.body}>
        It hit a problem and has been reported. Your ride, voice and navigation are still running.
      </Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.button, pressed && pressedFeedback]}>
        <Text style={styles.buttonText}>Try again</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={close} style={({ pressed }) => [styles.secondary, pressed && pressedFeedback]}>
        <Text style={styles.secondaryText}>Back to the map</Text>
      </Pressable>
    </View>
  );
}

/** Wraps a screen component in its own boundary. */
export function withScreenBoundary<P extends object>(section: string, Screen: React.ComponentType<P>): (props: P) => React.JSX.Element {
  function BoundedScreen(props: P): React.JSX.Element {
    return <ScreenErrorBoundary section={section}><Screen {...props} /></ScreenErrorBoundary>;
  }
  return BoundedScreen;
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md, backgroundColor: colors.background },
  title: { ...type.heading, color: colors.textPrimary, textAlign: 'center' },
  body: { ...type.body, color: colors.textSecondary, textAlign: 'center' },
  button: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.xl, borderRadius: radii.lg, backgroundColor: colors.accent },
  buttonText: { ...type.subheading, color: colors.accentText },
  secondary: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.xl },
  secondaryText: { ...type.subheading, color: colors.accentInk },
});
