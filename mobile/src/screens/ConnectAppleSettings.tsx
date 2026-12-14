import * as React from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { ApiError, type RiderCommsClient } from '../api/client';
import { createAppleAuthorizationFlow } from '../auth/appleAuthorizationFlow';
import { nativeAppleAuthorization } from '../auth/nativeAppleAuthorization';
import { colors, spacing } from '../theme';
import { styles } from './SettingsScreen.styles';
import { InfoRow, PlainRow } from './SettingsListUi';

type Status = 'ready' | 'connected' | 'unavailable';
type LinkClient = Pick<RiderCommsClient, 'appleLinkStatus' | 'reauthenticate' | 'issueAppleLink' | 'completeAppleLink'>;

export function ConnectAppleSettings({ client }: { client: LinkClient }): React.JSX.Element | null {
  const [status, setStatus] = React.useState<Status | null>(null);
  const [opened, setOpened] = React.useState(false);
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const focus = React.useRef<AbortController | null>(null);
  const attempt = React.useRef<{ cancel(): void } | null>(null);
  useFocusEffect(React.useCallback(() => {
    const active = new AbortController();
    focus.current = active;
    setStatus(null);
    setOpened(false);
    setPassword('');
    setError(null);
    setBusy(false);
    void (async () => {
      try {
        if (!(await nativeAppleAuthorization.available()) || active.signal.aborted) return;
        const result = await client.appleLinkStatus(active.signal);
        if (!active.signal.aborted) setStatus(result.status);
      } catch { /* No link row on an older/offline backend or when disabled. */ }
    })();
    return () => {
      active.abort();
      if (focus.current === active) {
        focus.current = null;
        attempt.current?.cancel();
        attempt.current = null;
      }
    };
  }, [client]));

  function close() {
    if (attempt.current) return;
    setOpened(false);
    setPassword('');
    setError(null);
  }

  async function connect() {
    const active = focus.current;
    if (!active || active.signal.aborted || !opened || status !== 'ready' || !password || attempt.current) return;
    const entered = password;
    setPassword('');
    setError(null);
    setBusy(true);
    let wrongPassword = false;
    const flow = createAppleAuthorizationFlow<{ connected: true }, 'link'>({
      available: nativeAppleAuthorization.available,
      authorize: nativeAppleAuthorization.authorize,
      issue: async (_purpose, signal) => {
        try {
          await client.reauthenticate(entered, signal);
        } catch (failure) {
          wrongPassword = failure instanceof ApiError &&
            (failure.body as { error?: string } | null)?.error === 'invalid_credentials';
          throw failure;
        }
        if (signal.aborted) throw new Error('Linking cancelled');
        return client.issueAppleLink(signal);
      },
      redeem: (proof, signal) => client.completeAppleLink(proof, signal),
    });
    attempt.current = flow;
    const result = await flow.run('link');
    if (active.signal.aborted || attempt.current !== flow) return;
    attempt.current = null;
    setBusy(false);
    if (result.status === 'authenticated' && result.session.connected === true) {
      setStatus('connected');
      setOpened(false);
    } else if (result.status !== 'cancelled') {
      setError(wrongPassword ? 'Incorrect password. Try again.'
        : 'Couldn’t confirm the Apple connection. Try again, or close and reopen Account to check the status.');
    }
  }

  if (status === 'connected') return <InfoRow title="Sign in with Apple connected" />;
  if (status !== 'ready') return null;
  return <>
    <PlainRow title="Connect Apple" onPress={() => setOpened(true)} />
    {opened && <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalSheet} accessibilityViewIsModal>
          <Text style={styles.modalTitle}>Connect Apple</Text>
          <Text style={styles.modalSubtitle}>Add Apple as another way to sign in to this Rider Comms account. Your password sign-in, rides and plan stay the same.</Text>
          <TextInput accessibilityLabel="Rider Comms password" value={password} onChangeText={setPassword}
            secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password" maxLength={128}
            editable={!busy} onSubmitEditing={() => void connect()} style={[styles.sheetInput, { marginHorizontal: 0, marginTop: spacing.md }]} />
          {error && <Text accessibilityRole="alert" style={styles.profileSaveError}>{error}</Text>}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !password, busy }}
            disabled={busy || !password}
            style={[styles.modalDone, (busy || !password) && styles.sheetActionDisabled]} onPress={() => void connect()}>
            <Text style={styles.modalDoneText}>{busy ? 'Connecting…' : 'Continue with Apple'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy}
            style={[styles.modalDone, { backgroundColor: colors.surfaceRaised }, busy && styles.sheetActionDisabled]} onPress={close}>
            <Text style={[styles.modalDoneText, { color: colors.textPrimary }]}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </Modal>}
  </>;
}
