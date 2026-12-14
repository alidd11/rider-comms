import * as React from 'react';
import { MAP_ACTION_ISSUE_MS, type BeginMapActionIssue, type MapActionIssue, type MapActionSource } from './mapActionIssue';

type ActionScope = { key: string; enabled: boolean };
type Message = { scope: ActionScope; issue: MapActionIssue };
type Messages = Partial<Record<MapActionSource, Message>>;

/** Do not surface late failures in a new trip, account, or map screen. A
 * different control's retry or success must not clear another control. */
export function useMapActionIssues(scope: React.RefObject<ActionScope>) {
  const [messages, setMessages] = React.useState<Messages>({});
  const attempts = React.useRef<Partial<Record<MapActionSource, number>>>({});
  const timers = React.useRef<Partial<Record<MapActionSource, ReturnType<typeof setTimeout>>>>({});
  React.useEffect(() => () => {
    for (const timer of Object.values(timers.current)) clearTimeout(timer);
    timers.current = {};
    attempts.current = {};
  }, []);

  const begin: BeginMapActionIssue = React.useCallback((source) => {
    const owner = scope.current;
    if (!owner.enabled) return undefined;
    const attempt = (attempts.current[source] ?? 0) + 1;
    attempts.current[source] = attempt;
    clearTimeout(timers.current[source]);
    setMessages(current => current[source] ? { ...current, [source]: undefined } : current);
    return (issue) => {
      if (scope.current !== owner || attempts.current[source] !== attempt) return;
      setMessages(current => ({ ...current, [source]: { scope: owner, issue } }));
      clearTimeout(timers.current[source]);
      timers.current[source] = setTimeout(() => {
        setMessages(current => current[source]?.scope === owner && attempts.current[source] === attempt
          ? { ...current, [source]: undefined } : current);
      }, MAP_ACTION_ISSUE_MS);
    };
  }, [scope]);

  return {
    begin,
    issueFor: (source: MapActionSource) => {
      const message = messages[source];
      return message && message.scope === scope.current ? message.issue : null;
    },
  };
}
