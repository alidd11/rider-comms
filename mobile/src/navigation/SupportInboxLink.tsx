import * as React from 'react';
import { AppState, Linking } from 'react-native';
import { SUPPORT_INBOX_APP_LINK } from '@rider-comms/shared';
import { parseRideInviteLink } from '../ride/rideInvite';

const HANDOFF_TTL_MS = 120_000;
type MapLink =
  | { kind: 'ride'; code: string }
  | { kind: 'inbox'; expiresAt: number };
type MapLinkQueue = {
  offer: (link: MapLink, warm: boolean) => void;
  clearRide: () => void;
  take: (canOpenInbox: boolean) => MapLink | null;
};

const DeferredMapLink = React.createContext<MapLinkQueue | null>(null);

/**
 * Support handoffs may be received before sign-in; ride invitations are
 * captured only by the canonical signed-in Map, as before. Both offer the
 * latest valid request to one in-memory slot, so unblocking guidance cannot
 * open a ride form behind the Inbox.
 */
export function SupportInboxLinkProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const enabled = process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED === 'true';
  const [foreground, setForeground] = React.useState(() => AppState.currentState == null || AppState.currentState === 'active');
  const [version, advance] = React.useReducer((n: number) => n + 1, 0);
  const pending = React.useRef<MapLink | null>(null);
  const sawWarmLink = React.useRef(false);
  const sawColdLink = React.useRef(false);
  const offer = React.useCallback((link: MapLink, warm: boolean) => {
    // A delayed initial-URL lookup must never supersede a warm tap, even
    // if it was captured by the other listener.
    if (!warm && (sawWarmLink.current || sawColdLink.current)) return;
    if (warm) sawWarmLink.current = true;
    else sawColdLink.current = true;
    pending.current = link;
    advance();
  }, []);
  const clearRide = React.useCallback(() => {
    if (pending.current?.kind === 'ride') pending.current = null;
  }, []);
  const take = React.useCallback((canOpenInbox: boolean): MapLink | null => {
    const link = pending.current;
    if (!link) return null;
    if (link.kind === 'inbox' && (!foreground || !canOpenInbox)) return null;
    pending.current = null;
    return link.kind === 'inbox' && Date.now() >= link.expiresAt ? null : link;
  }, [foreground]);

  React.useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const accept = (url: string | null | undefined, warm: boolean) => {
      if (url === SUPPORT_INBOX_APP_LINK) offer({ kind: 'inbox', expiresAt: Date.now() + HANDOFF_TTL_MS }, warm);
    };
    const warm = Linking.addEventListener('url', ({ url }) => accept(url, true));
    const foregroundSub = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    void Linking.getInitialURL().then((url) => {
      if (alive) accept(url, false);
    }).catch(() => undefined);
    return () => {
      alive = false;
      warm.remove();
      foregroundSub.remove();
    };
  }, [enabled, offer]);

  // Publishing a new queue identity wakes the Map effect at the next commit.
  const queue = React.useMemo(() => ({ offer, clearRide, take, version }), [offer, clearRide, take, version]);
  return <DeferredMapLink.Provider value={queue}>{children}</DeferredMapLink.Provider>;
}

/** Only the canonical Map mounts the ride listener or consumes either intent. */
export function useDeferredMapLink(enabled: boolean, blocked: boolean, openRide: (code: string) => void, openInbox?: () => void): void {
  const queue = React.useContext(DeferredMapLink);
  const offer = queue?.offer;
  const clearRide = queue?.clearRide;
  React.useEffect(() => {
    if (!enabled || !offer) return;
    let alive = true;
    const accept = (url: string | null | undefined, warm: boolean) => {
      const code = parseRideInviteLink(url);
      if (code) offer({ kind: 'ride', code }, warm);
    };
    const sub = Linking.addEventListener('url', ({ url }) => accept(url, true));
    void Linking.getInitialURL().then((url) => {
      if (alive) accept(url, false);
    }).catch(() => undefined);
    return () => {
      alive = false;
      sub.remove();
      clearRide?.();
    };
  }, [enabled, offer, clearRide]);

  React.useEffect(() => {
    if (!enabled || blocked || !queue) return;
    const link = queue.take(Boolean(openInbox));
    if (link?.kind === 'ride') openRide(link.code);
    else if (link?.kind === 'inbox') openInbox?.();
  }, [enabled, blocked, queue, openRide, openInbox]);
}
