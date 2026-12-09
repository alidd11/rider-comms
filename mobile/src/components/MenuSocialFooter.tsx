import * as React from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { menuChrome } from './menuChrome';
import { colors, pressedFeedback, spacing, type } from '../theme';

const DISCORD_INVITE = 'https://discord.gg/fh2DnjpQEj';

export function MenuSocialFooter() {
  return (
    <View style={styles.footer} testID="menu-social-footer">
      <View style={styles.heading}>
        <View style={styles.rule} />
        <Text style={styles.label} accessibilityRole="header">Social</Text>
        <View style={styles.rule} />
      </View>
      <View style={styles.icons}>
        <Pressable accessibilityRole="link" accessibilityLabel="BTS Labs on Discord"
          style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}
          onPress={() => void Linking.openURL(DISCORD_INVITE).catch(() => Alert.alert('Couldn’t open Discord', 'Try again in a moment.'))}>
          <Ionicons name="logo-discord" size={22} color={colors.textPrimary} accessible={false} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { gap: spacing.sm, marginTop: spacing.lg, paddingBottom: spacing.sm },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  label: { ...type.caption, color: colors.textSecondary },
  icons: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm },
});
