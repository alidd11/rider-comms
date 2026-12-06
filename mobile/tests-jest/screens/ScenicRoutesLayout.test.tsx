import * as React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { ScenicRoutesScreen } from '../../src/screens/ScenicRoutesScreen';

jest.mock('expo-location', () => ({ getForegroundPermissionsAsync: jest.fn(async () => ({ granted: false })) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34 }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ canGoBack: () => false }) }));
jest.mock('../../src/routes/CuratedRouteBrowser', () => ({ CuratedRouteBrowser: () => null }));

test('Routes applies safe-area padding once and keeps the last item out of the home indicator', async () => {
  const view = await render(<ScenicRoutesScreen />);
  const outer = view.getByTestId('scenic-routes-scroll');
  const content = StyleSheet.flatten(outer.props.contentContainerStyle);
  expect(outer.props.contentInsetAdjustmentBehavior).toBe('never');
  expect(content.paddingTop).toBe(59 + 16);
  expect(content.paddingBottom).toBeGreaterThan(34);
});
