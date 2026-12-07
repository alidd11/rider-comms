import test from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { readStoreFinanceConfig } from '../src/storeFinanceConfig.ts';
import { createStoreFinanceImport, storeFinancePeriods } from '../src/storeFinanceImport.ts';

test('disabled stores schedule no report downloads or database work', () => {
  const setup = readStoreFinanceConfig({});
  assert.equal(createStoreFinanceImport(setup, {} as Pool, {
    request: async () => assert.fail('unexpected network'),
    repeatedFailure: () => assert.fail('unexpected alert'),
  }), null);
  assert.deepEqual(storeFinancePeriods(Date.UTC(2026, 11, 1), false, false), []);
});

test('schedules separate daily dates, Apple fiscal labels, and Google calendar files across the year boundary', () => {
  const jobs = storeFinancePeriods(Date.UTC(2027, 0, 2), true, true);
  assert.deepEqual(jobs.filter(x => x.source === 'apple-financial').map(x => x.period), ['2027-03', '2027-02']);
  assert.deepEqual(jobs.filter(x => x.source === 'google-earnings').map(x => x.period), ['2026-12', '2026-11']);
  assert.deepEqual(jobs.filter(x => x.source === 'apple-sales').map(x => x.period), ['2026-12-31', '2026-12-30', '2026-12-29']);
  assert(jobs.some(x => x.source === 'google-estimated' && x.period === '2027-01'));
});
