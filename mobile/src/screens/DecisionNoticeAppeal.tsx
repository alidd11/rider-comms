import * as React from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { type RiderCommsClient } from '../api/client';
import { noticeDate, type DecisionNotice } from '../api/decisionNotices';
import { APPEAL_STATEMENT_LIMIT, type AppealResult } from '../api/suspensionAppeal';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, spacing, type } from '../theme';

const feedbackText: Record<AppealResult, string> = {
  submitted: 'Appeal submitted.',
  already_submitted: 'You’ve already appealed this decision.',
  expired: 'This decision is no longer available to appeal.',
  invalid_statement: 'Enter a statement of up to 2,000 characters.',
  rate_limited: 'Too many attempts. Wait a moment and try again.',
  unavailable: 'Couldn’t send your appeal. Check your connection and try again.',
};

export function DecisionNoticeAppeal({ notice, client, signal, onAppealed }: {
  notice: DecisionNotice;
  client: Pick<RiderCommsClient, 'submitDecisionAppeal'>;
  signal?: AbortSignal;
  onAppealed: () => void;
}): React.JSX.Element {
  const [statement, setStatement] = React.useState('');
  const [feedback, setFeedback] = React.useState<AppealResult>();
  const [submitting, setSubmitting] = React.useState(false);
  const pending = React.useRef(false);
  const canAppeal = notice.appealBy !== null && notice.appealBy >= Date.now() && !notice.appealed && feedback !== 'expired';
  const submit = async () => {
    if (!signal || signal.aborted || !canAppeal || !statement.trim() || pending.current) return;
    // Check the deadline again at the tap, not just on the last render.
    if (notice.appealBy === null || Date.now() > notice.appealBy) {
      setFeedback('expired');
      return;
    }
    pending.current = true;
    setSubmitting(true);
    let result: AppealResult;
    try {
      result = await client.submitDecisionAppeal(notice.id, statement, signal);
    } catch {
      result = 'unavailable';
    }
    if (signal.aborted) return;
    pending.current = false;
    setSubmitting(false);
    setFeedback(result);
    if (result === 'submitted' || result === 'already_submitted') {
      setStatement('');
      onAppealed();
    }
  };

  return (
    <>
      {notice.details.map((detail, index) => <Text key={index} style={styles.body}>{detail}</Text>)}
      {canAppeal ? (
        <>
          <Text style={styles.body}>Appeal by {noticeDate(notice.appealBy!)}.</Text>
          <TextInput style={styles.input} placeholder="Why should we review this decision?" placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Appeal statement" multiline maxLength={APPEAL_STATEMENT_LIMIT} value={statement}
            editable={!submitting} onChangeText={setStatement} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: submitting || !statement.trim(), busy: submitting }}
            disabled={submitting || !statement.trim()} onPress={() => void submit()}
            style={({ pressed }) => [styles.action, pressed && pressedFeedback]}>
            <Text style={styles.actionText}>{submitting ? 'Sending appeal…' : 'Submit appeal'}</Text>
          </Pressable>
        </>
      ) : null}
      {feedback ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.body}>{feedbackText[feedback]}</Text>
        : notice.appealed ? <Text style={styles.body}>You’ve already appealed this decision.</Text>
          : notice.appealBy !== null && !canAppeal ? <Text style={styles.body}>The deadline to appeal has passed.</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  body: { ...type.body, color: colors.textPrimary },
  input: { ...type.body, color: colors.textPrimary, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, minHeight: 100, textAlignVertical: 'top' },
  action: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  actionText: { ...type.button, color: colors.accentInk },
});
