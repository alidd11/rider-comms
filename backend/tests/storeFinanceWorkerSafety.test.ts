import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Pool } from 'pg';
import type { FinanceDaily } from '../src/storeFinanceStore.ts';
import { createStoreFinanceImport } from '../src/storeFinanceImport.ts';
import { readStoreFinanceConfig } from '../src/storeFinanceConfig.ts';
import { storeFinanceSummary } from '../src/storeFinanceSummary.ts';

const testTime = Date.UTC(2027, 0, 2);
function fixtureSetup() {
  const apple = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  return readStoreFinanceConfig({
    ASC_FINANCE_ISSUER_ID: '006cb859-62ba-4d8a-a7d6-c59b176c89a0',
    ASC_FINANCE_KEY_ID: 'TESTKEY001', ASC_FINANCE_PRIVATE_KEY: apple,
    ASC_VENDOR_NUMBER: '12345', ASC_FINANCE_APP_ID: '123', ASC_FINANCE_APP_SKU: 'fixture',
  });
}

test('missing reports never start a database write or send an error alert', async () => {
  const importPass = createStoreFinanceImport(fixtureSetup(), {} as Pool, {
    now: () => testTime, request: async () => new Response(null, { status: 404 }),
    repeatedFailure: () => assert.fail('unexpected alert'),
  });
  assert(importPass);
  assert.deepEqual(await importPass(), { imported: 0, missing: 8, failed: 0 });
});

test('alert only on the second failure per report; never include provider details', async () => {
  const saved = new Map<string, number>();
  const alerts: unknown[] = [];
  const pool = { async query(sql: string, [key, _at, code]: [string, number, string]) {
    assert.match(sql,/INSERT INTO retention_sweep_status/);
    assert.equal(code, 'http');
    const failures = (saved.get(key) ?? 0) + 1;
    saved.set(key, failures);
    return { rows: [{ failures: String(failures) }] };
  } } as unknown as Pool;
  const run = createStoreFinanceImport(fixtureSetup(), pool, {
    now: () => testTime, request: async () => new Response('private provider content', { status: 500 }),
    repeatedFailure: (job, code) => alerts.push({ job, code }),
  });
  assert(run);
  assert.deepEqual(await run(), { imported: 0, missing: 0, failed: 8 });
  assert.equal(alerts.length, 0);
  await run();
  assert.equal(alerts.length, 8);
  assert.ok(!JSON.stringify(alerts).includes('private'));
  await run();
  assert.equal(alerts.length, 8);
});

test('a successful validated snapshot clears its failure status', async () => {
  const events: string[] = [];
  const header = 'Apple Identifier\tParent Identifier\tSKU\tUnits\tDeveloper Proceeds\tCustomer Price\tCustomer Currency\tCurrency of Proceeds\tCountry Code\tBegin Date\tEnd Date\tCMB';
  const pool = {
    async query(sql: string) { events.push(sql); return { rows: [] }; },
    async connect() { return { query: this.query, release: () => events.push('release') }; },
  } as unknown as Pool;
  const run = createStoreFinanceImport(fixtureSetup(), pool, {
    now: () => testTime,
    request: async (input) => new URL(String(input)).searchParams.get('filter[reportType]') === 'SALES'
      ? new Response(Uint8Array.from(gzipSync(header))) : new Response(null, { status: 404 }),
    repeatedFailure: () => assert.fail('unexpected alert'),
  });
  assert(run);
  assert.deepEqual(await run(), { imported: 3, missing: 5, failed: 0 });
  assert.equal(events.filter(x => x === 'COMMIT').length, 3);
  assert.equal(events.filter(x => x === 'DELETE FROM retention_sweep_status WHERE job = $1').length, 3);
});

test('finance status verifies receipts and disabled stores do not query persisted figures', async () => {
  const notConnected = await storeFinanceSummary({} as Pool, readStoreFinanceConfig({}), 7, testTime);
  assert.equal(notConnected.apple.status, 'not-connected');
  const row: FinanceDaily = { source: 'apple-financial', day: '2027-01-01', currency: 'GBP', buyer_currency: 'GBP',
    buyer_gross_minor: null, buyer_refund_minor: null, proceeds_minor: '360', refund_minor: '30', fee_minor: null, tax_minor: null, adjustment_minor: null };
  const pool = { async query(sql: string) {
    return sql.includes('retention_sweep_status') ? { rows: [{ source: row.source, report_period: '2027-04',
      report_date: row.day, success_at: String(testTime) }] } : { rows: [row, { ...row, source: 'google-earnings' }] };
  } } as unknown as Pool;
  const view = await storeFinanceSummary(pool, fixtureSetup(), 7, testTime);
  assert.equal(view.apple.status, 'connected');
  assert.equal(view.apple.latestReportDate, row.day);
  assert.equal(view.apple.totals.exactGbp?.reportedNetMinor, '330');
  assert.equal(view.google.status, 'not-connected');
  assert.equal(view.google.daily.length, 0);
});
