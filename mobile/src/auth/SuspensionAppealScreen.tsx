import * as React from 'react';
import { AppState, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StatusBar, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APPEAL_STATEMENT_LIMIT, type AppealResult, type SuspendedSignIn } from '../api/suspensionAppeal';
import { AUTH_MUTED, styles } from './AuthContext.styles';
import { pressedFeedback } from '../theme';

const resultMessage: Record<AppealResult, string> = {
  submitted: 'Appeal submitted.',
  already_submitted: 'You’ve already appealed this decision.',
  expired: 'This appeal link is no longer available. Return to sign in to check the decision again.',
  invalid_statement: 'Enter a statement of up to 2,000 characters.',
  rate_limited: 'Too many attempts. Wait a moment and try again.',
  unavailable: 'Couldn’t send your appeal. Check your connection and try again.',
};

const decisionDate = (value: number) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function SuspensionAppealScreen({ appeal, onBack }: { appeal: SuspendedSignIn; onBack: () => void }): React.JSX.Element {
  const { top, bottom } = useSafeAreaInsets();
  const [statement, setStatement] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<AppealResult | null>(null);
  const pending = React.useRef<AbortController | null>(null);
  const { notice } = appeal;

  React.useEffect(() => {
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'background') onBack();
    });
    return () => {
      pending.current?.abort();
      appState.remove();
    };
  }, [onBack]);

  const submitted = notice.appealSubmittedAt !== null || result === 'submitted' || result === 'already_submitted';
  const deadlinePassed = notice.appealBy < Date.now();
  const canAppeal = !submitted && !deadlinePassed && result !== 'expired';

  const submit = async (): Promise<void> => {
    if (!canAppeal || pending.current || !statement.trim()) return;
    Keyboard.dismiss();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setResult(null);
    const response = await appeal.submit(statement, request.signal);
    if (request.signal.aborted) return;
    pending.current = null;
    setBusy(false);
    setResult(response);
    if (response === 'submitted' || response === 'already_submitted') setStatement('');
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle="light-content" />
      <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.authScroll, { paddingTop: top + 24, paddingBottom: bottom + 24 }]}>
        <View style={styles.form}>
          <Text accessibilityRole="header" style={styles.title}>Account suspended</Text>
          <Text style={styles.subtitle}>{notice.until !== null ? `Suspended until ${decisionDate(notice.until)}.` : 'No end date is set.'}</Text>
          {notice.guideline ? <Text style={styles.requirements}>Community Guidelines: {notice.guideline}</Text> : null}
          {notice.legalGround ? <Text style={styles.requirements}>{notice.legalGround}</Text> : null}
          <Text style={styles.infoNoticeText}>{notice.message}</Text>
          {notice.source === 'report' ? <Text style={styles.requirements}>This decision followed a report.</Text> : null}
          {notice.source === 'staff' ? <Text style={styles.requirements}>Staff initiated this decision.</Text> : null}
          {notice.automatedDetection ? <Text style={styles.requirements}>Automated tools helped detect the issue.</Text> : null}
          {notice.internalRedress ? <Text style={styles.requirements}>{notice.internalRedress}</Text> : null}
          {notice.externalRedress ? <Text style={styles.requirements}>{notice.externalRedress}</Text> : null}
          {canAppeal ? (
            <>
              <Text style={styles.requirements}>Appeal by {decisionDate(notice.appealBy)}.</Text>
              <View style={styles.fieldWrap}>
                <TextInput accessibilityLabel="Appeal statement" placeholder="Why should we review the decision?"
                  placeholderTextColor={AUTH_MUTED} multiline maxLength={APPEAL_STATEMENT_LIMIT} editable={!busy}
                  value={statement} onChangeText={setStatement} style={[styles.input, { minHeight: 110, textAlignVertical: 'top', paddingTop: 12 }]} />
              </View>
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !statement.trim(), busy }}
                disabled={busy || !statement.trim()} onPress={() => void submit()}
                style={[styles.primaryButton, (busy || !statement.trim()) && styles.buttonDisabled]}>
                <Text style={styles.primaryButtonText}>{busy ? 'Sending appeal…' : 'Submit appeal'}</Text>
              </Pressable>
            </>
          ) : null}
          {result ? <Text accessibilityRole="alert" style={styles.infoNoticeText}>{resultMessage[result]}</Text>
            : submitted ? <Text style={styles.infoNoticeText}>You’ve already appealed this decision.</Text>
              : deadlinePassed ? <Text style={styles.requirements}>The deadline to appeal has passed.</Text> : null}
          <Pressable accessibilityRole="button" onPress={onBack}
            style={({ pressed }) => [styles.createAccountButton, pressed && pressedFeedback]}>
            <Text style={styles.createAccountText}>Back to sign in</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
