import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppleAuthButton } from '../../src/auth/AppleAuthButton.ios';

const mockAvailable = jest.fn();
jest.mock('../../src/auth/nativeAppleAuthorization', () => ({
  nativeAppleAuthorization: { available: () => mockAvailable() },
}));
jest.mock('expo-apple-authentication', () => ({
  AppleAuthenticationButtonType: { SIGN_IN: 0, SIGN_UP: 2 },
  AppleAuthenticationButtonStyle: { WHITE: 0 },
  AppleAuthenticationButton: ({
    buttonType, accessibilityState, onPress, testID,
  }: { buttonType: number; accessibilityState: { disabled: boolean }; onPress: () => void; testID: string }) => {
    const { Pressable, Text } = jest.requireActual('react-native');
    return <Pressable onPress={onPress} testID={testID} accessibilityState={accessibilityState}>
      <Text>{buttonType === 2 ? 'Apple signup' : 'Apple login'}</Text>
    </Pressable>;
  },
}));

beforeEach(() => mockAvailable.mockReset());

it('does not check or expose Apple signup until enabled', async () => {
  await render(<AppleAuthButton purpose="signup" enabled={false} busy={false} onPress={jest.fn()} />);
  expect(mockAvailable).not.toHaveBeenCalled();
  expect(screen.queryByTestId('auth-apple')).toBeNull();
});

it('renders the matching Apple control and ignores a press while busy', async () => {
  const onPress = jest.fn();
  mockAvailable.mockResolvedValue(true);
  const view = await render(<AppleAuthButton purpose="signup" enabled busy onPress={onPress} />);
  await screen.findByText('Apple signup');
  await fireEvent.press(screen.getByTestId('auth-apple'));
  expect(onPress).not.toHaveBeenCalled();
  await view.rerender(<AppleAuthButton purpose="login" enabled busy={false} onPress={onPress} />);
  await screen.findByText('Apple login');
  await fireEvent.press(screen.getByTestId('auth-apple'));
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('stays hidden when the native availability probe fails', async () => {
  mockAvailable.mockRejectedValue(new Error('unavailable'));
  await render(<AppleAuthButton purpose="login" enabled busy={false} onPress={jest.fn()} />);
  expect(screen.queryByTestId('auth-apple')).toBeNull();
});
