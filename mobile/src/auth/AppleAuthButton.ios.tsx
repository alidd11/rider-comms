import * as React from 'react';
import {
  AppleAuthenticationButton,
  AppleAuthenticationButtonStyle,
  AppleAuthenticationButtonType,
} from 'expo-apple-authentication';
import type { AppleAuthButtonProps } from './AppleAuthButton';
import { nativeAppleAuthorization } from './nativeAppleAuthorization';

export function AppleAuthButton({ purpose, enabled, busy, onPress }: AppleAuthButtonProps): React.JSX.Element | null {
  const [available, setAvailable] = React.useState(false);
  React.useEffect(() => {
    if (!enabled) {
      setAvailable(false);
      return;
    }
    let active = true;
    void nativeAppleAuthorization.available().then((value) => {
      if (active) setAvailable(value);
    }).catch(() => {
      if (active) setAvailable(false);
    });
    return () => { active = false; };
  }, [enabled]);

  if (!enabled || !available) return null;
  return (
    <AppleAuthenticationButton
      testID="auth-apple"
      accessibilityState={{ disabled: busy, busy }}
      buttonType={purpose === 'signup' ? AppleAuthenticationButtonType.SIGN_UP : AppleAuthenticationButtonType.SIGN_IN}
      buttonStyle={AppleAuthenticationButtonStyle.WHITE}
      cornerRadius={7}
      style={{ width: '100%', height: 48, opacity: busy ? 0.6 : 1 }}
      onPress={() => { if (!busy) onPress(); }}
    />
  );
}
