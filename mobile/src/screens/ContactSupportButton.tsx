import * as React from 'react';
import { Pressable, Text } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { openPublicLegalLink } from '../openPublicLegalLink';
import { colors } from '../theme';
import { styles } from './SettingsScreen.styles';

export function ContactSupportButton({ label }: { label: string }): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.myProfileEdit, styles.helpContact, pressed && styles.sheetActionDisabled]}
      onPress={() => { void openPublicLegalLink('support'); }}
    >
      <Ionicons name="chatbubble-ellipses-outline" size={19} color={colors.accentText} />
      <Text style={styles.myProfileEditText}>{label}</Text>
    </Pressable>
  );
}
