import type { Pool } from 'pg';
import type { FinanceSource } from './storeFinanceParser.ts';
import { readFinanceDaily, storeSettlementTotal } from './storeFinanceStore.ts';

type SetupState = 'off' | 'invalid' | 'configured';
type Setup = { apple: { state: SetupState }; google: { state: SetupState } };
const appleSources: FinanceSource[] = ['apple-sales', 'apple-subscriptions', 'apple-financial'];
const googleSources: FinanceSource[] = ['google-estimated', 'google-earnings'];
const interval = 86_400_000;
type Receipt = { source: FinanceSource; report_period: string; report_date: string | null; success_at: string };

export async function storeFinanceSummary(pool: Pick<Pool, 'query'>, setup: Setup, days: 7 | 30, now = Date.now()) {
  const sources = [
    ...(setup.apple.state === 'configured' ? appleSources : []),
    ...(setup.google.state === 'configured' ? googleSources : []),
  ];
  const first = new Date(now - (days - 1) * interval).toISOString().slice(0, 10);
  const last = new Date(now).toISOString().slice(0, 10);
  const [receipts, ledger] = sources.length === 0 ? [[], []] as const : await Promise.all([
    pool.query<Receipt>(
      `SELECT DISTINCT ON (source) source, report_period, report_date, success_at
         FROM (
           SELECT split_part(job, ':', 2) AS source, split_part(job, ':', 3) AS report_period,
                  last_counts->>'latestRowDate' AS report_date, last_success_at::text AS success_at
             FROM retention_sweep_status
            WHERE job LIKE 'store-finance:%' AND last_success_at IS NOT NULL
              AND split_part(job, ':', 2) = ANY($1::text[])
         ) receipts ORDER BY source, report_period DESC`, [sources]).then(r => r.rows),
    readFinanceDaily(pool, first, last),
  ]);
  const settle = (store: 'apple' | 'google', source: 'apple-financial' | 'google-earnings') => {
    const allowed = store === 'apple' ? appleSources : googleSources;
    const storeReceipts = receipts.filter(row => allowed.includes(row.source));
    const daily = setup[store].state === 'configured' ? ledger.filter(row => allowed.includes(row.source)) : [];
    const matched = storeReceipts.find(row => row.source === source);
    return {
      status: setup[store].state !== 'configured' ? 'not-connected' : storeReceipts.length ? 'connected' : 'awaiting-reports',
      connected: setup[store].state === 'configured' && storeReceipts.length > 0,
      latestReportDate: matched?.report_date ?? null,
      latestSettlementPeriod: matched?.report_period ?? null,
      latestSuccessfulImportAt: matched ? Number(matched.success_at) : null,
      providerAdjustmentsReconciled: store === 'google' ? false : null,
      totals: storeSettlementTotal(daily, source),
      daily: daily.filter(row => row.source === source),
    };
  };
  return { first, last, apple: settle('apple', 'apple-financial'), google: settle('google', 'google-earnings') };
}
