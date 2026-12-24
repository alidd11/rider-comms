export type MapActionSource = 'nearby-join' | 'hazard-report' | 'hazard-vote';

export type MapActionIssue = {
  readonly tone: 'warning' | 'error';
  readonly message: string;
};

/** Capture the current map/attempt before awaiting; undefined keeps the
 * existing platform-specific fallback for callers without a visible banner. */
export type BeginMapActionIssue = (source: MapActionSource) => ((issue: MapActionIssue) => void) | undefined;

export const MAP_ACTION_ISSUE_MS = 8_000;
