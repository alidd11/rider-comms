// First-launch onboarding flow — gated on a persisted AsyncStorage
// flag (see navigation/index.tsx) so it's shown once, before the user is
// ever dropped straight into MapScreen. iOS explains location here but
// asks only when a rider first uses a location-dependent feature.
import * as React from 'react';
import { Platform, View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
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

function IPhoneOnboardingPage({
  children, pageId, step, onBack, onNext, nextId, nextLabel = 'Continue',
}: {
  children: React.ReactNode;
  pageId: string;
  step: number;
  onBack?: () => void;
  onNext: () => void;
  nextId: string;
  nextLabel?: string;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.tourPage, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <ScrollView
        alwaysBounceHorizontal={false}
        overScrollMode="auto"
        testID={pageId + '-content'}
        style={styles.tourViewport}
        contentContainerStyle={[styles.step, styles.tourScroll, { paddingTop: insets.top + spacing.lg }]}
        alwaysBounceVertical={false}
      >
        {children}
      </ScrollView>
      <View style={[styles.tourFooter, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
        <Text style={styles.tourProgress}>Step {step} of 4</Text>
        <View style={styles.tourActions} testID="onboarding-tour-actions">
          {onBack && (
            <Pressable accessibilityRole="button" accessibilityLabel="Back" testID="onboarding-tour-back" onPress={onBack}
              style={({ pressed }) => [styles.tourBack, pressed && styles.tourBackPressed]}>
              <Text style={styles.tourBackText}>Back</Text>
            </Pressable>
          )}
          <View style={styles.tourNext}>
            <PrimaryButton label={nextLabel} testID={nextId} onPress={onNext} />
          </View>
        </View>
      </View>
    </View>
  );
}

function WelcomeContent(): React.JSX.Element {
  return (
    <>
      <View style={styles.iconBadge}>
        <MaterialCommunityIcons name="motorbike" size={40} color={colors.accentInk} accessible={false} />
      </View>
      <View style={styles.copyBlock}>
        <Text style={styles.title} accessibilityRole="header" testID="onboarding-welcome-title">Rider Comms</Text>
        <Text style={styles.body}>
          {Platform.OS === 'ios'
            ? 'Search for a destination, start a group ride, or turn on voice.'
            : 'Find riders nearby, start or join a group ride, and talk to your group during a ride.'}
        </Text>
      </View>
    </>
  );
}

function ValuePropStep({ onNext }: { onNext: () => void }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.step, { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.lg }]}>
      <WelcomeContent />
      <PrimaryButton label="Get started" testID="onboarding-get-started" onPress={onNext} />
    </View>
  );
}

const IPHONE_TOUR = [
  {
    title: 'Search and directions',
    pageId: 'onboarding-map',
    icon: 'map-outline',
    nextId: 'onboarding-map-next',
    items: [
      ['Where to?', 'Search for an address or place, preview the route, then start directions.'],
      ['Routes', 'Open Routes from the menu to browse suggested rides.'],
      ['Road reports', 'See what’s ahead on the map. Stop safely before using the app to report a hazard.'],
    ],
  },
  {
    title: 'Group rides and voice',
    pageId: 'onboarding-ride',
    icon: 'mic-outline',
    nextId: 'onboarding-ride-next',
    items: [
      ['Group Ride', 'Open Group Ride from the map to host a private ride or join with a code.'],
      ['Ride voice', 'Turn on voice in the ride controls. You decide when to mute or unmute.'],
      ['Nearby Voice', Platform.OS === 'ios'
        ? 'Start directions, then tap Nearby to join. It stays off until you join and ends when your route ends.'
        : 'Go live only when you want to talk with riders near you. It’s separate from your private ride.'],
    ],
  },
] as const;

function IPhoneTourContent({ step }: { step: typeof IPHONE_TOUR[number] }): React.JSX.Element {
  return (
    <>
      <View style={styles.iconBadge} accessible={false}>
        <Ionicons name={step.icon} size={34} color={colors.accentInk} accessible={false} />
      </View>
      <Text accessibilityRole="header" testID={step.pageId + '-title'} style={styles.title}>{step.title}</Text>
      <View style={styles.tourCard}>
        {step.items.map(([label, body]) => (
          <View key={label} style={styles.tourItem}>
            <Text style={type.subheading}>{label}</Text>
            <Text style={type.body}>{body}</Text>
          </View>
        ))}
      </View>
    </>
  );
}

function IPhoneLocationContent(): React.JSX.Element {
  return (
    <>
      <View style={styles.iconBadge} accessible={false}>
        <Ionicons name="location-outline" size={34} color={colors.accentInk} accessible={false} />
      </View>
      <View style={styles.copyBlock}>
        <Text accessibilityRole="header" testID="onboarding-location-title" style={styles.title}>Your location</Text>
        <Text style={styles.body}>We’ll ask when you first use a feature that needs your location, such as directions. You can still open the map and search for a destination without granting location access.</Text>
        <Text style={styles.body}>Your group sees your position only if you share it. Nearby Voice uses location to find riders, but doesn’t show them your exact position.</Text>
      </View>
    </>
  );
}

function LocationPrimingStep({ onContinue }: { onContinue: () => Promise<void> }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.step, { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.lg }]}>
      <View style={styles.iconBadge}>
        <Ionicons name="location" size={40} color={colors.accentInk} />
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
  const [androidStep, setAndroidStep] = React.useState(0);
  const [iphonePage, setIPhonePage] = React.useState({ step: 0 });
  const activeIPhonePage = React.useRef(iphonePage);
  const tourMounted = React.useRef(false);
  const ios = Platform.OS === 'ios';
  const step = ios ? iphonePage.step : androidStep;
  const stepCount = 2;
  const tourStep = ios ? IPHONE_TOUR[step - 1] : undefined;
  const continuing = React.useRef(false);

  React.useLayoutEffect(() => {
    tourMounted.current = true;
    return () => { tourMounted.current = false; };
  }, []);

  // Each rendered iPhone page owns its actions only while it is current.
  // Use a fresh page identity even when returning to the same numbered step,
  // and retire it before scheduling the render so queued taps cannot move
  // it a second time or finish onboarding after the rider has gone Back.
  const moveIPhone = (direction: -1 | 1) => {
    if (!tourMounted.current || continuing.current || activeIPhonePage.current !== iphonePage) return;
    const next = { step: iphonePage.step + direction };
    if (next.step < 0 || next.step > 3) return;
    activeIPhonePage.current = next;
    setIPhonePage(next);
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

  if (ios) {
    const pageId = step === 0 ? 'onboarding-welcome' : tourStep?.pageId ?? 'onboarding-location';
    const nextId = step === 0 ? 'onboarding-get-started' : tourStep?.nextId ?? 'onboarding-continue';
    return (
      <View style={styles.container}>
        {/* Remount the scroll viewport and accessibility nodes when the page changes. */}
        <IPhoneOnboardingPage key={pageId} pageId={pageId} step={step + 1} nextId={nextId}
          nextLabel={step === 0 ? 'Get started' : tourStep ? 'Continue' : 'Open map'}
          onBack={step > 0 ? () => moveIPhone(-1) : undefined}
          onNext={step === 3 ? () => {
            if (tourMounted.current && activeIPhonePage.current === iphonePage) void handleContinue();
          } : () => moveIPhone(1)}>
          {step === 0 ? <WelcomeContent /> : tourStep ? <IPhoneTourContent step={tourStep} /> : <IPhoneLocationContent />}
        </IPhoneOnboardingPage>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {step === 0 ? <ValuePropStep onNext={() => setAndroidStep(current => current === 0 ? 1 : current)} /> : <LocationPrimingStep onContinue={handleContinue} />}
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
  tourPage: { flex: 1 },
  tourViewport: { flex: 1 },
  tourScroll: { flexGrow: 1, flex: undefined, gap: spacing.lg, paddingBottom: spacing.lg },
  tourFooter: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm, backgroundColor: colors.background },
  tourProgress: { ...type.body, color: colors.textSecondary, textAlign: 'center' },
  tourActions: { flexDirection: 'row', gap: spacing.sm, alignItems: 'stretch' },
  tourBack: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radii.lg },
  tourBackPressed: { backgroundColor: colors.surface },
  tourBackText: { ...type.button, color: colors.textPrimary },
  tourNext: { flex: 1 },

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
    paddingVertical: spacing.sm,
  },
  primaryButtonPressed: { backgroundColor: colors.accentPressed },
  primaryButtonText: { ...type.button, color: colors.accentText, flexShrink: 1, textAlign: 'center' },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingBottom: spacing.lg,
  },
  dot: { width: 8, height: 8, borderRadius: radii.pill, backgroundColor: colors.border },
  dotActive: { backgroundColor: colors.accent },
});
