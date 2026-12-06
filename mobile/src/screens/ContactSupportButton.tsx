import * as React from 'react';
import { Linking, Pressable, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LEGAL_LINKS } from '../legalLinks';
import { colors } from '../theme';
import { styles } from './SettingsScreen.styles';

export function ContactSupportButton({ label }: { label: string }): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.myProfileEdit, styles.helpContact, pressed && styles.sheetActionDisabled]}
      onPress={() => { void Linking.openURL(LEGAL_LINKS.support).catch(() => undefined); }}
    >
      <Ionicons name="chatbubble-ellipses-outline" size={19} color={colors.accentText} />
      <Text style={styles.myProfileEditText}>{label}</Text>
    </Pressable>
  );
}
