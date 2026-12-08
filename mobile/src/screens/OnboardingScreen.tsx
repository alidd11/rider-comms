// First-launch onboarding flow — gated on a persisted AsyncStorage
// flag (see navigation/index.tsx) so it's shown once, before the user is
// ever dropped straight into MapScreen. iOS explains location here but
// asks only when a rider first uses a location-dependent feature.
import * as React from 'react';
import { Platform, View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, radii, type, elevation, MIN_TOUCH_TARGET } from '../theme';
import * as Location from 'expo-location';
import { waitForLocationPermissionOrTimeout } from './onboardingLocationPermission';

export const ONBOARDING_COMPLETED_KEY = '@rider-comms/onboarding/completed';

function PrimaryButton({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }): React.JSX.Element {
  return (
    <Pressable accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => [styles.primaryButton, pressed && styles.primaryButtonPressed]}
      onPress={onPress}
    >
      <Text style={styles.primaryButtonText}>{label}</Text>
      <Ionicons name="arrow-forward" size={20} color={colors.accentText} accessible={false} />
    </Pressable>
  );
}

function ValuePropStep({ onNext }: { onNext: () => void }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const verticalInsets = { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.lg };
  const content = (
    <>
      <View style={styles.iconBadge}>
        <MaterialCommunityIcons name="motorbike" size={40} color={colors.accent} />
      </View>
      <View style={styles.copyBlock}>
        <Text style={styles.title} accessibilityRole="header">Rider Comms</Text>
        <Text style={styles.body}>
          {Platform.OS === 'ios'
            ? 'Find your way, ride with your group and stay in touch. A short walkthrough shows you where to start.'
            : 'See which riders in your group are nearby, host or join a ride, and talk over group audio while you ride.'}
        </Text>
      </View>
      <PrimaryButton label="Get started" testID="onboarding-get-started" onPress={onNext} />
    </>
  );
  return Platform.OS === 'ios' ? (
    <ScrollView contentContainerStyle={[styles.step, styles.tourScroll, verticalInsets]} alwaysBounceVertical={false}>
      {content}
    </ScrollView>
  ) : <View style={[styles.step, verticalInsets]}>{content}</View>;
}

const IPHONE_TOUR = [
  {
    title: 'Find your way',
    icon: 'map-outline',
    nextId: 'onboarding-map-next',
    items: [
      ['Where to?', 'Search for a destination on the map, then preview and start directions.'],
      ['Routes', 'Open Routes from the menu to browse suggested rides.'],
      ['Road reports', 'See what’s ahead on the map. Stop safely before using the app to report a hazard.'],
    ],
  },
  {
    title: 'Ride and talk together',
    icon: 'mic-outline',
    nextId: 'onboarding-ride-next',
    items: [
      ['Group Ride', 'Start a private ride or join with the host’s code.'],
      ['Ride voice', 'Turn on voice in the ride controls. You decide when to mute or unmute.'],
      ['Nearby Voice', 'Go live only when you want to talk with riders near you. It’s separate from your private ride.'],
    ],
  },
] as const;

function IPhoneTourStep({ step, onNext }: { step: typeof IPHONE_TOUR[number]; onNext: () => void }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView contentContainerStyle={[styles.step, styles.tourScroll, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.lg }]} alwaysBounceVertical={false}>
      <View style={styles.iconBadge} accessible={false}>
        <Ionicons name={step.icon} size={34} color={colors.accent} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>{step.title}</Text>
      <View style={styles.tourCard}>
        {step.items.map(([label, body]) => (
          <View key={label} style={styles.tourItem}>
            <Text style={type.subheading}>{label}</Text>
            <Text style={type.body}>{body}</Text>
          </View>
        ))}
      </View>
      <PrimaryButton label="Continue" testID={step.nextId} onPress={onNext} />
    </ScrollView>
  );
}

function LocationPrimingStep({ onContinue }: { onContinue: () => Promise<void> }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  if (Platform.OS === 'ios') {
    return (
      <ScrollView contentContainerStyle={[styles.step, styles.tourScroll, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.lg }]} alwaysBounceVertical={false}>
        <View style={styles.iconBadge} accessible={false}>
          <Ionicons name="location-outline" size={34} color={colors.accent} />
        </View>
        <View style={styles.copyBlock}>
          <Text accessibilityRole="header" style={styles.title}>Your location</Text>
          <Text style={styles.body}>We’ll ask when you first use a feature that needs your location, such as directions.</Text>
          <Text style={styles.body}>Your group sees your position only if you share it. Nearby Voice uses location to find riders, but doesn’t show them your exact position.</Text>
        </View>
        <PrimaryButton label="Open map" testID="onboarding-continue" onPress={() => { void onContinue(); }} />
      </ScrollView>
    );
  }
  return (
    <View style={[styles.step, { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.lg }]}>
      <View style={styles.iconBadge}>
        <Ionicons name="location" size={40} color={colors.accent} />
      </View>
      <View style={styles.copyBlock}>
        <Text style={styles.title}>Your location</Text>
        <Text style={styles.body}>
          Location shows where you are on the map and keeps directions going during an active route, even with the
          screen locked.
        </Text>
        <Text style={styles.body}>
          Share your position with your group only if you turn sharing on. Go Live in Nearby finds riders without showing
          them your exact location.
        </Text>
      </View>
      <PrimaryButton label="Continue" testID="onboarding-continue" onPress={() => { void onContinue(); }} />
    </View>
  );
}

export function OnboardingScreen({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [step, setStep] = React.useState(0);
  const ios = Platform.OS === 'ios';
  const stepCount = ios ? 4 : 2;
  const tourStep = ios ? IPHONE_TOUR[step - 1] : undefined;
  const continuing = React.useRef(false);
  const advanceFrom = (expected: number) => {
    setStep(current => current === expected ? current + 1 : current);
  };

  const handleContinue = React.useCallback(async () => {
    if (continuing.current) return;
    continuing.current = true;
    if (Platform.OS !== 'ios') {
      // Keep the Android onboarding flow unchanged for this iOS release.
      await waitForLocationPermissionOrTimeout(
        () => Location.requestForegroundPermissionsAsync(),
        () => Location.getForegroundPermissionsAsync(),
      );
    }
    AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true').catch(() => {
      // Best-effort — if this write fails, onboarding just shows again next
      // launch, which is a minor annoyance, not a broken app.
    });
    onDone();
  }, [onDone]);

  return (
    <View style={styles.container}>
      {step === 0 ? (
        <ValuePropStep onNext={() => advanceFrom(0)} />
      ) : tourStep ? (
        // Mount a fresh native button/accessibility node for each tour page.
        // A delayed press from the previous page must not advance this one.
        <IPhoneTourStep key={tourStep.nextId} step={tourStep} onNext={() => advanceFrom(step)} />
      ) : (
        <LocationPrimingStep onContinue={handleContinue} />
      )}

      <View accessible accessibilityLabel={`Step ${step + 1} of ${stepCount}`} style={styles.dots}>
        {Array.from({ length: stepCount }, (_, index) => (
          <View key={index} style={[styles.dot, step === index && styles.dotActive]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  step: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
    gap: spacing.xl,
  },
  tourScroll: { flexGrow: 1, flex: undefined, gap: spacing.lg },
  tourCard: { padding: spacing.lg, gap: spacing.md, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, backgroundColor: colors.surface },
  tourItem: { gap: spacing.xs },
  iconBadge: {
    width: 88,
    height: 88,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    ...elevation.raised,
  },
  copyBlock: { gap: spacing.md },
  title: { ...type.display, textAlign: 'center' },
  body: { ...type.body, fontSize: 17, lineHeight: 24, textAlign: 'center', color: colors.textSecondary },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.accent,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.lg,
  },
  primaryButtonPressed: { backgroundColor: colors.accentPressed },
  primaryButtonText: { ...type.button, color: colors.accentText },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingBottom: spacing.lg,
  },
  dot: { width: 8, height: 8, borderRadius: radii.pill, backgroundColor: colors.border },
  dotActive: { backgroundColor: colors.accent },
});
