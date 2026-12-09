import * as Clipboard from 'expo-clipboard';
import { Alert, Linking } from 'react-native';
import { LEGAL_LINKS } from './legalLinks';

export async function openPublicLegalLink(page: keyof typeof LEGAL_LINKS): Promise<void> {
  const url = LEGAL_LINKS[page];
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('Couldn’t open link', 'Try again or copy the link to open it in your browser.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Copy link', onPress: () => { void copyPublicLink(url); } },
      { text: 'Try again', onPress: () => { void openPublicLegalLink(page); } },
    ]);
  }
}

async function copyPublicLink(url: string): Promise<void> {
  try {
    if (await Clipboard.setStringAsync(url)) {
      Alert.alert('Link copied', 'Paste it into your browser to open the page.');
      return;
    }
  } catch {
    // The public URL is safe to show if the clipboard is unavailable.
  }
  Alert.alert('Couldn’t copy link', url);
}
