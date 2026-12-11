import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { SettingsHeader } from '../../src/screens/SettingsListUi';
import { MIN_TOUCH_TARGET } from '../../src/theme';

jest.mock('@expo/vector-icons/Ionicons', () => {
  const React = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  return ({ name, size, accessible }: { name: string; size: number; accessible: boolean }) =>
    React.createElement(Text, { testID: `icon-${name}`, accessible }, String(size));
});

test.each(['ios', 'android'] as const)('%s shared back button preserves size, hit slop and one named action', async (os) => {
  const original = Platform.OS;
  Platform.OS = os;
  try {
    const back = jest.fn();
    await render(<ScreenHeader title="Routes" onBack={back} backLabel="Back to map" backTestID="back" />);
    const control = screen.getByRole('button', { name: 'Back to map' });
    expect(control).toBe(screen.getByTestId('back'));
    expect(StyleSheet.flatten(control.props.style).width).toBe(os === 'ios' ? MIN_TOUCH_TARGET : MIN_TOUCH_TARGET - 8);
    expect(control.props.hitSlop).toBe(os === 'ios' ? undefined : 8);
    const icon = screen.getByTestId('icon-chevron-back', { includeHiddenElements: true });
    expect(icon).toHaveTextContent(os === 'ios' ? '24' : '26');
    expect(icon.props.accessible).toBe(false);
    await fireEvent.press(control);
    expect(back).toHaveBeenCalledTimes(1);
  } finally {
    Platform.OS = original;
  }
});

test('centered Settings keeps independent back and close buttons with decorative icons', async () => {
  const back = jest.fn();
  const close = jest.fn();
  await render(<SettingsHeader title="Account" topInset={47} onBack={back} onClose={close} />);
  expect(screen.getByTestId('icon-chevron-back', { includeHiddenElements: true }).props.accessible).toBe(false);
  expect(screen.getByTestId('icon-close', { includeHiddenElements: true }).props.accessible).toBe(false);
  await fireEvent.press(screen.getByRole('button', { name: 'Close settings' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(back).not.toHaveBeenCalled();
});
