import * as React from 'react';
import { AppState } from 'react-native';

type AuthorizationRequest = { startedAt: number; generation: number };

/**
 * Nearby authorization is a wall-clock deadline. The timer handles normal
 * foreground scheduling; AppState closes expired rooms if JS was suspended.
 */
export function useNearbyVoiceAuthorization(active: boolean, onExpire: () => void) {
  const deadline = React.useRef<number | undefined>(undefined);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const generation = React.useRef(0);
  const authorized = React.useRef(false);
  const [resumeVersion, setResumeVersion] = React.useState(0);

  const clear = React.useCallback(() => {
    deadline.current = undefined;
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
  }, []);

  const expire = React.useCallback(() => {
    clear();
    onExpire();
  }, [clear, onExpire]);

  const reset = React.useCallback(() => {
    clear();
    authorized.current = false;
    generation.current += 1;
  }, [clear]);

  React.useEffect(() => reset, [active, reset]);

  const startRequest = React.useCallback((): AuthorizationRequest =>
    ({ startedAt: Date.now(), generation: generation.current }), []);

  const acceptResponse = React.useCallback((request: AuthorizationRequest, leaseMs: number): boolean => {
    if (request.generation !== generation.current) return false;
    const now = Date.now();
    if (deadline.current !== undefined && now >= deadline.current) expire();
    // Time in transit or suspended JS never extends the server lease.
    const nextDeadline = request.startedAt + leaseMs;
    if (now >= nextDeadline) return false;

    clear();
    authorized.current = true;
    deadline.current = nextDeadline;
    timer.current = setTimeout(expire, nextDeadline - now);
    return true;
  }, [clear, expire]);

  const hasAuthorized = React.useCallback(() => authorized.current, []);

  React.useEffect(() => {
    if (!active) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !authorized.current) return;
      if (deadline.current !== undefined) {
        if (Date.now() < deadline.current) return;
        expire();
      }
      // Fence a request already in flight before React schedules the fetch
      // effect again; its cleanup alone may be too late to reject the reply.
      generation.current += 1;
      setResumeVersion((version) => version + 1);
    });
    return () => subscription.remove();
  }, [active, expire]);

  return { startRequest, acceptResponse, hasAuthorized, resumeVersion };
}
