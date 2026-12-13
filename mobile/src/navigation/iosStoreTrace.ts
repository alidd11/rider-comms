import { Platform } from 'react-native';

// Temporary diagnostics for the #719 iOS simulator smoke build.
export const iosStoreTraceEnabled = Platform.OS === 'ios'
  && process.env.EXPO_PUBLIC_IOS_STORE_CI_TRACE === '1';

const codes = {
  pressIn: 1,
  pressOut: 2,
  press: 3,
  billingMount: 4,
  transitionStart: 5,
  transitionEnd: 6,
} as const;

export function traceIosStore(event: keyof typeof codes): void {
  if (iosStoreTraceEnabled) {
    console.info(`RIDER_IOS_STORE_TRACE ${Date.now()} ${codes[event]}`);
  }
}
