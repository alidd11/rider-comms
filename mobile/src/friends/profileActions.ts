import { Alert, Share } from 'react-native';

// Native sharing is one system presentation, not a per-row action. All
// self-ID, list and profile entry points share ownership until it settles.
// Store no rider identity or message: a later deliberate press uses its own input.
let nativeSharePending = false;
export async function shareRiderId(displayName: string, riderId: string): Promise<void> {
  if (nativeSharePending) return;
  nativeSharePending = true;
  try {
    await Share.share({ message: `${displayName} on Rider Comms: ${riderId}` });
  } catch {
    Alert.alert('Couldn’t open sharing', 'Try sharing the Rider ID again.');
  } finally {
    nativeSharePending = false;
  }
}

export async function toggleRideLocationSharing(
  sharing: boolean,
  setRideLocationSharing: (enabled: boolean) => Promise<boolean>,
): Promise<void> {
  try {
    if (await setRideLocationSharing(!sharing)) return;
  } catch {
    // A rejected native permission request is also a failed attempt.
  }
  if (sharing) {
    Alert.alert('Couldn’t stop sharing', 'Try again when you have a connection. You can also leave the ride.');
  } else {
    Alert.alert('Location not shared', 'Couldn’t share your location with this ride. Check location permission and your connection.');
  }
}
