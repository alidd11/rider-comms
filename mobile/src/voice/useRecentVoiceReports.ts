import * as React from 'react';

export const NEARBY_REPORT_WINDOW_MS = 5 * 60_000;
const MAX_REPORT_RIDERS = 20;
const none: ReadonlyMap<string, string> = new Map();

type History = {
  riderId: string;
  active: boolean;
  until: number | null;
  peers: ReadonlyMap<string, string>;
};

export function useRecentVoiceReports(
  riderId: string | null | undefined, active: boolean, allowed: boolean,
  connected: ReadonlySet<string>, names: ReadonlyMap<string, string>,
) {
  const [history, setHistory] = React.useState<History | null>(null);

  React.useEffect(() => {
    const now = Date.now();
    setHistory((old) => {
      if (!allowed || !riderId) return null;
      const own = old?.riderId === riderId ? old : null;
      if (!active) {
        if (own?.active && own.peers.size) return { ...own, active: false, until: now + NEARBY_REPORT_WINDOW_MS };
        return own?.until && own.until > now ? own : null;
      }
      const peers = new Map(own?.active ? own.peers : none);
      let changed = !own?.active;
      for (const id of connected) {
        const name = names.get(id) ?? peers.get(id) ?? 'Nearby rider';
        if (peers.get(id) === name) continue;
        peers.delete(id);
        peers.set(id, name);
        changed = true;
      }
      while (peers.size > MAX_REPORT_RIDERS) peers.delete(peers.keys().next().value!);
      return changed ? { riderId, active: true, until: null, peers } : own;
    });
  }, [active, allowed, connected, names, riderId]);

  const until = history && history.riderId === riderId ? history.until : null;
  React.useEffect(() => {
    if (!until) return undefined;
    const timer = setTimeout(() => {
      setHistory((current) => current?.until === until ? null : current);
    }, Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);

  const current = allowed && history && history.riderId === riderId && history.active === active ? history : null;
  const peers = current && (active || (current.until !== null && current.until > Date.now())) ? current.peers : none;
  const mounted = React.useRef(false);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const latest = React.useRef({ riderId, current });
  latest.current = { riderId, current };
  function canReport(id: string): boolean {
    const snapshot = latest.current.current;
    return mounted.current && latest.current.riderId === riderId && Boolean(snapshot?.peers.has(id)
      && (snapshot.active || (snapshot.until !== null && snapshot.until > Date.now())));
  }
  function forget(id: string): void {
    setHistory((old) => {
      if (!old || old.riderId !== riderId || !old.peers.has(id)) return old;
      const next = new Map(old.peers);
      next.delete(id);
      return { ...old, peers: next };
    });
  }
  return { peers, canReport, forget };
}
