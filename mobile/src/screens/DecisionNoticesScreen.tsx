import * as React from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../navigation';
import { noticeDate, type DecisionNotice } from '../api/decisionNotices';
import { APPEAL_STATEMENT_LIMIT, type AppealResult } from '../api/suspensionAppeal';
import { useAuth } from '../auth/AuthContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { menuChrome } from '../components/menuChrome';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, spacing, type } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'DecisionNotices'>;
const appealFeedback: Record<AppealResult, string> = {
  submitted: 'Appeal submitted.',
  already_submitted: 'You’ve already appealed this decision.',
  expired: 'This decision is no longer available to appeal.',
  invalid_statement: 'Enter a statement of up to 2,000 characters.',
  rate_limited: 'Too many attempts. Wait a moment and try again.',
  unavailable: 'Couldn’t send your appeal. Check your connection and try again.',
};

export function DecisionNoticesScreen({ navigation }: Props): React.JSX.Element {
  const { riderId, client } = useAuth();
  return <DecisionContent key={riderId} riderId={riderId} client={client} onBack={navigation.goBack} />;
}

function DecisionContent({ riderId, client, onBack }: { riderId: string; client: ReturnType<typeof useAuth>['client']; onBack: () => void }) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = React.useState<DecisionNotice[]>();
  const [unavailable, setUnavailable] = React.useState(false);
  const [loadError, setLoadError] = React.useState(false);
  const [selected, setSelected] = React.useState<string>();
  const [readError, setReadError] = React.useState<string>();
  const [statement, setStatement] = React.useState('');
  const [feedback, setFeedback] = React.useState<AppealResult>();
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const visit = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async (signal: AbortSignal) => {
    setLoadError(false);
    setUnavailable(false);
    try {
      const next = await client.getDecisionNotices(signal);
      if (signal.aborted) return;
      setItems(next ?? []);
      setUnavailable(next === null);
    } catch {
      if (!signal.aborted) setLoadError(true);
    }
  }, [client]);

  useFocusEffect(React.useCallback(() => {
    if (!riderId) return;
    const controller = new AbortController();
    visit.current = controller;
    setItems(undefined);
    setSelected(undefined);
    setStatement('');
    setReadError(undefined);
    setFeedback(undefined);
    setSubmitting(false);
    submittingRef.current = false;
    void load(controller.signal);
    return () => { visit.current = null; controller.abort(); };
  }, [load, riderId]));

  const markRead = async (item: DecisionNotice) => {
    const signal = visit.current?.signal;
    if (!signal || item.readAt !== null) return;
    setReadError(undefined);
    try {
      await client.markDecisionRead(item.id, signal);
      if (!signal.aborted) setItems((prev) => prev?.map((notice) => notice.id === item.id ? { ...notice, readAt: Date.now() } : notice));
    } catch {
      if (!signal.aborted) setReadError(item.id);
    }
  };

  const item = items?.find((notice) => notice.id === selected);
  const canAppeal = item?.appealBy != null && Date.now() <= item.appealBy && !item.appealed && feedback !== 'expired';
  const submit = async () => {
    const signal = visit.current?.signal;
    if (!signal || !item || !canAppeal || !statement.trim() || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setFeedback(undefined);
    const result = await client.submitDecisionAppeal(item.id, statement, signal);
    if (signal.aborted) return;
    submittingRef.current = false;
    setSubmitting(false);
    setFeedback(result);
    if (result === 'submitted' || result === 'already_submitted') {
      setStatement('');
      setItems((prev) => prev?.map((notice) => notice.id === item.id ? { ...notice, appealed: true } : notice));
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" keyboardShouldPersistTaps="handled" contentContainerStyle={[menuChrome.insetContent, styles.content, { paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom + spacing.xl }]}>
        <ScreenHeader title="Decisions about your account" onBack={item ? () => setSelected(undefined) : onBack} backLabel={item ? 'Back to decisions' : 'Back to inbox'} />
        {!riderId ? <Text style={styles.body}>Sign in to view your decisions.</Text> : null}
        {riderId && !items && !loadError ? <ActivityIndicator color={colors.accent} accessibilityLabel="Loading decisions" /> : null}
        {unavailable ? <Text style={styles.body}>Account decisions aren’t available right now.</Text> : null}
        {loadError ? (
          <View style={styles.card}>
            <Text accessibilityRole="alert" style={styles.body}>Couldn’t load your decisions. Check your connection and try again.</Text>
            <Action label="Retry" onPress={() => { if (visit.current) void load(visit.current.signal); }} />
          </View>
        ) : null}
        {!item && items && !unavailable && !loadError && !items.length ? <Text style={styles.body}>No decisions yet.</Text> : null}
        {!item ? items?.map((entry) => (
          <View key={entry.id} style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>{entry.title}</Text>
            <Text style={styles.body}>{noticeDate(entry.createdAt)} · {entry.readAt === null ? 'Unread' : 'Read'}</Text>
            <Action label={'Open: ' + entry.title} disabled={submitting} onPress={() => {
              setSelected(entry.id); setFeedback(undefined); setStatement(''); void markRead(entry);
            }} />
          </View>
        )) : (
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>{item.title}</Text>
            {item.details.map((detail, index) => <Text key={index} style={styles.body}>{detail}</Text>)}
            {readError === item.id && item.readAt === null ? <Action label="Mark as read again" onPress={() => void markRead(item)} /> : null}
            {canAppeal ? (
              <>
                <Text style={styles.body}>Appeal by {noticeDate(item.appealBy!)}.</Text>
                <TextInput style={styles.input} placeholder="Why should we review this decision?" placeholderTextColor={colors.textSecondary}
                  accessibilityLabel="Appeal statement" multiline maxLength={APPEAL_STATEMENT_LIMIT} value={statement}
                  editable={!submitting} onChangeText={setStatement} />
                <Action label={submitting ? 'Sending appeal…' : 'Submit appeal'} disabled={submitting || !statement.trim()} onPress={() => void submit()} />
              </>
            ) : null}
            {feedback ? <Text accessibilityRole="alert" style={styles.body}>{appealFeedback[feedback]}</Text>
              : item.appealed ? <Text style={styles.body}>You’ve already appealed this decision.</Text>
                : item.appealBy && !canAppeal ? <Text style={styles.body}>The deadline to appeal has passed.</Text> : null}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Action({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.action, pressed && pressedFeedback]}>
    <Text style={styles.actionText}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { gap: spacing.md },
  card: { ...menuChrome.card, padding: spacing.md, gap: spacing.sm },
  title: { ...type.heading, color: colors.textPrimary },
  body: { ...type.body, color: colors.textPrimary },
  input: { ...type.body, color: colors.textPrimary, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, minHeight: 100, textAlignVertical: 'top' },
  action: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  actionText: { ...type.body, color: colors.accent },
});
