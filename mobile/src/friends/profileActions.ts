import { Alert, Share } from 'react-native';

export async function shareRiderId(displayName: string, riderId: string): Promise<void> {
  try {
    await Share.share({ message: `${displayName} on Rider Comms: ${riderId}` });
  } catch {
    Alert.alert('Couldn’t open sharing', 'Try sharing the Rider ID again.');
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
