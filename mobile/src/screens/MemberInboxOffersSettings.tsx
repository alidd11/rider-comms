import * as React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, spacing, type } from '../theme';
import { SettingsGroup, SwitchRow } from './SettingsListUi';

export function MemberInboxOffersSettings(): React.JSX.Element | null {
  const { riderId, client } = useAuth();
  return riderId ? <OfferPreference key={riderId} client={client} /> : null;
}

function OfferPreference({ client }: { client: ReturnType<typeof useAuth>['client'] }) {
  const [offersEnabled, setOffersEnabled] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const operation = React.useRef<object | null>(null);

  const saveOrLoad = React.useCallback(async (next?: boolean) => {
    if (operation.current) return;
    const current = {};
    operation.current = current;
    setBusy(true);
    setError(null);
    try {
      const preference = await (next === undefined ? client.getMemberInbox() : client.setMemberInboxOffers(next));
      if (operation.current === current) setOffersEnabled(preference.offersEnabled);
    } catch (cause) {
      if (operation.current !== current) return;
      // A failed request may have reached the server. Recheck instead of
      // letting an unconfirmed value look saved or inviting a duplicate write.
      setOffersEnabled(null);
      setError(cause instanceof ApiError && cause.status === 404
        ? 'Inbox preferences aren’t available yet.'
        : 'Couldn’t confirm your inbox preference.');
    } finally {
      if (operation.current === current) {
        operation.current = null;
        setBusy(false);
      }
    }
  }, [client]);

  React.useEffect(() => {
    void saveOrLoad();
    return () => { operation.current = null; };
  }, [saveOrLoad]);

  return (
    <SettingsGroup title="Inbox" note="Offers only appear in your inbox. You’ll still get service updates when offers are off.">
      {offersEnabled !== null ? (
        <SwitchRow first title="Show offers" value={offersEnabled} busy={busy} disabled={busy} onValueChange={(value) => void saveOrLoad(value)} />
      ) : error ? (
        <View style={styles.row}>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.message}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void saveOrLoad()} style={({ pressed }) => [styles.retry, pressed && pressedFeedback]}>
            <Text style={styles.retryLabel}>Retry inbox preference</Text>
          </Pressable>
        </View>
      ) : (
        <ActivityIndicator accessibilityLabel="Loading inbox preference" color={colors.accent} style={styles.row} />
      )}
    </SettingsGroup>
  );
}

const styles = StyleSheet.create({
  row: { padding: spacing.md },
  message: { ...type.body, color: colors.textPrimary },
  retry: { justifyContent: 'center', alignSelf: 'flex-start', minHeight: MIN_TOUCH_TARGET },
  retryLabel: { ...type.button, color: colors.accentInk },
});
