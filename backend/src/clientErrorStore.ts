import { createHash } from 'node:crypto';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import type { ClientErrorPlatform, ClientErrorReport } from './clientErrors.ts';

// App crash and error reports for the Staff Hub's System page. Reports are
// grouped by platform, app version, where they happened and the message, so
// staff see "this crash, this many times, on these versions" rather than a
// log stream. Only the fields /client-errors already accepts are kept (no
// rider id, no IP), the group list is capped because anyone can post a
// report, and the retention sweep removes groups not seen for 30 days.

export const CLIENT_ERROR_RETENTION_DAYS = 30;
/** New kinds of report stop being stored past this many groups; reports of
 * kinds already stored keep counting. */
export const MAX_CLIENT_ERROR_GROUPS = 2_000;
export const CLIENT_ERROR_WINDOWS = [1, 7, 30] as const;
const TOP_GROUPS = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

export function epochDay(now: number): number {
  return Math.floor(now / DAY_MS);
}

export function clientErrorFingerprint(report: Pick<ClientErrorReport, 'platform' | 'appVersion' | 'context' | 'message'>): string {
  return createHash('sha256')
    .update([report.platform, report.appVersion, report.context, report.message].join('\u0000'))
    .digest('hex');
}

export interface ClientErrorGroup {
  fingerprint: string;
  platform: ClientErrorPlatform;
  appVersion: string;
  context: string;
  message: string;
  sampleStack: string;
  reports: number;
  fatal: number;
  firstSeen: number;
  lastSeen: number;
}

export interface ClientErrorSummary {
  days: number;
  totals: { reports: number; fatal: number; byPlatform: Record<ClientErrorPlatform, { reports: number; fatal: number }> };
  groups: ClientErrorGroup[];
  /** Kinds of report past the cap aren't stored; staff should know. */
  groupsFull: boolean;
}

interface GroupRow {
  fingerprint: string;
  platform: ClientErrorPlatform;
  app_version: string;
  context: string;
  message: string;
  sample_stack: string;
  reports: string | number;
  fatal: string | number;
  first_seen: string | number;
  last_seen: string | number;
}

export class ClientErrorStore {
  /** Counts one report. Returns false when it's a new kind of report and
   * the group list is full, so it wasn't stored. */
  async record(report: ClientErrorReport, now = Date.now()): Promise<boolean> {
    await ensureMigrated();
    const fingerprint = clientErrorFingerprint(report);
    // A report may wait on another transaction. Keep observation times
    // monotonic even when the database receives them out of order.
    return withTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE client_error_groups
            SET first_seen = LEAST(first_seen, $2),
                last_seen = GREATEST(last_seen, $2),
                sample_stack = CASE WHEN $3 <> '' AND $2 >= last_seen THEN $3 ELSE sample_stack END
          WHERE fingerprint = $1`,
        [fingerprint, now, report.stack],
      );
      if (updated.rowCount === 0) {
        // Serialize admission of new groups across backend replicas; existing
        // groups take the fast path above. A concurrent first report may
        // have created this fingerprint while we waited, even at capacity.
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('client-error-group-cap-v1', 0))");
        const inserted = await client.query(
          `INSERT INTO client_error_groups (fingerprint, platform, app_version, context, message, sample_stack, first_seen, last_seen)
           SELECT $1, $2, $3, $4, $5, $6, $7, $7
            WHERE EXISTS (SELECT 1 FROM client_error_groups WHERE fingerprint = $1)
               OR (SELECT count(*) FROM client_error_groups) < $8
           ON CONFLICT (fingerprint) DO UPDATE
             SET first_seen = LEAST(client_error_groups.first_seen, EXCLUDED.first_seen),
                 last_seen = GREATEST(client_error_groups.last_seen, EXCLUDED.last_seen),
                 sample_stack = CASE
                   WHEN EXCLUDED.sample_stack <> '' AND EXCLUDED.last_seen >= client_error_groups.last_seen
                   THEN EXCLUDED.sample_stack ELSE client_error_groups.sample_stack END`,
          [fingerprint, report.platform, report.appVersion, report.context, report.message, report.stack, now, MAX_CLIENT_ERROR_GROUPS],
        );
        if (inserted.rowCount === 0) return false;
      }
      await client.query(
        `INSERT INTO client_error_daily (fingerprint, day, reports, fatal) VALUES ($1, $2, 1, $3)
         ON CONFLICT (fingerprint, day) DO UPDATE
           SET reports = client_error_daily.reports + 1, fatal = client_error_daily.fatal + EXCLUDED.fatal`,
        [fingerprint, epochDay(now), report.fatal ? 1 : 0],
      );
      return true;
    });
  }

  /** Reports in the last `days` days (today included), most frequent first. */
  async summary(days: number, now = Date.now()): Promise<ClientErrorSummary> {
    await ensureMigrated();
    const pool = getPool();
    const firstDay = epochDay(now) - days + 1;
    const [{ rows: groupRows }, { rows: platformRows }, { rows: countRows }] = await Promise.all([
      pool.query<GroupRow>(
        `SELECT g.fingerprint, g.platform, g.app_version, g.context, g.message, g.sample_stack, g.first_seen, g.last_seen,
                SUM(d.reports) AS reports, SUM(d.fatal) AS fatal
           FROM client_error_daily d JOIN client_error_groups g USING (fingerprint)
          WHERE d.day >= $1
          GROUP BY g.fingerprint
          ORDER BY SUM(d.reports) DESC, g.last_seen DESC
          LIMIT $2`,
        [firstDay, TOP_GROUPS],
      ),
      pool.query<{ platform: ClientErrorPlatform; reports: string; fatal: string }>(
        `SELECT g.platform, SUM(d.reports) AS reports, SUM(d.fatal) AS fatal
           FROM client_error_daily d JOIN client_error_groups g USING (fingerprint)
          WHERE d.day >= $1
          GROUP BY g.platform`,
        [firstDay],
      ),
      pool.query<{ n: string }>('SELECT count(*) AS n FROM client_error_groups'),
    ]);
    const byPlatform = { ios: { reports: 0, fatal: 0 }, android: { reports: 0, fatal: 0 }, web: { reports: 0, fatal: 0 } };
    for (const row of platformRows) byPlatform[row.platform] = { reports: Number(row.reports), fatal: Number(row.fatal) };
    const totals = Object.values(byPlatform).reduce((sum, p) => ({ reports: sum.reports + p.reports, fatal: sum.fatal + p.fatal }), { reports: 0, fatal: 0 });
    return {
      days,
      totals: { ...totals, byPlatform },
      groups: groupRows.map((row) => ({
        fingerprint: row.fingerprint,
        platform: row.platform,
        appVersion: row.app_version,
        context: row.context,
        message: row.message,
        sampleStack: row.sample_stack,
        reports: Number(row.reports),
        fatal: Number(row.fatal),
        firstSeen: Number(row.first_seen),
        lastSeen: Number(row.last_seen),
      })),
      groupsFull: Number(countRows[0]?.n ?? 0) >= MAX_CLIENT_ERROR_GROUPS,
    };
  }
}

export const clientErrorStore = new ClientErrorStore();

export function parseClientErrorWindow(value: string | null): number | null {
  if (value === null) return 7;
  const days = Number(value);
  return (CLIENT_ERROR_WINDOWS as readonly number[]).includes(days) ? days : null;
}
