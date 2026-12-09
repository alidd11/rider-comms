import * as React from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { rideRefusalMessage } from '../ride/rideErrors';
import { userFacingError } from '../errors/userFacingError';
import { colors, spacing, radii, type, elevation, MIN_TOUCH_TARGET } from '../theme';
import { useRide } from '../ride/RideContext';
import { useMovementSafety } from '../safety/MovementSafetyContext';
import { microphoneErrorMessage, preflightVoiceMicrophone } from '../audio/microphone';
import { RideSafeSurface } from '../safety/RideSafeSurface';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateRide'>;

export function CreateRideScreen(props: Props): React.JSX.Element {
  const { lockedForSafety } = useMovementSafety();
  return lockedForSafety ? <RideSafeSurface /> : <CreateRideScreenContent {...props} />;
}

function CreateRideScreenContent({ navigation }: Props): React.JSX.Element {
  const { startRide } = useRide();
  const { client } = useAuth();
  const { bottom } = useSafeAreaInsets();
  const [loading, setLoading] = React.useState(false);
  const createInFlight = React.useRef(false);
  const [error, setError] = React.useState<string | null>(null);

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
      // Live location is chosen on the ride page once the ride exists.
      await startRide({ rideId, code, isHost: true }, false);
      navigation.goBack();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 403 ? rideRefusalMessage(err, 'host') : userFacingError(err, 'Couldn’t start the ride.'));
    } finally {
      createInFlight.current = false;
      setLoading(false);
    }
  }, [client, navigation, startRide]);

  return (
    <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" style={styles.container} contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing.lg }]} testID="host-ride-scroll">
      <View style={styles.iconBadge}>
        <MaterialCommunityIcons name="motorbike" size={32} color={colors.accent} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>Host a ride</Text>
      <Text style={styles.body}>
        You’ll get a code to share with the riders joining you, and can add or remove riders as host. It
        expires automatically after 12 hours of inactivity. You can choose whether to share your live location
        once the ride has started.
      </Text>

      {error && (
        <View style={styles.errorBox} accessible accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Ionicons name="alert-circle" size={18} color={colors.danger} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={loading ? 'Creating ride' : 'Create ride'}
        accessibilityState={{ disabled: loading, busy: loading }}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, loading && styles.buttonDisabled]}
        onPress={handleCreate}
        disabled={loading}
      >
        {loading ? <ActivityIndicator color={colors.accentText} /> : <Text style={styles.buttonText}>Create Ride</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, padding: spacing.lg, justifyContent: 'center' },
  iconBadge: {
    width: 56,
    height: 56,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
    ...elevation.raised,
  },
  title: { ...type.heading, marginBottom: spacing.sm },
  body: { ...type.body, marginBottom: spacing.lg },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerSurface,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  errorText: { ...type.body, color: colors.danger, flex: 1 },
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
