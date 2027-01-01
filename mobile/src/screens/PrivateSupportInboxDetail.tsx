import * as React from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { ApiError, type PrivateSupportCase, type RiderCommsClient } from '../api/client';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { colors, MIN_TOUCH_TARGET, spacing, type } from '../theme';

type Client = Pick<RiderCommsClient, 'getPrivateSupportCase' | 'submitPrivateSupportFollowUp'>;

// This value deduplicates one draft within one authenticated case; it is not
// an access credential. Authorization always comes from the current session.
function submissionId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const digit = Math.floor(Math.random() * 16);
    return (character === 'y' ? (digit & 3) | 8 : digit).toString(16);
  });
}

export function PrivateSupportInboxDetail({ client, reference }: { client: Client; reference: string }): React.JSX.Element {
  const [details, setDetails] = React.useState<PrivateSupportCase | null>(null);
  const [draft, setDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: 'positive' | 'error'; message: string } | null>(null);
  const thread = React.useRef<AbortController | null>(null);
  const send = React.useRef<{ draft: string; id: string } | null>(null);
  const sending = React.useRef(false);

  const close = React.useCallback(() => {
    thread.current?.abort();
    thread.current = null;
    setDetails(null);
    setDraft('');
    setBusy(false);
    setNotice(null);
    send.current = null;
    sending.current = false;
  }, []);

  useFocusEffect(React.useCallback(() => {
    const load = async () => {
      close();
      const current = new AbortController();
      thread.current = current;
      setBusy(true);
      try {
        const result = await client.getPrivateSupportCase(reference, current.signal);
        if (!current.signal.aborted && result.case.reference === reference) setDetails(result);
      } catch {
        if (!current.signal.aborted) setNotice({ tone: 'error', message: 'Couldn’t open this private support case.' });
      } finally {
        if (!current.signal.aborted) setBusy(false);
      }
    };
    // Focus can occur while the app is already backgrounded. Only a known
    // foreground visit may read or display private support content.
    let foreground = AppState.currentState === 'active';
    const subscription = AppState.addEventListener('change', (state) => {
      const next = state === 'active';
      if (next === foreground) return;
      foreground = next;
      if (foreground) void load();
      else close();
    });
    if (foreground) void load();
    else close();
    return () => { subscription.remove(); close(); };
  }, [client, close, reference]));

  const submit = async () => {
    const message = draft.trim();
    const current = thread.current;
    if (!details?.case.followUpAvailable || !message || !current || current.signal.aborted || sending.current) return;
    const prior = send.current;
    const id = prior?.draft === message ? prior.id : submissionId();
    send.current = { draft: message, id };
    sending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await client.submitPrivateSupportFollowUp(reference, id, message, current.signal);
      if (current.signal.aborted) return;
      if (result.state !== 'submitted' && result.state !== 'already_submitted') throw new Error('Missing submission confirmation');
      send.current = null;
      setDraft('');
      setNotice({ tone: 'positive', message: 'Your follow-up was submitted.' });
    } catch (error) {
      if (current.signal.aborted) return;
      if (error instanceof ApiError && error.status === 404) {
        setDetails(null);
        setDraft('');
        send.current = null;
        setNotice({ tone: 'error', message: 'This private support case is no longer available.' });
      } else {
        setNotice({ tone: 'error', message: 'Couldn’t confirm your follow-up. Your draft is still here. Retrying it unchanged won’t duplicate it.' });
      }
    } finally {
      if (!current.signal.aborted) {
        sending.current = false;
        setBusy(false);
      }
    }
  };

  return <View style={styles.body}>
        {busy && !details ? <ActivityIndicator accessibilityLabel="Loading support case" /> : null}
        {details?.messages.map(({ publishedAt, message }, index) => (
          <Text key={publishedAt + ':' + index} style={styles.copy}>{message}</Text>
        ))}
        {notice ? <RiderStatusBanner {...notice} /> : null}
        {details?.case.followUpAvailable ? (
          <>
            <TextInput style={styles.input} accessibilityLabel="Private support follow-up" multiline maxLength={1600}
              editable={!busy} value={draft} onChangeText={setDraft} placeholder="Write a private follow-up"
              placeholderTextColor={colors.textMuted} />
            <Pressable accessibilityRole="button" disabled={busy || !draft.trim()} style={styles.action}
              accessibilityState={{ busy, disabled: busy || !draft.trim() }} onPress={() => void submit()}>
              <Text style={styles.actionText}>Submit follow-up</Text>
            </Pressable>
          </>
        ) : null}

  </View>;
}

const styles = StyleSheet.create({
  body: { gap: spacing.sm },
  copy: { ...type.body, color: colors.textPrimary },
  input: { ...type.body, color: colors.textPrimary, padding: spacing.sm, borderWidth: 1, borderColor: colors.border, minHeight: 72 },
  action: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center' },
  actionText: { ...type.body, color: colors.accentInk },
});
