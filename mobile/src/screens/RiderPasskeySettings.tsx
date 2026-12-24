import * as React from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { nativeRiderPasskeys } from '../auth/nativeRiderPasskeys';
import { ApiError, type RiderCommsClient } from '../api/client';
import { colors, spacing } from '../theme';
import { styles } from './SettingsScreen.styles';
import { InfoRow, PlainRow } from './SettingsListUi';

type Client = Pick<RiderCommsClient, 'listPasskeys' | 'reauthenticate' | 'beginPasskeyEnrollment' | 'completePasskeyEnrollment' | 'removePasskey'>;
type Keys = Awaited<ReturnType<Client['listPasskeys']>>['passkeys'];
type Action = { kind: 'add' } | { kind: 'remove'; id: string };

export function RiderPasskeySettings({ client }: { client: Client }): React.JSX.Element | null {
  const [keys, setKeys] = React.useState<Keys | null>(null);
  const [action, setAction] = React.useState<Action | null>(null);
  const [password, setPassword] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const focus = React.useRef<AbortController | null>(null);
  const committing = React.useRef(false);

  useFocusEffect(React.useCallback(() => {
    if (!nativeRiderPasskeys.available()) return;
    const current = new AbortController();
    focus.current = current;
    committing.current = false;
    setKeys(null);
    setAction(null);
    setPassword('');
    setMessage('');
    setBusy(false);
    void client.listPasskeys(current.signal).then(
      (reply) => { if (!current.signal.aborted) setKeys(reply.passkeys); }, () => undefined,
    );
    return () => { current.abort(); focus.current = null; };
  }, [client]));

  function cancel() {
    if (committing.current) return;
    setPassword('');
    setMessage('');
    setAction(null);
  }

  async function apply() {
    const current = focus.current;
    if (!action || !password || !current || current.signal.aborted || committing.current) return;
    const signal = current.signal;
    const entered = password;
    setPassword('');
    setMessage('');
    setBusy(true);
    committing.current = true;
    try {
      await client.reauthenticate(entered, signal);
      if (signal.aborted) return;
      if (action.kind === 'remove') {
        await client.removePasskey(action.id, signal);
        if (!signal.aborted) setKeys((previous) => previous?.filter(({ id }) => id !== action.id) ?? null);
      } else {
        const { options } = await client.beginPasskeyEnrollment(signal);
        if (signal.aborted) return;
        const credential = await nativeRiderPasskeys.authorize(options, 'register');
        if (!credential || signal.aborted) return;
        await client.completePasskeyEnrollment(credential, signal);
        const reply = await client.listPasskeys(signal);
        if (!signal.aborted) setKeys(reply.passkeys);
      }
      if (!signal.aborted) setAction(null);
    } catch (error) {
      if (signal.aborted) return;
      const wrongPassword = error instanceof ApiError && (error.body as { error?: string } | null)?.error === 'invalid_credentials';
      setMessage(wrongPassword ? 'Incorrect password. Try again.' : 'Couldn’t confirm the change. Reopen Account and login to check your passkeys.');
    } finally {
      if (!signal.aborted) { committing.current = false; setBusy(false); }
    }
  }

  if (keys === null) return null;
  const removing = action?.kind === 'remove';
  return <>
    <InfoRow title={keys.length ? 'Passkeys saved to your account' : 'No passkeys added'} />
    {keys.map(({ id, createdAt }, index) => <PlainRow key={id} title={`Remove passkey ${index + 1} · ${new Date(createdAt).toLocaleDateString('en-GB')}`}
      onPress={() => setAction({ kind: 'remove', id })} />)}
    {keys.length < 5 && <PlainRow title="Add a passkey" onPress={() => setAction({ kind: 'add' })} />}
    {action && <Modal visible transparent animationType="fade" onRequestClose={cancel}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalSheet} accessibilityViewIsModal>
          <Text style={styles.modalTitle}>{removing ? 'Remove passkey' : 'Add a passkey'}</Text>
          <Text style={styles.modalSubtitle}>{removing
            ? 'This passkey will no longer sign in to Rider Comms. You can still use your password.'
            : 'Confirm your current password, then use your iPhone to create a passkey. Your password stays available.'}</Text>
          <TextInput accessibilityLabel="Rider Comms password" secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password"
            maxLength={128} value={password} editable={!busy} onChangeText={setPassword} onSubmitEditing={() => void apply()}
            style={[styles.sheetInput, { marginHorizontal: 0, marginTop: spacing.md }]} />
          {message && <Text accessibilityRole="alert" style={styles.profileSaveError}>{message}</Text>}
          <Pressable accessibilityRole="button" disabled={busy || !password} accessibilityState={{ disabled: busy || !password, busy }}
            style={[styles.modalDone, (busy || !password) && styles.sheetActionDisabled]} onPress={() => void apply()}>
            <Text style={styles.modalDoneText}>{busy ? 'Checking…' : removing ? 'Remove passkey' : 'Create passkey'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} style={[styles.modalDone, { backgroundColor: colors.surfaceRaised }]} onPress={cancel}>
            <Text style={[styles.modalDoneText, { color: colors.textPrimary }]}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </Modal>}
  </>;
}
