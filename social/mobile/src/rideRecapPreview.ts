/**
 * Local-only display model for a rider-selected finished ride.
 *
 * Deliberately takes no paths, locations, timestamps, identities or photos.
 * The return value is not an upload payload and does not grant access.
 */
export interface RecapStatistics {
  durationMs: number;
  distanceMeters: number | null;
  riders: number;
}

export interface RecapPreviewChoices {
  includeDistance?: boolean;
  includeRiderCount?: boolean;
  distanceUnit?: 'mi' | 'km';
}

export interface RecapPreview {
  title: 'Ride recap';
  notice: 'Preview only. No map. Nothing is shared.';
  rows: Array<{ label: 'Ride time' | 'Distance' | 'Riders'; value: string }>;
}

const MAX_DURATION_MS = 31 * 24 * 60 * 60 * 1000;
const METRES_PER_MILE = 1609.344;

export function buildRideRecapPreview(
  input: RecapStatistics,
  choices: RecapPreviewChoices = {},
): RecapPreview | null {
  const { durationMs, distanceMeters, riders } = input;
  if (!Number.isFinite(durationMs) || durationMs < 60_000 || durationMs > MAX_DURATION_MS) return null;

  const minutes = Math.floor(durationMs / 60_000);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const time = !hours ? `${minutes} min` : remainder ? `${hours} h ${remainder} min` : `${hours} h`;
  const rows: RecapPreview['rows'] = [{ label: 'Ride time', value: time }];

  if (choices.includeDistance === true && distanceMeters !== null &&
      Number.isFinite(distanceMeters) && distanceMeters >= 0) {
    const unit = choices.distanceUnit === 'km' ? 'km' : 'mi';
    const distance = distanceMeters / (unit === 'km' ? 1000 : METRES_PER_MILE);
    const value = distance === 0 ? `0 ${unit}` : distance < 0.1 ? `<0.1 ${unit}` : `${distance.toFixed(1)} ${unit}`;
    rows.push({ label: 'Distance', value });
  }
  if (choices.includeRiderCount === true && Number.isSafeInteger(riders) && riders >= 1) {
    rows.push({ label: 'Riders', value: String(riders) });
  }

  return { title: 'Ride recap', notice: 'Preview only. No map. Nothing is shared.', rows };
}

export interface ManualRecapInput {
  minutes: string;
  distanceMiles: string;
  riders: string;
}

type ManualRecapResult = { ok: true; preview: RecapPreview } | {
  ok: false;
  field: keyof ManualRecapInput;
  message: string;
};

export function buildManualRideRecapPreview(input: ManualRecapInput): ManualRecapResult {
  const minutes = input.minutes.trim();
  const distance = input.distanceMiles.trim();
  const riders = input.riders.trim();
  if (!/^\d{1,5}$/.test(minutes) || Number(minutes) < 1 || Number(minutes) * 60_000 > MAX_DURATION_MS) {
    return { ok: false, field: 'minutes', message: 'Enter ride time in whole minutes (1–44,640).' };
  }
  if (distance && !/^\d{1,5}(?:[.,]\d{1,2})?$/.test(distance)) {
    return { ok: false, field: 'distanceMiles', message: 'Enter a distance in miles, with up to two decimal places, or leave it blank.' };
  }
  if (riders && (!/^\d{1,4}$/.test(riders) || Number(riders) < 1)) {
    return { ok: false, field: 'riders', message: 'Enter the total number of riders, including you, or leave it blank.' };
  }
  const preview = buildRideRecapPreview({
    durationMs: Number(minutes) * 60_000,
    distanceMeters: distance ? Number(distance.replace(',', '.')) * METRES_PER_MILE : null,
    riders: Number(riders),
  }, { includeRiderCount: riders !== '', includeDistance: distance !== '' });
  return preview ? { ok: true, preview }
    : { ok: false, field: 'minutes', message: 'Enter ride time in whole minutes (1–44,640).' };
}
