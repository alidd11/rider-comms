import { useEffect, useRef } from 'react';
import { Linking, Platform } from 'react-native';
import { parseSocialLink } from './socialLinks';
import type { SocialDestination } from './socialLinks';

export function useSocialLinks(onOpen: (destination: SocialDestination) => void) {
  const callback = useRef(onOpen);
  useEffect(() => { callback.current = onOpen; }, [onOpen]);
  useEffect(() => {
    let active = true;
    const open = (url: string | null | undefined) => {
      const destination = url ? parseSocialLink(url) : null;
      if (active && destination) callback.current(destination);
    };
    if (Platform.OS === 'web') open(window.location.href);
    else void Linking.getInitialURL().then(open).catch(() => undefined);
    const subscription = Linking.addEventListener('url', ({ url }) => open(url));
    const hashChanged = () => open(window.location.href);
    if (Platform.OS === 'web') window.addEventListener('hashchange', hashChanged);
    return () => {
      active = false;
      subscription.remove();
      if (Platform.OS === 'web') window.removeEventListener('hashchange', hashChanged);
    };
  }, []);
}
