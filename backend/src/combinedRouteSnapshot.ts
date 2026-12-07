/** Offline extension of the existing route coherence fence. The combined
 * projection is not an approved Maps contract, operator evidence or road match. */
import { reviewChargeRouteSnapshot } from './chargeRouteSnapshot.ts';
import { summarizeCombinedChargeObservations, type ObservedZoneDriving,
  type CombinedChargeObservationReview } from './combinedChargeObservations.ts';
import { parseChargeInstant } from './chargeInstant.ts';
import type { ChargeVehicleClass } from './chargingRules.ts';
import type { RouteChargeWindowPassage } from './routeChargeWindowSummary.ts';

export interface CombinedRouteSnapshotReview {
  status: 'internally_consistent' | 'blocked';
  reason: 'coherent_observations' | 'crossing_snapshot_rejected' | 'invalid_interval_list'
    | 'stale_interval_route' | 'interval_graph_mismatch' | 'invalid_interval' | 'combined_projection_rejected';
  summary?: CombinedChargeObservationReview;
  routeCoverageComplete: false;
  needsVerification: true;
  productionApproved: false;
}
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object'
  && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** The existing crossing snapshot must first pass its own full identity and
 * passage-window checks. Each interval independently identifies the same route
 * and graph. Directed edge IDs are declared, not proven, and no waiver can be
 * granted through this wrapper: a trusted vehicle binding issuer is not ready. */
export function reviewCombinedRouteSnapshot(expected: unknown, candidate: unknown): CombinedRouteSnapshotReview {
  const result = (reason: CombinedRouteSnapshotReview['reason'], summary?: CombinedChargeObservationReview): CombinedRouteSnapshotReview =>
    ({ status: summary ? 'internally_consistent' : 'blocked', reason,
      ...(summary ? { summary } : {}), routeCoverageComplete: false, needsVerification: true, productionApproved: false });
  if (reviewChargeRouteSnapshot(expected, candidate).status !== 'internally_consistent'
    || !record(candidate)) return result('crossing_snapshot_rejected');
  const intervals = candidate.zoneIntervals;
  const crossings = candidate.observations as { passage: RouteChargeWindowPassage }[];
  if (!Array.isArray(intervals) || crossings.length + intervals.length > 256) return result('invalid_interval_list');
  const driving: ObservedZoneDriving[] = [];
  for (const entry of intervals as unknown[]) {
    if (!record(entry)) return result('invalid_interval');
    if (entry.routeId !== candidate.routeId || entry.revision !== candidate.revision) return result('stale_interval_route');
    if (entry.graphBuildSha256 !== candidate.graphBuildSha256) return result('interval_graph_mismatch');
    const observation = entry.interval;
    if (typeof entry.occurrenceId !== 'string' || !TOKEN.test(entry.occurrenceId)
      || !record(observation) || observation.eventId !== entry.occurrenceId
      || !Array.isArray(entry.directedEdgeIds) || entry.directedEdgeIds.length < 1 || entry.directedEdgeIds.length > 1024
      || entry.directedEdgeIds.some(id => typeof id !== 'string' || !TOKEN.test(id))) return result('invalid_interval');
    const start = parseChargeInstant(observation.startedAt);
    const end = parseChargeInstant(observation.endedAt);
    if (start === null || end === null || end <= start || end - start > 120 * 60_000) return result('invalid_interval');
    driving.push(observation as unknown as ObservedZoneDriving);
  }
  const summary = summarizeCombinedChargeObservations(candidate.vehicleClass as ChargeVehicleClass,
    crossings.map(entry => entry.passage), driving);
  return summary.status === 'advisory_only' ? result('coherent_observations', summary) : result('combined_projection_rejected');
}
