/** Offline-only route projection combining bounded passage windows and
 * exact continuous in-zone driving. Not a road detector or a fee quote. */
import { summarizeRouteChargeWindows, type RouteChargeWindowPassage } from './routeChargeWindowSummary.ts';
import { reviewDailyDrivingInterval, type DailyDrivingInterval, type DailyDrivingReview } from './dailyDrivingInterval.ts';
import { validChargingZoneId, type ChargeVehicleClass, type ChargingSchemeId } from './chargingRules.ts';

export interface ObservedZoneDriving extends Omit<DailyDrivingInterval, 'vehicleClass'> {
  eventId: string;
  schemeId: ChargingSchemeId;
  zoneId?: string;
}
export interface CombinedChargeObservationReview {
  status: 'advisory_only' | 'blocked';
  possibleDailyChargeDays: number;
  possibleCrossingCharges: number;
  unknownObservationCount: number;
  reason?: 'invalid_observations' | 'duplicate_event' | 'no_evidence';
  intervalReviews: { eventId: string; review: DailyDrivingReview }[];
  routeCoverageComplete: false;
  needsVerification: true;
  productionApproved: false;
}
const MAX_OBSERVATIONS = 256;
const validId = (value: unknown): value is string => typeof value === 'string'
  && value.trim().length > 0 && value.length <= 128;

/** Both inputs must refer to the same route and vehicle. That identity is not
 * authenticated here. Deduplicate by scheme, authority zone and London date.
 * Intervals deliberately do not grant entitlement waivers. */
export function summarizeCombinedChargeObservations(
  vehicleClass: ChargeVehicleClass,
  passages: readonly RouteChargeWindowPassage[],
  intervals: readonly ObservedZoneDriving[],
  activeVehicleBindingId?: string,
): CombinedChargeObservationReview {
  const blocked = (reason: CombinedChargeObservationReview['reason']): CombinedChargeObservationReview => ({
    status: 'blocked', reason, possibleDailyChargeDays: 0, possibleCrossingCharges: 0,
    unknownObservationCount: 0, intervalReviews: [], routeCoverageComplete: false,
    needsVerification: true, productionApproved: false,
  });
  if (!Array.isArray(passages) || !Array.isArray(intervals)
    || passages.length + intervals.length > MAX_OBSERVATIONS) return blocked('invalid_observations');
  if (!passages.length && !intervals.length) return blocked('no_evidence');
  const ids = new Set<string>();
  for (const event of [...passages, ...intervals]) {
    if (!event || !validId(event.eventId)) return blocked('invalid_observations');
    if (ids.has(event.eventId)) return blocked('duplicate_event');
    ids.add(event.eventId);
  }
  const crossingSummary = summarizeRouteChargeWindows(vehicleClass, passages, activeVehicleBindingId);
  if (crossingSummary.reason && crossingSummary.reason !== 'no_evidence') return blocked('invalid_observations');
  const daily = new Set<string>();
  const add = (schemeId: ChargingSchemeId, zoneId: string | undefined, date: string): void => {
    daily.add(JSON.stringify([schemeId, zoneId ?? '', date]));
  };
  for (const event of crossingSummary.results) {
    const assessment = event.assessment.assessment;
    if (event.assessment.status === 'consistent' && assessment?.outcome === 'possible_charge'
      && assessment.unit === 'daily' && assessment.localDate) add(event.schemeId, event.zoneId, assessment.localDate);
  }
  let unknown = crossingSummary.unknownEventCount;
  const intervalReviews: CombinedChargeObservationReview['intervalReviews'] = [];
  for (const interval of intervals) {
    const matches = interval.rule?.schemeId === interval.schemeId
      && validChargingZoneId(interval.schemeId, interval.zoneId)
      && interval.rule?.zoneId === interval.zoneId;
    const review = matches ? reviewDailyDrivingInterval({ ...interval, vehicleClass }) :
      { status: 'unknown' as const, possibleChargeDates: [], unknownDates: [],
        routeCoverageComplete: false as const, productionApproved: false as const };
    intervalReviews.push({ eventId: interval.eventId, review });
    if (review.status === 'unknown') unknown += 1;
    for (const date of review.possibleChargeDates) add(interval.schemeId, interval.zoneId, date);
  }
  return { status: 'advisory_only', possibleDailyChargeDays: daily.size,
    possibleCrossingCharges: crossingSummary.possibleCrossingCharges,
    unknownObservationCount: unknown, intervalReviews, routeCoverageComplete: false,
    needsVerification: true, productionApproved: false };
}
