import * as React from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';
import type { File } from 'expo-file-system';
import { createTemporaryAccountExport } from '../security/accountExportFiles';
import { createAppleAuthorizationFlow } from '../auth/appleAuthorizationFlow';
import { nativeAppleAuthorization } from '../auth/nativeAppleAuthorization';
import { ApiError, type RiderCommsClient } from '../api/client';
import { colors, spacing } from '../theme';
import { styles } from './SettingsScreen.styles';

export function useAccountConfirmation(
  client: Pick<RiderCommsClient, 'getMe' | 'reauthenticate' | 'issueAppleStepUp' | 'completeAppleStepUp' | 'exportAccountData'>,
  deleteAccount: () => Promise<void>,
) {
  const [sensitiveAction, setSensitiveAction] = React.useState<'export' | 'delete' | null>(null);
  const [sensitivePassword, setSensitivePassword] = React.useState('');
  const [sensitiveError, setSensitiveError] = React.useState<string | null>(null);
  const [sensitiveBusy, setSensitiveBusy] = React.useState(false);
  const [confirmationMethod, setConfirmationMethod] = React.useState<'apple' | 'password' | 'checking' | 'unavailable'>('checking');
  const confirmationRequest = React.useRef(0);
  const currentApple = React.useRef<ReturnType<typeof createAppleAuthorizationFlow<{ reauthenticated: true }, 'step_up'>> | null>(null);
  const actionInProgress = React.useRef(false);
  React.useLayoutEffect(() => {
    // An offline session refresh can replace the client while confirmation
    // is open. Close that sheet so its password or Apple result cannot carry
    // over to the refreshed client.
    setSensitiveAction(null);
    setSensitivePassword('');
    setSensitiveError(null);
    setSensitiveBusy(false);
    return () => {
      confirmationRequest.current += 1;
      const flow = currentApple.current;
      currentApple.current = null;
      actionInProgress.current = false;
      flow?.cancel();
    };
  }, [client]);

  function startSensitiveAction(action: 'export' | 'delete') {
    if (sensitiveBusy || actionInProgress.current) return;
    setSensitivePassword('');
    setSensitiveError(null);
    setSensitiveAction(action);
    setConfirmationMethod('checking');
    const request = ++confirmationRequest.current;
    void client.getMe().then(({ confirmationMethod: method }) => {
      if (confirmationRequest.current === request) setConfirmationMethod(method === null ? 'unavailable' : method ?? 'password');
    }).catch(() => {
      if (confirmationRequest.current === request) setConfirmationMethod('unavailable');
    });
  }

  function cancelSensitiveAction() {
    if (sensitiveBusy || actionInProgress.current) return;
    confirmationRequest.current++;
    setSensitivePassword('');
    setSensitiveError(null);
    setSensitiveAction(null);
  }

  async function submitSensitiveAction() {
    if (!sensitiveAction || sensitiveBusy || actionInProgress.current ||
        (confirmationMethod !== 'apple' && (confirmationMethod !== 'password' || !sensitivePassword || sensitivePassword.length > 128))) return;
    actionInProgress.current = true;
    const request = confirmationRequest.current;
    const action = sensitiveAction;
    const password = sensitivePassword;
    setSensitivePassword('');
    setSensitiveBusy(true);
    setSensitiveError(null);
    let pendingFile: File | null = null;
    const discardPendingExport = () => {
      // Only this operation's temporary file belongs to this cleanup.
      const file = pendingFile;
      pendingFile = null;
      if (file) {
        try { file.delete(); } catch { /* Best-effort cleanup of a temporary cache file. */ }
      }
    };
    try {
      if (confirmationMethod === 'apple') {
        const flow = createAppleAuthorizationFlow<{ reauthenticated: true }, 'step_up'>({
          available: nativeAppleAuthorization.available,
          authorize: nativeAppleAuthorization.authorize,
          issue: (_purpose, signal) => client.issueAppleStepUp(signal),
          redeem: (proof, signal) => client.completeAppleStepUp(proof, signal),
        });
        currentApple.current = flow;
        const confirmation = await flow.run('step_up');
        if (request !== confirmationRequest.current || confirmation.status === 'cancelled') return;
        if (confirmation.status !== 'authenticated' || confirmation.session?.reauthenticated !== true) {
          setSensitiveError('Couldn’t confirm with Apple. Try again before continuing.');
          return;
        }
      } else {
        await client.reauthenticate(password);
      }
      if (request !== confirmationRequest.current) return;
      if (action === 'delete') {
        await deleteAccount();
      } else {
        // Write only after identity confirmation. This is a local, sandboxed
        // cache file, never a web upload or permanent app settings value.
        const data = await client.exportAccountData();
        if (request !== confirmationRequest.current) return;
        const file = await createTemporaryAccountExport(data);
        pendingFile = file;
        if (request !== confirmationRequest.current) {
          discardPendingExport();
          return;
        }
        // Android may not have a JSON viewer; a plain-text viewer can display
        // the same .json contents without changing their encoding.
        const mimeType = await file.canPreview({ mimeType: 'application/json' })
          ? 'application/json' : 'text/plain';
        if (request !== confirmationRequest.current) {
          discardPendingExport();
          return;
        }
        const supported = await file.canPreview({ mimeType });
        // The final native capability check also suspends JS. Recheck the
        // operation immediately before handing private data to the viewer.
        if (request !== confirmationRequest.current) {
          discardPendingExport();
          return;
        }
        if (!supported) throw new Error('file_preview_unavailable');
        await file.preview({ title: 'Rider Comms account data', mimeType });
        pendingFile = null; // A successfully opened viewer keeps its existing retention policy.
      }
      // A late delete/preview result belongs only to the initiating request.
      if (request === confirmationRequest.current) setSensitiveAction(null);
    } catch (error) {
      discardPendingExport();
      if (request !== confirmationRequest.current) return;
      const wrong = error instanceof ApiError && (error.body as { error?: string } | null)?.error === 'invalid_credentials';
      setSensitiveError(wrong
        ? 'Incorrect password. Try again.'
        : action === 'export'
          ? 'Couldn’t open your account-data file. Check your connection or file viewer and try again.'
          : 'Couldn’t delete your account. Check your connection and try again.');
    } finally {
      if (request === confirmationRequest.current) {
        actionInProgress.current = false;
        currentApple.current = null;
        setSensitiveBusy(false);
      }
    }
  }


  function renderConfirmation(): React.JSX.Element {
    return (
      <Modal visible={sensitiveAction !== null} transparent animationType="fade" onRequestClose={cancelSensitiveAction}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>{confirmationMethod === 'apple' ? 'Confirm with Apple'
              : confirmationMethod === 'password' ? 'Confirm your password' : 'Confirm your identity'}</Text>
            {confirmationMethod === 'password' ? <>
              <Text style={styles.modalSubtitle}>{sensitiveAction === 'export'
                ? 'Enter your password before downloading a private copy of your Rider Comms data.'
                : 'Enter your password before permanently deleting your Rider Comms account and its data.'}</Text>
              <TextInput accessibilityLabel={sensitiveAction === 'export' ? 'Account password for data download' : 'Account password for deletion'}
                value={sensitivePassword} onChangeText={setSensitivePassword}
                secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password"
                maxLength={128} editable={!sensitiveBusy}
                style={[styles.sheetInput, { marginHorizontal: 0, marginTop: spacing.md }]} />
            </> : <Text style={styles.modalSubtitle}>{confirmationMethod === 'apple' ? 'Use the Apple Account you signed in with to continue.'
              : confirmationMethod === 'checking' ? 'Checking how you signed in…' : 'Couldn’t check your sign-in method. Close this and try again.'}</Text>}
            {sensitiveError ? <Text accessibilityRole="alert" style={[styles.profileSaveError, { marginTop: spacing.sm }]}>{sensitiveError}</Text> : null}
            {confirmationMethod === 'apple' || confirmationMethod === 'password' ? <Pressable accessibilityRole="button"
              disabled={sensitiveBusy || (confirmationMethod === 'password' && !sensitivePassword)}
              style={[styles.modalDone, (sensitiveBusy || (confirmationMethod === 'password' && !sensitivePassword)) && styles.sheetActionDisabled]}
              onPress={() => void submitSensitiveAction()}>
              <Text style={styles.modalDoneText}>{sensitiveBusy ? 'Confirming…' : confirmationMethod === 'apple'
                ? 'Continue with Apple' : sensitiveAction === 'export' ? 'Download my data' : 'Delete account permanently'}</Text>
            </Pressable> : null}
            <Pressable accessibilityRole="button" disabled={sensitiveBusy}
              style={[styles.modalDone, { backgroundColor: colors.surfaceRaised }, sensitiveBusy && styles.sheetActionDisabled]}
              onPress={cancelSensitiveAction}>
              <Text style={[styles.modalDoneText, { color: colors.textPrimary }]}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    );
  }

  return { startSensitiveAction, renderConfirmation };
}
