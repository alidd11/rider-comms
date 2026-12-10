import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { readFinanceDaily, replaceFinanceSnapshot, storeSettlementTotal } from '../src/storeFinanceStore.ts';
import type { FinanceRow } from '../src/storeFinanceParser.ts';

const date = '2099-09-17';
const period = '2099-09';
const source = 'apple-financial';
const key = `store-finance:${source}:${period}`;
const row: FinanceRow = { source, date, product: 'fixture', country: 'GB', currency: 'GBP', proceedsMinor: 500n };
async function cleanup() {
  const db = getPool();
  await db.query('DELETE FROM store_finance_rows WHERE report_date = $1::date AND product = $2', [date, row.product]);
  await db.query('DELETE FROM retention_sweep_status WHERE job = ANY($1::text[])', [[key, 'store-finance:apple-sales:' + date]]);
}
describe('store report snapshot transaction', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  before(async () => { await ensureMigrated(); await cleanup(); });
  after(async () => { try { await cleanup(); } finally { await resetDbForTests(); } });
  it('aggregates, replaces the exact file, rejects stale work, and rolls back on invalid data', async () => {
    const pool = getPool();
    await replaceFinanceSnapshot(pool, { source: 'apple-sales', period: date, fetchedAt: 1, rows: [{ ...row, source: 'apple-sales', proceedsMinor: 888n }] }, 10);
    assert.equal(await replaceFinanceSnapshot(pool, { source, period, fetchedAt: 2, rows: [row, row] }, 10), true);
    assert.equal(storeSettlementTotal(await readFinanceDaily(pool, date, date), source).exactGbp?.proceeds_minor, '1000');
    const large = 9007199254740993n;
    assert.equal(await replaceFinanceSnapshot(pool, { source, period, fetchedAt: 3, rows: [{ ...row, proceedsMinor: large, refundMinor: 101n }] }, 10), true);
    assert.equal(await replaceFinanceSnapshot(pool, { source, period, fetchedAt: 2, rows: [row] }, 10), false);
    await assert.rejects(replaceFinanceSnapshot(pool, { source, period, fetchedAt: 4, rows: [{ ...row, country: 'invalid' }] }, 10), /Could not replace store finance snapshot/);
    const result = await readFinanceDaily(pool, date, date);
    assert.equal(result.length, 2);
    assert.equal(storeSettlementTotal(result, source).exactGbp?.reportedNetMinor, (large - 101n).toString());
    assert.equal(await replaceFinanceSnapshot(pool, { source, period, fetchedAt: 5, rows: [] }, 10), true);
    assert.equal((await readFinanceDaily(pool, date, date)).length, 1);
    assert.equal((await pool.query('SELECT last_counts FROM retention_sweep_status WHERE job = $1', [key])).rows[0].last_counts.inputRows, 0);
  });
  it('rejects invalid report and query periods', async () => {
    const pool = getPool();
    await assert.rejects(replaceFinanceSnapshot(pool, { source, period: '2099-99', fetchedAt: 1, rows: [] }, 10), /Invalid store report period/);
    await assert.rejects(replaceFinanceSnapshot(pool, { source, period, fetchedAt: 1, rows: [{ ...row, source: 'apple-sales' }] }, 10), /does not match/);
    await assert.rejects(readFinanceDaily(pool, '2099-02-30', date), /Invalid store finance date range/);
    assert.deepEqual(await readFinanceDaily(pool, '2099-01-01', '2099-01-01'), []);
  });
});
