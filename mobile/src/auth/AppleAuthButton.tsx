import type { ApplePublicPurpose } from './appleAuthorizationFlow';

export interface AppleAuthButtonProps {
  purpose: ApplePublicPurpose;
  enabled: boolean;
  busy: boolean;
  onPress: () => void;
}

/** Apple authentication is not exposed on other platforms. */
export function AppleAuthButton(_props: AppleAuthButtonProps): null {
  return null;
}
