import * as NavigationBar from 'expo-navigation-bar';
import { Platform } from 'react-native';

export function setAndroidSystemNavigationStyle(isLight: boolean): void {
  if (Platform.OS === 'android') void NavigationBar.setStyle(isLight ? 'dark' : 'light');
}
