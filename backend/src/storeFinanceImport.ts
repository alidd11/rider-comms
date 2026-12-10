import type { Pool } from 'pg';
import { createGoogleFinanceSource } from './googleFinanceDownload.ts';
import { createAppleFinanceSource, FinanceDownloadError } from './storeFinanceDownload.ts';
import { parseFinanceRows, type FinanceSource } from './storeFinanceParser.ts';
import type { readStoreFinanceConfig } from './storeFinanceConfig.ts';
import { replaceFinanceSnapshot } from './storeFinanceStore.ts';

type Setup = ReturnType<typeof readStoreFinanceConfig>;
type Period = { source: FinanceSource; period: string };
const DAY = 86_400_000;
export const STORE_FINANCE_INTERVAL_MS = DAY;

function utcMonth(at: Date, offset: number) {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + offset, 1));
}
function appleFiscalLabel(nominal: Date) {
  const month = nominal.getUTCMonth(); // Apple's fiscal period 01 corresponds to nominal October.
  const year = nominal.getUTCFullYear() + Number(month >= 9);
  return String(year) + '-' + String((month + 3) % 12 + 1).padStart(2, '0');
}

// Query older nominal months for settled data rather than assuming an Apple
// period ends on a civil month boundary. Store the report's own settlement dates.
export function storeFinancePeriods(now: number, apple: boolean, google: boolean): Period[] {
  const at = new Date(now);
  const jobs: Period[] = [];
  if (apple) {
    for (const lag of [2, 3, 4]) {
      const period = new Date(now - lag * DAY).toISOString().slice(0, 10);
      jobs.push({ source: 'apple-sales', period }, { source: 'apple-subscriptions', period });
    }
    for (const offset of [-1, -2]) jobs.push({ source: 'apple-financial', period: appleFiscalLabel(utcMonth(at, offset)) });
  }
  if (google) {
    const current = utcMonth(at, 0).toISOString().slice(0, 7);
    const previous = utcMonth(at, -1).toISOString().slice(0, 7);
    jobs.push({ source: 'google-estimated', period: current }, { source: 'google-estimated', period: previous },
      { source: 'google-earnings', period: previous },
      { source: 'google-earnings', period: utcMonth(at, -2).toISOString().slice(0, 7) });
  }
  return jobs;
}

export function createStoreFinanceImport(setup: Setup, pool: Pool, options: {
  now?: () => number;
  request?: typeof fetch;
  repeatedFailure: (job: Period, code: string) => void;
}) {
  const now = options.now ?? Date.now;
  const apple = setup.apple.state === 'configured' ? setup.apple.settings : null;
  const google = setup.google.state === 'configured' ? setup.google.settings : null;
  const getApple = apple && createAppleFinanceSource(apple, options.request, now);
  const getGoogle = google && createGoogleFinanceSource(google, options.request, now);
  if (!getApple && !getGoogle) return null;
  return async () => {
    const counts = { imported: 0, missing: 0, failed: 0 };
    for (const job of storeFinancePeriods(now(), Boolean(apple), Boolean(google))) {
      const { source, period } = job;
      const key = `store-finance-errors:${source}:${period}`;
      const fetchedAt = now();
      try {
        const data = source === 'google-estimated' || source === 'google-earnings'
          ? await getGoogle?.(source, period) : await getApple?.(source, period);
        if (data == null) {
          // An empty report is different from Apple/Google not publishing a
          // file. Do not replace a previous snapshot or alert on a missing file.
          counts.missing++;
          continue;
        }
        const rows = parseFinanceRows(source, data, {
          day: period, appleAppId: apple?.appId, appleSku: apple?.appSku, googlePackage: google?.packageName,
        });
        if (await replaceFinanceSnapshot(pool, { source, period, fetchedAt, rows }, now())) counts.imported++;
        await pool.query('DELETE FROM retention_sweep_status WHERE job = $1', [key]);
      } catch (error) {
        counts.failed++;
        const code = error instanceof FinanceDownloadError ? error.code : 'parse_or_storage';
        const failure = await pool.query<{ failures: string }>(
          `INSERT INTO retention_sweep_status(job,last_failure_at,last_counts)
             VALUES ($1,$2,jsonb_build_object('failures',1,'kind',$3::text))
           ON CONFLICT(job) DO UPDATE SET last_failure_at=EXCLUDED.last_failure_at,
             last_counts=jsonb_build_object('failures',LEAST(COALESCE((retention_sweep_status.last_counts->>'failures')::int,0)+1,3),'kind',$3::text)
           RETURNING last_counts->>'failures' AS failures`, [key, now(), code]).catch(() => null);
        if (failure?.rows[0]?.failures === '2') options.repeatedFailure(job, code);
      }
    }
    return counts;
  };
}
