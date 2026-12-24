import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
import Constants from 'expo-constants';
import * as Clipboard from 'expo-clipboard';
import { colors, MIN_TOUCH_TARGET } from '../theme';
import { styles } from './SettingsScreen.styles';
import { useSettings } from '../settings/SettingsContext';

/**
 * Help & Support app details. The native iOS build number distinguishes
 * TestFlight binaries that share the same public version.
 */
export function AboutPage({ title }: { title?: string } = {}): React.JSX.Element {
  const { handle } = useSettings();
  const appVersion = Constants.expoConfig?.version ?? 'unknown';
  const platform = Platform.OS === 'ios' ? 'iOS' : 'Android';
  const buildNumber = Platform.OS === 'ios' ? Constants.platform?.ios?.buildNumber : null;
  const versionLabel = buildNumber ? `${appVersion} (${buildNumber})` : appVersion;
  const copying = React.useRef(false);
  const [copyState, setCopyState] = React.useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const busy = copyState === 'copying';
  const result = copyState === 'copied' ? 'App details copied.' : copyState === 'failed' ? 'Couldn’t copy the app details. Try again.' : null;
  const copyDetails = async () => {
    if (copying.current) return;
    copying.current = true;
    setCopyState('copying');
    const details = `Rider Comms ${versionLabel} · ${platform} ${String(Platform.Version)}\nRider: ${handle}`;
    let copied = false;
    try {
      copied = await Clipboard.setStringAsync(details);
    } catch {
      // A rejected write and an unavailable clipboard have the same recovery.
    } finally {
      copying.current = false;
      setCopyState(copied ? 'copied' : 'failed');
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(
        copied ? 'App details copied.' : 'Couldn’t copy the app details. Try again.',
      );
    }
  };
  return (
    <View style={styles.pageSection}>
      {title ? <Text style={styles.pageSectionTitle} accessibilityRole="header">{title}</Text> : null}
      <View style={styles.settingsSheetSection}>
        <View style={styles.aboutSummary}>
          <Text style={styles.aboutTitle}>Rider Comms</Text>
          <Text style={styles.aboutSummaryValue}>Version {versionLabel} · {platform}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy app details"
            accessibilityState={{ busy, disabled: busy }}
            disabled={busy}
            testID="copy-app-details"
            style={({ pressed }) => [styles.myProfileEdit, styles.helpContact, styles.aboutCopy, Platform.OS === 'ios' && { width: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, paddingHorizontal: 0 }, (busy || pressed) && styles.sheetActionDisabled]}
            onPress={() => void copyDetails()}
          >
            {busy ? <ActivityIndicator size="small" color={colors.accentText} /> : <RiderActionGlyph action="copy" androidSize={17} color={colors.accentText} />}
            {Platform.OS !== 'ios' && <Text style={styles.myProfileEditText}>{busy ? 'Copying…' : 'Copy app details'}</Text>}
          </Pressable>
          {result ? <Text accessibilityLiveRegion="polite" style={[styles.aboutSummaryValue, copyState === 'failed' && { color: colors.danger }]}>{result}</Text> : null}
        </View>
      </View>
      <Text style={styles.pageSectionNote}>Copies your app version, OS version and rider handle. Nothing is sent.</Text>
    </View>
  );
}
