import * as React from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { RIDER_SOCIAL_URL } from '@rider-comms/shared';
import { RiderActionGlow, RiderStatusBanner } from './RiderStatusBanner';
import { menuChrome } from './menuChrome';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, spacing, type } from '../theme';

// Official white symbol from https://discord.com/branding (unmodified shape).
const DISCORD_SYMBOL = 'M40.575 0C39.9562 1.09866 39.4006 2.2352 38.8954 3.397C34.0967 2.67719 29.2096 2.67719 24.3982 3.397C23.9057 2.2352 23.3374 1.09866 22.7186 0C18.2104 0.770324 13.8157 2.12155 9.64839 4.02841C1.38951 16.2652 -0.845688 28.1863 0.265599 39.9432C5.10222 43.517 10.5197 46.2447 16.2909 47.9874C17.5916 46.2447 18.7407 44.3883 19.7257 42.4562C17.8568 41.7616 16.0509 40.8903 14.3208 39.88C14.7755 39.5517 15.2175 39.2107 15.6468 38.8824C25.7873 43.6559 37.5316 43.6559 47.6847 38.8824C48.1141 39.236 48.5561 39.577 49.0107 39.88C47.2806 40.9029 45.4748 41.7616 43.5931 42.4688C44.5781 44.4009 45.7273 46.2573 47.028 48C52.7991 46.2573 58.2167 43.5422 63.0533 39.9684C64.3666 26.3299 60.8055 14.5099 53.6452 4.04104C49.4905 2.13418 45.0959 0.782952 40.5876 0.0252565L40.575 0ZM21.1401 32.7072C18.0209 32.7072 15.4321 29.8785 15.4321 26.3804C15.4321 22.8824 17.9199 20.041 21.1275 20.041C24.3351 20.041 26.886 22.895 26.8354 26.3804C26.7849 29.8658 24.3224 32.7072 21.1401 32.7072ZM42.1788 32.7072C39.047 32.7072 36.4834 29.8785 36.4834 26.3804C36.4834 22.8824 38.9712 20.041 42.1788 20.041C45.3864 20.041 47.9246 22.895 47.8741 26.3804C47.8236 29.8658 45.3611 32.7072 42.1788 32.7072Z';
const DISCORD_INVITE = 'https://discord.gg/fh2DnjpQEj';

export function MenuSocialFooter({ showSocial = false, checkingSocial = false }: { showSocial?: boolean; checkingSocial?: boolean } = {}) {
  const [failedLink, setFailedLink] = React.useState<'social' | 'discord' | null>(null);
  const attempt = React.useRef(0);
  const visibleFailure = failedLink === 'social' && !showSocial ? null : failedLink;
  const failureTitle = (target: 'social' | 'discord') => target === 'social' ? 'Couldn’t open Social.' : 'Couldn’t open Discord';
  function openLink(target: 'social' | 'discord') {
    if (target === 'social' && !showSocial) return;
    const version = ++attempt.current;
    setFailedLink(null);
    void Linking.openURL(target === 'social' ? RIDER_SOCIAL_URL : DISCORD_INVITE).catch(() => {
      if (Platform.OS !== 'ios') Alert.alert(failureTitle(target), 'Try again in a moment.');
      else if (version === attempt.current) setFailedLink(target);
    });
  }

  return (
    <View style={styles.footer} testID="menu-social-footer">
      <View style={styles.heading}>
        <View style={styles.rule} />
        <Text style={styles.label} accessibilityRole="header">Social</Text>
        <View style={styles.rule} />
      </View>
      <View style={styles.icons} testID="menu-social-icons">
        {/* Keep Discord mounted in the same position regardless of access.
            The left iPhone slot is not a link until the server lets us in. */}
        <View style={Platform.OS === 'ios' ? styles.iconSlot : undefined} testID="menu-social-access-slot">
          {showSocial ? (
            <Pressable accessibilityRole="link" accessibilityLabel="Social., Beta"
              style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}
              onPress={() => openLink('social')}>
              {visibleFailure === 'social' && <RiderActionGlow tone="error" testID="menu-social-link-glow" />}
              {/* First-party mark matches Social.’s app artwork. */}
              <Svg width={28} height={28} viewBox="0 0 512 512" accessible={false}>
                <Rect width={512} height={512} rx={112} fill="#080D13" />
                <Circle cx={256} cy={256} r={176} fill="none" stroke="#5CE4C1" strokeWidth={24} />
                <Path d="M158 304l98-135 98 135H290l-34-49-34 49z" fill="#5CE4C1" />
                <Circle cx={256} cy={359} r={15} fill="#5CE4C1" />
              </Svg>
            </Pressable>
          ) : Platform.OS === 'ios' && checkingSocial ? (
            <View accessible accessibilityRole="progressbar" accessibilityLabel="Checking beta access"
              accessibilityState={{ busy: true }} pointerEvents="none" style={menuChrome.headerControl}>
              <ActivityIndicator accessible={false} color={colors.textMuted} size="small" />
            </View>
          ) : null}
        </View>
        <Pressable accessibilityRole="link" accessibilityLabel="BTS Labs on Discord"
          style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}
          onPress={() => openLink('discord')}>
          {visibleFailure === 'discord' && <RiderActionGlow tone="error" testID="menu-social-link-glow" />}
          <View style={styles.discordTile}>
            <Svg width={17} height={13} viewBox="0 0 64 48" accessible={false}>
              <Path d={DISCORD_SYMBOL} fill="#FFFFFF" />
            </Svg>
          </View>
        </Pressable>
      </View>
      {visibleFailure && (
        <RiderStatusBanner tone="error" message={visibleFailure === 'social' ? 'Couldn’t open Social. Try again in a moment.' : 'Couldn’t open Discord. Try again in a moment.'}
          action={{ text: 'Dismiss', label: 'Dismiss social link message', onPress: () => setFailedLink(null) }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { gap: spacing.sm, marginTop: spacing.sm },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  label: { ...type.caption, color: colors.textSecondary },
  discordTile: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#4251C2', alignItems: 'center', justifyContent: 'center' },
  iconSlot: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET },
  icons: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm },
});
