import * as React from 'react';
import { Linking } from 'react-native';
import { parseRideInviteLink } from './rideInvite';

/** Hold the latest valid invite until the map can open the join form safely. */
export function useRideInviteLink(enabled: boolean, blocked: boolean, open: (code: string) => void): void {
  const [pending, setPending] = React.useState<{ code: string } | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let mounted = true;
    let receivedLiveInvite = false;
    const subscription = Linking.addEventListener('url', ({ url }) => {
      const code = parseRideInviteLink(url);
      if (!code) return;
      receivedLiveInvite = true;
      setPending({ code });
    });
    void Linking.getInitialURL().then((url) => {
      if (!mounted || receivedLiveInvite) return;
      const code = parseRideInviteLink(url);
      if (code) setPending({ code });
    }).catch(() => undefined);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [enabled]);
  React.useEffect(() => {
    if (!enabled || blocked || !pending) return;
    setPending(null);
    open(pending.code);
  }, [enabled, blocked, open, pending]);
}
