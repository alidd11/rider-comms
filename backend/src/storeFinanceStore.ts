import type { Pool } from 'pg';
import type { FinanceRow, FinanceSource } from './storeFinanceParser.ts';

const fields = [
  ['units', 'units'], ['active_paid', 'activePaid'], ['buyer_gross_minor', 'buyerGrossMinor'],
  ['buyer_refund_minor', 'buyerRefundMinor'], ['proceeds_minor', 'proceedsMinor'],
  ['refund_minor', 'refundMinor'], ['fee_minor', 'feeMinor'], ['tax_minor', 'taxMinor'],
  ['adjustment_minor', 'adjustmentMinor'],
] as const;
const isDaySource = (source: FinanceSource) => source === 'apple-sales' || source === 'apple-subscriptions';
function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export type FinanceSnapshot = {
  source: FinanceSource;
  period: string; // Provider file identity, not the date of any individual sale.
  fetchedAt: number; // Start time; prevents an older download overwriting a newer one.
  rows: Iterable<FinanceRow>;
};

export async function replaceFinanceSnapshot(pool: Pick<Pool, 'connect'>, snapshot: FinanceSnapshot, now = Date.now()): Promise<boolean> {
  const { source, period, fetchedAt } = snapshot;
  if (!Number.isSafeInteger(fetchedAt) || fetchedAt < 0 || fetchedAt > now ||
    (isDaySource(source) ? !validDate(period) : !/^\d{4}-(0[1-9]|1[0-2])$/.test(period))) {
    throw new Error('Invalid store report period');
  }

  const rows: unknown[] = [];
  let latestRowDate: string | null = null;
  for (const row of snapshot.rows) {
    if (row.source !== source || !validDate(row.date) || (isDaySource(source) && row.date !== period)) {
      throw new Error('Store report does not match import partition');
    }
    if (rows.length === 250_000) throw new Error('Store report exceeds row limit');
    if (latestRowDate === null || row.date > latestRowDate) latestRowDate = row.date;
    rows.push({
      report_date: row.date, product: row.product, country: row.country, currency: row.currency,
      buyer_currency: row.buyerCurrency ?? '',
      ...Object.fromEntries(fields.map(([db, key]) => [db, row[key]?.toString() ?? null])),
    });
  }

  const job = `store-finance:${source}:${period}`;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [source, period]);
    const receipt = await client.query<{ fetched_at: string | null }>(
      "SELECT last_counts->>'fetchedAt' AS fetched_at FROM retention_sweep_status WHERE job = $1", [job]);
    const prior = receipt.rows[0]?.fetched_at;
    if (prior != null && BigInt(prior) >= BigInt(fetchedAt)) {
      await client.query('COMMIT');
      return false;
    }
    await client.query('DELETE FROM store_finance_rows WHERE source = $1 AND report_period = $2', [source, period]);
    const dimensions = 'report_date, product, country, currency, buyer_currency';
    await client.query(
      `INSERT INTO store_finance_rows(source, report_period, ${dimensions}, ${fields.map(([db]) => db).join(', ')}, imported_at)
       SELECT $1, $2, ${dimensions}, ${fields.map(([db]) => `SUM(${db})::bigint`).join(', ')}, $4
         FROM jsonb_to_recordset($3::jsonb) AS x(report_date DATE, product TEXT, country TEXT, currency TEXT,
                buyer_currency TEXT, ${fields.map(([db]) => `${db} BIGINT`).join(', ')})
        GROUP BY ${dimensions}`,
      [source, period, JSON.stringify(rows), now]);
    await client.query(
      `INSERT INTO retention_sweep_status(job,last_success_at,last_counts) VALUES ($1,$2,$3::jsonb)
       ON CONFLICT(job) DO UPDATE SET last_success_at=EXCLUDED.last_success_at,last_counts=EXCLUDED.last_counts`,
      [job, now, JSON.stringify({ fetchedAt, latestRowDate, inputRows: rows.length })]);
    await client.query('COMMIT');
    return true;
  } catch {
    await client.query('ROLLBACK').catch(() => undefined);
    // PostgreSQL can include input values in a constraint or conversion error.
    throw new Error('Could not replace store finance snapshot');
  } finally {
    client.release();
  }
}

const reportMoney = ['buyer_gross_minor','buyer_refund_minor','proceeds_minor','refund_minor','fee_minor','tax_minor','adjustment_minor'] as const;
const merchantMoney = ['proceeds_minor','refund_minor','fee_minor','tax_minor','adjustment_minor'] as const;
type MoneyField = typeof reportMoney[number];
type MerchantField = typeof merchantMoney[number];
export type FinanceDaily = { source: FinanceSource; day: string; currency: string; buyer_currency: string } & Record<MoneyField, string | null>;
export async function readFinanceDaily(pool: Pick<Pool, 'query'>, first: string, last: string): Promise<FinanceDaily[]> {
  if (!validDate(first) || !validDate(last) || first > last) throw new Error('Invalid store finance date range');
  const { rows } = await pool.query<FinanceDaily>(
    `SELECT source, to_char(report_date,'YYYY-MM-DD') AS day, currency, buyer_currency,
            ${reportMoney.map(col => `SUM(${col})::text AS ${col}`).join(', ')}
       FROM store_finance_rows WHERE report_date BETWEEN $1::date AND $2::date
      GROUP BY source, report_date, currency, buyer_currency
      ORDER BY report_date, source, currency, buyer_currency`, [first, last]);
  return rows;
}

type Totals = Record<MerchantField, string | null> & { reportedNetMinor: string };
// The sum of the settlement report ledger, not the amount in the bank.
export function storeSettlementTotal(ledger: readonly FinanceDaily[], source: 'apple-financial' | 'google-earnings') {
  const currencies = new Map<string, Record<MerchantField, bigint | null>>();
  for (const row of ledger) {
    if (row.source !== source || !merchantMoney.some(col => row[col] !== null)) continue;
    let amount = currencies.get(row.currency);
    if (!amount) {
      amount = { proceeds_minor: null, refund_minor: null, fee_minor: null, tax_minor: null, adjustment_minor: null };
      currencies.set(row.currency, amount);
    }
    for (const col of merchantMoney) {
      const value = row[col];
      if (value !== null) amount[col] = (amount[col] ?? 0n) + BigInt(value);
    }
  }
  const byCurrency = [...currencies].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => {
    const net = (amount.proceeds_minor ?? 0n) - (amount.refund_minor ?? 0n)
      + (amount.fee_minor ?? 0n) + (amount.tax_minor ?? 0n) + (amount.adjustment_minor ?? 0n);
    const total: Totals = {
      proceeds_minor: amount.proceeds_minor?.toString() ?? null,
      refund_minor: amount.refund_minor?.toString() ?? null,
      fee_minor: amount.fee_minor?.toString() ?? null,
      tax_minor: amount.tax_minor?.toString() ?? null,
      adjustment_minor: amount.adjustment_minor?.toString() ?? null,
      reportedNetMinor: net.toString(),
    };
    return { currency, ...total };
  });
  return { byCurrency, exactGbp: byCurrency.length === 1 && byCurrency[0].currency === 'GBP' ? byCurrency[0] : null };
}
