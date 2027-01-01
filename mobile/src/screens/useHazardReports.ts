import type { BeginMapActionIssue } from './mapActionIssue';
import * as React from 'react';
import { AccessibilityInfo, Alert, Platform } from 'react-native';
import { riderPrivateCache } from '../security/privateCache';
import type { HazardReport, HazardType } from '@rider-comms/shared';
import { ApiError } from '../api/client';
import type { RiderCommsClient } from '../api/client';
import { haptics } from '../haptics';
import { HAZARD_TYPE_META } from './HazardReportSheet';

// Navigation updates GPS frequently; keep the hazard network refresh on a
// one-minute cadence while recomputing route-relative distance locally.
const HAZARD_REFRESH_INTERVAL_MS = 60_000;
const HAZARD_CONFIRMATION_MS = 5_000;
// A report made with no signal is kept and retried, because riders lose
// signal on exactly the roads worth reporting. After half an hour the
// hazard may be gone, so an unsent report is dropped.
export const QUEUED_REPORT_RETRY_MS = 15_000;
export const QUEUED_REPORT_MAX_AGE_MS = 30 * 60_000;

interface QueuedReport { hazardType: HazardType; lat: number; lon: number; queuedAt: number }

/** Waiting reports are kept on the device per rider,
 * so closing the app doesn't lose them, and a report is
 * never sent from a different account after a sign-out. */
export function queuedReportsStorageKey(riderId: string): string {
  return `riderComms.queuedHazardReports.${riderId}`;
}

/** Reads saved reports, dropping anything malformed. Expired ones are kept
 * so the retry can say they couldn't be sent. */
export function parseQueuedReports(raw: string | null): QueuedReport[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is QueuedReport => Boolean(entry)
      && typeof entry === 'object'
      && Object.hasOwn(HAZARD_TYPE_META, entry.hazardType)
      && Number.isFinite(entry.lat) && Math.abs(entry.lat) <= 90
      && Number.isFinite(entry.lon) && Math.abs(entry.lon) <= 180
      && Number.isFinite(entry.queuedAt))
      .slice(0, 20)
      .map(({ hazardType, lat, lon, queuedAt }) => ({ hazardType, lat, lon, queuedAt }));
  } catch {
    return [];
  }
}

/** Shown on the map while reports wait for signal. */
export function queuedReportsText(count: number): string {
  return count === 1 ? 'Road report waiting to send.' : `${count} road reports waiting to send.`;
}

function canRetryReport(error: unknown): boolean {
  // Don't replay a report the service has actually rejected, including a
  // rate limit. Network failure, request timeout and transient 5xx can recover.
  return !(error instanceof ApiError) || error.status === 408 || error.status >= 500;
}

function apiErrorCode(error: unknown): string {
  return error instanceof ApiError
    && typeof error.body === 'object'
    && error.body
    && 'error' in (error.body as Record<string, unknown>)
    ? String((error.body as Record<string, unknown>).error)
    : '';
}

export interface HazardReports {
  hazards: HazardReport[];
  selectedHazardId: string | null;
  setSelectedHazardId: React.Dispatch<React.SetStateAction<string | null>>;
  selectedHazard: HazardReport | null;
  reportSheetOpen: boolean;
  openReportSheet: () => Promise<void>;
  closeReportSheet: () => void;
  handleReport: (hazardType: HazardType) => Promise<void>;
  handleVote: (hazardId: string, direction: 'confirm' | 'deny') => Promise<void>;
  /** Confirms the rider's own report on its card. */
  reportNotice: { hazardId: string; text: string } | null;
  /** Reports made with no signal, still waiting to be sent. */
  queuedReportCount: number;
}

/**
 * Owns the nearby-hazard network layer (fetch/report/vote) and the report
 * sheet's own open/close state. Takes the rider's current location as a
 * ref (so a GPS tick doesn't tear this down and refetch) plus a getter for
 * an on-demand fresh fix, mirroring how MapScreen itself sources location.
 */
export function useHazardReports(
  client: RiderCommsClient,
  hasCurrentLocation: boolean,
  currentLocationRef: React.RefObject<{ lat: number; lon: number } | null>,
  requestCurrentLocation: (onSettingsRecovery?: () => void) => Promise<{ lat: number; lon: number } | null>,
  announce: (text: string) => void = (text) => AccessibilityInfo.announceForAccessibility(text),
  riderId: string | null = null,
  beginActionIssue?: BeginMapActionIssue,
): HazardReports {
  const [hazards, setHazards] = React.useState<HazardReport[]>([]);
  const [selectedHazardId, setSelectedHazardId] = React.useState<string | null>(null);
  const pendingHazardReportLocation = React.useRef<{ lat: number; lon: number } | null>(null);
  const [reportSheetOpen, setReportSheetOpen] = React.useState(false);
  const [reportNotice, setReportNotice] = React.useState<{ hazardId: string; text: string } | null>(null);
  React.useEffect(() => {
    if (!reportNotice) return;
    const timer = setTimeout(() => setReportNotice(null), HAZARD_CONFIRMATION_MS);
    return () => clearTimeout(timer);
  }, [reportNotice]);
  const hazardsRef = React.useRef(hazards);
  hazardsRef.current = hazards;
  // A refresh that started before a successful report (or a fresher refresh)
  // must not replace the map with an older snapshot.
  const hazardVersion = React.useRef(0);
  const appliedHazardVersion = React.useRef(0);
  const [queuedReports, setQueuedReports] = React.useState<QueuedReport[]>([]);
  const queuedReportsRef = React.useRef(queuedReports);
  queuedReportsRef.current = queuedReports;
  // Hydrate only committed encrypted queue records. Never rewrite a failed read as empty.
  const queueRevision = React.useRef(0);
  const queueLeaseRef = React.useRef<ReturnType<typeof riderPrivateCache.lease>>(null);
  React.useEffect(() => {
    setQueuedReports([]);
    if (!riderId) return;
    let cancelled = false;
    const revision = ++queueRevision.current;
    const lease = riderPrivateCache.lease(riderId);
    queueLeaseRef.current = lease;
    riderPrivateCache.read(lease, queuedReportsStorageKey(riderId))
      .then(raw => { if (!cancelled && queueRevision.current === revision) setQueuedReports(parseQueuedReports(raw)); })
      .catch(() => {});
    return () => { cancelled = true; if (queueLeaseRef.current === lease) queueLeaseRef.current = null; };
  }, [riderId]);
  const announceRef = React.useRef(announce);
  announceRef.current = announce;

  React.useEffect(() => {
    if (!hasCurrentLocation) { setHazards([]); return; }
    let cancelled = false;
    async function fetchHazards() {
      const location = currentLocationRef.current;
      if (!location) return;
      const version = ++hazardVersion.current;
      try {
        const { hazards: fetched } = await client.getNearbyHazards(location.lat, location.lon);
        // A reply without a list keeps the last one (web: loadNearbyHazards).
        if (!cancelled && version > appliedHazardVersion.current && Array.isArray(fetched)) {
          appliedHazardVersion.current = version;
          setHazards(fetched);
        }
      } catch {
        // Nearby hazards are a secondary layer on top of the core map.
      }
    }
    void fetchHazards();
    const interval = setInterval(() => void fetchHazards(), HAZARD_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
    // currentLocationRef is a stable ref object; its .current mutating
    // doesn't need to retrigger this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, hasCurrentLocation]);

  const selectedHazard = hazards.find((h) => h.id === selectedHazardId) ?? null;

  const openReportSheet = React.useCallback(async (): Promise<void> => {
    const publishIssue = Platform.OS === 'ios' ? beginActionIssue?.('hazard-report') : undefined;
    let settingsRecoveryShown = false;
    const location = currentLocationRef.current ?? (publishIssue
      ? await requestCurrentLocation(() => { settingsRecoveryShown = true; })
      : await requestCurrentLocation());
    if (!location) {
      if (settingsRecoveryShown) return;
      const message = 'Allow location while using Rider Comms before reporting a road hazard.';
      if (publishIssue) publishIssue({ tone: 'warning', message });
      else Alert.alert('Location needed', message);
      return;
    }
    // Snapshot the authoritative device fix when reporting starts. Keep the
    // incident where the rider observed it even if they move while choosing
    // a category; do not infer or road-snap the coordinate.
    pendingHazardReportLocation.current = { lat: location.lat, lon: location.lon };
    setReportSheetOpen(true);
  }, [beginActionIssue, currentLocationRef, requestCurrentLocation]);

  const closeReportSheet = React.useCallback(() => {
    pendingHazardReportLocation.current = null;
    setReportSheetOpen(false);
  }, []);

  const handleReport = React.useCallback(async (hazardType: HazardType): Promise<void> => {
    // Consume the sheet's location once so a second tap cannot resend the report.
    const reportLocation = pendingHazardReportLocation.current;
    pendingHazardReportLocation.current = null;
    setReportSheetOpen(false);
    if (!reportLocation) return;
    const lease = queueLeaseRef.current;
    const publishIssue = Platform.OS === 'ios' ? beginActionIssue?.('hazard-report') : undefined;
    const label = HAZARD_TYPE_META[hazardType].label;
    try {
      const created = await client.createHazard(hazardType, reportLocation.lat, reportLocation.lon);
      haptics.success();
      // The server folds a report of the same hazard close by into the
      // existing one, counting this rider's sighting as a confirmation.
      const alreadyReported = hazardsRef.current.some((hazard) => hazard.id === created.id);
      const text = alreadyReported ? `${label} already reported here. Thanks for confirming it.` : `${label} reported.`;
      setReportNotice({ hazardId: created.id, text });
      announceRef.current(text);
      appliedHazardVersion.current = ++hazardVersion.current;
      setHazards((current) => [created, ...current.filter((hazard) => hazard.id !== created.id)]);
      setSelectedHazardId(created.id);
    } catch (error) {
      if (canRetryReport(error)) {
        // Keep a temporary failure queued rather than interrupting the rider
        // or showing a success that the server has not acknowledged.
        if (!riderId || !lease) {
          const message = 'Couldn’t save that road report offline. Try again when connected.';
          if (publishIssue) publishIssue({ tone: 'error', message });
          else Alert.alert('Couldn’t report hazard', message);
          return;
        }
        try {
          const pending = { hazardType, lat: reportLocation.lat, lon: reportLocation.lon, queuedAt: Date.now() };
          const raw = await riderPrivateCache.update(lease, queuedReportsStorageKey(riderId), previous => {
            const current = parseQueuedReports(previous);
            if (current.length >= 20) throw new Error('Private cache unavailable');
            return JSON.stringify([...current, pending]);
          });
          if (queueLeaseRef.current !== lease) return;
          queueRevision.current++;
          setQueuedReports(parseQueuedReports(raw));
          announceRef.current(`Your ${label.toLowerCase()} report is waiting to send. We’ll try again shortly.`);
        } catch {
          if (queueLeaseRef.current !== lease) return;
          const message = 'Couldn’t save that road report offline. Try again when connected.';
          if (publishIssue) publishIssue({ tone: 'error', message });
          else Alert.alert('Couldn’t report hazard', message);
        }
        return;
      }
      const code = apiErrorCode(error);
      const verifyEmail = code === 'email_verification_required';
      const message = verifyEmail ? 'Verify your email to report road hazards: Settings → Account and login → Email.'
        : 'Couldn’t send that road report. Try again.';
      if (publishIssue) publishIssue({ tone: verifyEmail ? 'warning' : 'error', message });
      else Alert.alert(verifyEmail ? 'Verify your email' : 'Couldn’t report hazard', message);
    }
  }, [beginActionIssue, client, riderId]);

  // Retry reports made with no signal. Each is sent once; one that the
  // server turns down, or that has waited too long, is dropped.
  const hasQueuedReports = queuedReports.length > 0;
  React.useEffect(() => {
    if (!hasQueuedReports || !riderId) return;
    const lease = queueLeaseRef.current;
    if (!lease) return;
    let cancelled = false;
    const currentLease = () => !cancelled && queueLeaseRef.current === lease && riderPrivateCache.lease(riderId) === lease;
    let sending = false;
    const interval = setInterval(() => {
      if (sending) return;
      sending = true;
      void (async () => {
        try {
          for (const report of queuedReportsRef.current) {
            if (!currentLease()) return;
            const label = HAZARD_TYPE_META[report.hazardType].label;
            if (Date.now() - report.queuedAt > QUEUED_REPORT_MAX_AGE_MS) {
              announceRef.current(`Couldn’t send your earlier ${label.toLowerCase()} report before it expired.`);
            } else {
              try {
                const created = await client.createHazard(report.hazardType, report.lat, report.lon);
                if (!currentLease()) return;
                appliedHazardVersion.current = ++hazardVersion.current;
                setHazards((current) => [created, ...current.filter((hazard) => hazard.id !== created.id)]);
                announceRef.current(`${label} report sent.`);
              } catch (error) {
                if (!currentLease() || canRetryReport(error)) break;
                announceRef.current(`Couldn’t send your earlier ${label.toLowerCase()} report. It wasn’t accepted.`);
              }
            }
            try {
              const raw = await riderPrivateCache.update(lease, queuedReportsStorageKey(riderId), previous => {
                const current = parseQueuedReports(previous);
                const index = current.findIndex(entry => entry.queuedAt === report.queuedAt && entry.hazardType === report.hazardType && entry.lat === report.lat && entry.lon === report.lon);
                if (index >= 0) current.splice(index, 1);
                return current.length ? JSON.stringify(current) : null;
              });
              if (!currentLease()) return;
              queueRevision.current++;
              setQueuedReports(parseQueuedReports(raw));
            } catch { break; }
          }
        } finally {
          sending = false;
        }
      })();
    }, QUEUED_REPORT_RETRY_MS);
    return () => { cancelled = true; clearInterval(interval); };
  }, [client, hasQueuedReports, riderId]);

  const handleVote = React.useCallback(async (hazardId: string, direction: 'confirm' | 'deny'): Promise<void> => {
    const publishIssue = Platform.OS === 'ios' ? beginActionIssue?.('hazard-vote') : undefined;
    try {
      if (direction === 'confirm') await client.confirmHazard(hazardId);
      else await client.denyHazard(hazardId);
      appliedHazardVersion.current = ++hazardVersion.current;
      // The response acknowledges the request, not a count change: votes
      // from the reporter or repeated votes can be no-ops. Keep server counts
      // until the already-scheduled refresh rather than inventing a vote.
    } catch (error) {
      const code = apiErrorCode(error);
      const verifyEmail = code === 'email_verification_required';
      const message = verifyEmail ? 'Verify your email to report road hazards: Settings → Account and login → Email.'
        : 'Couldn’t update that road report. Check your connection and try again.';
      if (publishIssue) publishIssue({ tone: verifyEmail ? 'warning' : 'error', message });
      else Alert.alert(verifyEmail ? 'Verify your email' : 'Couldn’t update road report', message);
    }
    setSelectedHazardId(null);
  }, [beginActionIssue, client]);

  return {
    hazards,
    selectedHazardId,
    setSelectedHazardId,
    selectedHazard,
    reportSheetOpen,
    openReportSheet,
    closeReportSheet,
    handleReport,
    handleVote,
    reportNotice: reportNotice && reportNotice.hazardId === selectedHazardId ? reportNotice : null,
    queuedReportCount: queuedReports.length,
  };
}
