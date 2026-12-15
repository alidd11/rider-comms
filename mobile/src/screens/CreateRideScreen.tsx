import * as React from 'react';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, AppState, Platform } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { rideRefusalMessage } from '../ride/rideErrors';
import { parseRideHostAllowance, rideHostAllowanceCopy } from '../ride/rideHosting';
import type { RideHostAllowance } from '../ride/rideHosting';
import { userFacingError } from '../errors/userFacingError';
import { colors, spacing, radii, type, elevation, MIN_TOUCH_TARGET } from '../theme';
import { useRide } from '../ride/RideContext';
import { RideLocationChoice, showRideLocationUnavailable } from '../ride/RideLocationChoice';
import { useMovementSafety } from '../safety/MovementSafetyContext';
import { microphoneErrorMessage, preflightVoiceMicrophone } from '../audio/microphone';
import { RideSafeSurface } from '../safety/RideSafeSurface';
import { ScreenHeader } from '../components/ScreenHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateRide'>;

export function CreateRideScreen(props: Props): React.JSX.Element {
  const { lockedForSafety } = useMovementSafety();
  const { top, left, right } = useSafeAreaInsets();
  return (
    <View style={[styles.container, { paddingLeft: left, paddingRight: right }]}>
      <View style={[styles.frameWidth, styles.header, { paddingTop: top + spacing.md }]} testID="host-ride-header">
        <ScreenHeader title="Host a ride" onBack={() => props.navigation.goBack()} />
      </View>
      {lockedForSafety ? <RideSafeSurface /> : <CreateRideScreenContent {...props} />}
    </View>
  );
}

function CreateRideScreenContent({ navigation }: Props): React.JSX.Element {
  const { startRide } = useRide();
  const { client } = useAuth();
  const { bottom } = useSafeAreaInsets();
  const [shareOnCreate, setShareOnCreate] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const createInFlight = React.useRef(false);
  const [error, setError] = React.useState<string | null>(null);
  const [allowance, setAllowance] = React.useState<RideHostAllowance | 'checking' | null>('checking');
  const allowanceRequest = React.useRef<AbortController | null>(null);
  const checkAllowance = React.useCallback(() => {
    allowanceRequest.current?.abort();
    const controller = new AbortController();
    allowanceRequest.current = controller;
    setAllowance('checking');
    void client.getRideHostAllowance(controller.signal).then((result) => {
      if (!controller.signal.aborted) setAllowance(parseRideHostAllowance(result));
    }).catch(() => {
      if (!controller.signal.aborted) setAllowance(null);
    });
  }, [client]);
  React.useEffect(() => {
    checkAllowance();
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkAllowance();
    });
    return () => {
      allowanceRequest.current?.abort();
      foreground.remove();
    };
  }, [checkAllowance]);

  const exhausted = typeof allowance === 'object' && allowance?.mode === 'limited' && allowance.remaining === 0;
  const handleCreate = React.useCallback(async () => {
    if (createInFlight.current) return;
    createInFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      try {
        await preflightVoiceMicrophone();
      } catch (microphoneError) {
        setError(microphoneErrorMessage(microphoneError));
        return;
      }
      const { rideId, code } = await client.createRide();
      const sharing = await startRide({ rideId, code, isHost: true }, shareOnCreate);
      if (shareOnCreate && sharing === false) showRideLocationUnavailable();
      navigation.goBack();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 403 ? rideRefusalMessage(err, 'host') : userFacingError(err, 'Couldn’t start the ride.'));
      if (err instanceof ApiError && (err.body as { error?: unknown } | null)?.error === 'free_ride_host_limit_reached') checkAllowance();
    } finally {
      createInFlight.current = false;
      setLoading(false);
    }
  }, [checkAllowance, client, navigation, shareOnCreate, startRide]);

  return (
    <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto"
      contentInsetAdjustmentBehavior="never" style={styles.container}
      contentContainerStyle={[styles.frameWidth, styles.content, { paddingBottom: bottom + spacing.lg }]} testID="host-ride-scroll">
      <View style={styles.intro}>
        <View style={styles.iconBadge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <MaterialCommunityIcons name="motorbike" size={28} color={colors.accent} />
        </View>
        <Text style={styles.body}>
          Share a code with your riders and manage who joins. Rides expire after 12 hours of inactivity.
          {Platform.OS === 'android' ? ' Choose whether to share your live location once the ride starts.' : null}
        </Text>
      </View>

      <View style={styles.hostingAction} testID="host-ride-action">
        <View style={styles.allowance} testID="hosting-allowance">
          <Text style={styles.allowanceTitle} accessibilityRole="header">Hosting allowance</Text>
          <Text style={styles.allowanceText} accessibilityLiveRegion="polite">{rideHostAllowanceCopy(allowance)}</Text>
          {allowance === null && (
            <Pressable accessibilityRole="button" onPress={checkAllowance} style={styles.allowanceAction}>
              <Text style={styles.allowanceActionText}>Check again</Text>
            </Pressable>
          )}
        </View>

        {error && (
          <RiderStatusBanner tone="error" message={error} />
        )}

        {Platform.OS === 'ios' ? <RideLocationChoice value={shareOnCreate} onChange={setShareOnCreate} disabled={loading} /> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={loading ? 'Creating ride' : exhausted ? 'Check allowance' : 'Create ride'}
          accessibilityState={{ disabled: loading, busy: loading }}
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, loading && styles.buttonDisabled]}
          onPress={exhausted ? checkAllowance : handleCreate}
          disabled={loading}
        >
          {loading ? <ActivityIndicator color={colors.accentText} /> : <Text style={styles.buttonText}>{exhausted ? 'Check allowance' : 'Create Ride'}</Text>}
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" onPress={navigation.goBack} style={[styles.allowanceAction, styles.joinAction]}>
        <Text style={styles.allowanceActionText}>Back to Join a ride</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  frameWidth: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  header: { paddingHorizontal: spacing.md },
  content: { flexGrow: 1, padding: spacing.lg, gap: spacing.md },
  intro: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconBadge: {
    width: 48,
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.raised,
  },
  body: { ...type.body, flex: 1, color: colors.textSecondary },
  hostingAction: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.md, gap: spacing.md, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
  allowance: { gap: spacing.xs },
  allowanceTitle: { ...type.body, color: colors.textPrimary, fontWeight: '700' },
  allowanceText: { ...type.body, color: colors.textSecondary },
  allowanceAction: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  allowanceActionText: { ...type.body, color: colors.accent, fontWeight: '600' },
  joinAction: { alignSelf: 'center', marginTop: spacing.xs },
  button: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.accent,
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: { backgroundColor: colors.accentPressed },
  buttonDisabled: { opacity: 0.7 },
  buttonText: { ...type.button, color: colors.accentText },
});
