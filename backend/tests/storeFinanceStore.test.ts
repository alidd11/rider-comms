import test from 'node:test';
import assert from 'node:assert/strict';
import { storeSettlementTotal, type FinanceDaily } from '../src/storeFinanceStore.ts';

const base: FinanceDaily = {
  source: 'apple-financial', day: '2026-12-05', currency: 'GBP', buyer_currency: 'GBP',
  buyer_gross_minor: null, buyer_refund_minor: null, proceeds_minor: null,
  refund_minor: null, fee_minor: null, tax_minor: null, adjustment_minor: null,
};
test('settlement stays separate from daily estimates, reports missing currencies honestly, keeps exact pennies', () => {
  const rows: FinanceDaily[] = [
    { ...base, source: 'apple-sales', proceeds_minor: '123456' },
    { ...base, source: 'apple-subscriptions' },
    { ...base, source: 'google-estimated', buyer_gross_minor: '5555' },
    { ...base, proceeds_minor: '9007199254740993001', refund_minor: '499' },
    { ...base, currency: 'EUR', proceeds_minor: '500' },
    { ...base, source: 'google-earnings', buyer_currency: 'JPY', proceeds_minor: '400', refund_minor: '111', fee_minor: '-32', tax_minor: '-11', adjustment_minor: '1' },
  ];
  const apple = storeSettlementTotal(rows, 'apple-financial');
  assert.equal(apple.exactGbp, null);
  assert.equal(apple.byCurrency.length, 2);
  assert.equal(apple.byCurrency.find(row => row.currency === 'GBP')?.reportedNetMinor, '9007199254740992502');
  const google = storeSettlementTotal(rows, 'google-earnings');
  assert.equal(google.exactGbp?.reportedNetMinor, '247');
  assert.equal(google.exactGbp?.refund_minor, '111');
  assert.deepEqual(storeSettlementTotal([], 'apple-financial'), { byCurrency: [], exactGbp: null });
});
