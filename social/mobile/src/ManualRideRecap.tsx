import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildManualRideRecapPreview, type ManualRecapInput } from './rideRecapPreview';
import { C, R } from './styles';

type Result = ReturnType<typeof buildManualRideRecapPreview>;

const fields: { key: keyof ManualRecapInput; label: string; keyboard: 'decimal-pad' | 'number-pad'; maxLength: number }[] = [
  { key: 'minutes', label: 'Ride time (minutes)', keyboard: 'number-pad', maxLength: 5 },
  { key: 'distanceMiles', label: 'Distance (miles, optional)', keyboard: 'decimal-pad', maxLength: 8 },
  { key: 'riders', label: 'Riders including you (optional)', keyboard: 'number-pad', maxLength: 4 },
];

export function ManualRideRecap({ onClose }: { onClose: () => void }) {
  const { bottom } = useSafeAreaInsets();
  const [input, setInput] = useState<ManualRecapInput>({ minutes: '', distanceMiles: '', riders: '' });
  const [result, setResult] = useState<Result | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const refs = useRef<Partial<Record<keyof ManualRecapInput, React.ComponentRef<typeof TextInput> | null>>>({});

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => back.remove();
  }, [onClose]);

  function preview() {
    const next = buildManualRideRecapPreview(input);
    setResult(next);
    if (next.ok) Keyboard.dismiss();
    else refs.current[next.field]?.focus();
  }

  return <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={styles.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close ride recap preview"
        onPress={onClose} style={styles.close}>
        <Ionicons name="chevron-back" color={C.ink} size={24}/>
      </Pressable>
      <Text accessibilityRole="header" style={styles.heading}>Ride recap preview</Text>
    </View>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: Math.max(bottom, 20) }]}>
      <Text style={styles.secondary}>Enter your ride stats manually. This does not import rides from Rider Comms or save or publish anything.</Text>
      {fields.map(field => <View style={styles.field} key={field.key}>
        <Text style={styles.label}>{field.label}</Text>
        <TextInput ref={node => { refs.current[field.key] = node; }} keyboardType={field.keyboard}
          accessibilityLabel={field.label} maxLength={field.maxLength} value={input[field.key]} style={styles.input}
          onChangeText={value => { setResult(null); setInput(current => ({ ...current, [field.key]: value })); }}/>
      </View>)}
      {result && !result.ok ? <Text accessibilityRole="alert" style={styles.error}>{result.message}</Text> : null}
      <Pressable accessibilityRole="button" onPress={preview} style={styles.primary}>
        <Text style={styles.primaryText}>Preview recap</Text>
      </Pressable>
      {result?.ok ? <View testID="manual-recap-card" accessibilityLiveRegion="polite"
        onLayout={() => scroll.current?.scrollToEnd({ animated: false })} style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>{result.preview.title}</Text>
        {result.preview.rows.map(row => <View key={row.label} style={styles.stat}>
          <Text style={styles.secondary}>{row.label}</Text>
          <Text style={styles.label}>{row.value}</Text>
        </View>)}
        <Text style={styles.secondary}>{result.preview.notice}</Text>
      </View> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, backgroundColor: C.bg },
  bar: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card, borderRadius: R.pill },
  content: { padding: 18, gap: 16 },
  heading: { color: C.ink, fontSize: 20, fontWeight: '800', flexShrink: 1 },
  label: { color: C.ink, fontSize: 15, fontWeight: '700' },
  secondary: { color: C.muted, fontSize: 14, lineHeight: 20 },
  field: { gap: 6 },
  input: { minHeight: 48, padding: 12, color: C.ink, fontSize: 16, borderWidth: 1, borderColor: C.border, borderRadius: 12, backgroundColor: C.card },
  primary: { minHeight: 48, alignItems: 'center', justifyContent: 'center', padding: 12, borderRadius: 12, backgroundColor: C.accent },
  primaryText: { color: C.accentText, fontWeight: '800', fontSize: 15 },
  card: { padding: 16, gap: 12, borderRadius: 14, backgroundColor: C.panel, borderWidth: 1, borderColor: C.border },
  stat: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  error: { color: C.danger, fontSize: 14 },
});
