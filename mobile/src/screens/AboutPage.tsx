import * as React from 'react';
import { Alert, Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Clipboard from 'expo-clipboard';
import { colors } from '../theme';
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
  const [copied, setCopied] = React.useState(false);
  const copyDetails = async () => {
    const details = `Rider Comms ${versionLabel} · ${platform} ${String(Platform.Version)}\nRider: ${handle}`;
    setCopied(false);
    try {
      if (!await Clipboard.setStringAsync(details)) throw new Error('Clipboard unavailable');
      setCopied(true);
    } catch {
      Alert.alert('Couldn’t copy the app details');
    }
  };
  return (
    <View style={styles.pageSection}>
      {title ? <Text style={styles.pageSectionTitle} accessibilityRole="header">{title}</Text> : null}
      <View style={styles.settingsSheetSection}>
        <View style={styles.aboutSummary}>
          <Text style={styles.aboutTitle}>Rider Comms</Text>
          <Text style={styles.aboutSummaryValue}>Version {versionLabel} · {platform}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={copied ? 'App details copied' : 'Copy app details'} testID="copy-app-details" style={({ pressed }) => [styles.myProfileEdit, styles.helpContact, styles.aboutCopy, pressed && styles.sheetActionDisabled]} onPress={() => void copyDetails()}>
            <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={17} color={colors.accentText} />
            <Text style={styles.myProfileEditText}>{copied ? 'Copied' : 'Copy app details'}</Text>
          </Pressable>
        </View>
      </View>
      <Text style={styles.pageSectionNote}>Copies your app version, OS version and rider handle. Nothing is sent.</Text>
    </View>
  );
}
