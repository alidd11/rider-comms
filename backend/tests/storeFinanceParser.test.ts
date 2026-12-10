import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFinanceRows } from '../src/storeFinanceParser.ts';

const opts = { day: '2026-12-05', appleAppId: '1234', appleSku: 'ride_app', googlePackage: 'com.example.ride' };
const report = (header: string, rows: string[], sep = '\t') =>
  [header, ...rows].map(row => row.split('|').join(sep)).join('\r\n');
const salesHeader = 'Apple Identifier|Parent Identifier|SKU|Units|Developer Proceeds|Customer Price|Customer Currency|Currency of Proceeds|Country Code|Begin Date|End Date|CMB';

test('Apple sales keeps partial refunds, app isolation, and integer arithmetic', () => {
  const input = report(salesHeader, [
    '3456|ride_app|plan|3|2.55|3.99|GBP|GBP|GB|12/05/2026|12/05/2026|',
    '3456|ride_app|plan|-1|2.55|-3.99|GBP|GBP|GB|12/05/2026|12/05/2026|',
    '3456|ride_app|plan|0|1.25|-.50|GBP|GBP|GB|12/05/2026|12/05/2026|',
    '3456|another_app|plan|9|7.5|9|GBP|GBP|GB|12/05/2026|12/05/2026|',
    '3456|ride_app|plan|-1|2.55|-3.99|GBP|GBP|GB|12/05/2026|12/05/2026|CMB-C',
  ]);
  const rows = [...parseFinanceRows('apple-sales', input, opts)];
  assert.equal(rows.length, 4);
  assert.equal(rows[0].proceedsMinor, 765n);
  assert.equal(rows[0].buyerGrossMinor, 1197n);
  assert.equal(rows[1].refundMinor, 255n);
  assert.equal(rows[2].refundMinor, 125n);
  assert.equal(rows[3].adjustmentMinor, -255n);
  assert.throws(() => [...parseFinanceRows('apple-sales', input, { ...opts, day: '2026-12-06' })], /Malformed/);
});

test('Apple monthly extended proceeds are not multiplied; subscription snapshots are not sales', () => {
  const financial = report('Apple Identifier|SKU|Country of Sale|Quantity|Extended Partner Share|Partner Share Currency|Customer Price|Customer Currency|Sale or Return|Settlement Date', [
    '1234|plan|GB|3|7.65|GBP|3.99|GBP|S|12/05/2026',
    '1234|plan|GB|-1|-2.55|GBP|3.99|GBP|R|12/05/2026',
    '1235|plan|GB|3|7.65|GBP|3.99|GBP|S|12/05/2026',
  ]);
  const rows = [...parseFinanceRows('apple-financial', financial, opts)];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].proceedsMinor, 765n);
  assert.equal(rows[1].refundMinor, 255n);
  assert.equal(rows[1].buyerRefundMinor, 399n);
  const subs = report('App Apple ID|Subscription Apple ID|Country|Proceeds Currency|Active Standard Price Subscriptions', ['1234|9123|JP|JPY|3']);
  const [row] = [...parseFinanceRows('apple-subscriptions', subs, opts)];
  assert.equal(row.activePaid, 3n);
  assert.equal(row.proceedsMinor, undefined);
});

test('Google estimated reports retain gross buyer amounts but do not carry raw identifiers or proceeds', () => {
  const estimated = report('Package ID|SKU ID|Order Charged Date|Country of Buyer|Currency of Sale|Financial Status|Charged Amount|Taxes Collected|Order number', [
    'com.example.ride|plan|2026-12-05|US|USD|charged|"1,234.56"|3.24|"private, ""quoted""\norder"',
    'com.example.ride|plan|2026-12-05|US|USD|partial refund|19.99||private',
    'com.other.app|plan|2026-12-05|US|USD|charged|19.99||private',
  ], ',');
  const rows = [...parseFinanceRows('google-estimated', estimated, opts)];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].buyerGrossMinor, 123456n);
  assert.equal(rows[0].taxMinor, 324n);
  assert.equal(rows[1].buyerRefundMinor, 1999n);
  assert.equal(rows[0].proceedsMinor, undefined);
  assert.ok(!Object.values(rows[0]).some(v => String(v).includes('private')));
});

test('Google earnings preserve store-converted merchant currency, separate refunds and fees', () => {
  const data = report('Package ID|SKU ID|Transaction Date|Buyer Country|Buyer Currency|Amount (Buyer Currency)|Merchant Currency|Amount (Merchant Currency)|Transaction Type', [
    'com.example.ride|plan|"Dec 5, 2026"|JP|JPY|400|GBP|2.03|Charge',
    'com.example.ride|plan|5 Dec 2026|JP|JPY|-100|GBP|-.51|Charge refund',
    'com.example.ride|plan|2026-12-05|JP|JPY|-50|GBP|-.25|Google fee',
  ], ',');
  const rows = [...parseFinanceRows('google-earnings', data, opts)];
  assert.equal(rows[0].proceedsMinor, 203n);
  assert.equal(rows[0].buyerGrossMinor, 400n);
  assert.equal(rows[1].refundMinor, 51n);
  assert.equal(rows[2].feeMinor, -25n);
  assert.throws(() => [...parseFinanceRows('google-earnings', data.replace('Google fee', 'unknown sensitive status'), opts)],
    { message: 'Malformed or unsupported store finance report' });
});

test('missing or malformed reports fail closed and header-only reports yield no rows', () => {
  assert.deepEqual([...parseFinanceRows('apple-sales', report(salesHeader, []), opts)], []);
  assert.throws(() => [...parseFinanceRows('apple-sales', '', opts)], /Malformed/);
  assert.throws(() => [...parseFinanceRows('apple-sales', report(salesHeader, []), {})], /Malformed/);
  assert.throws(() => [...parseFinanceRows('apple-sales', report(salesHeader + '|CMB', []), opts)], /Malformed/);
  assert.throws(() => [...parseFinanceRows('apple-sales', report(salesHeader, ['short']), opts)], /Malformed/);
  for (const row of [
    '3456|ride_app|plan|1|2.551|3.99|GBP|GBP|GB|12/05/2026|12/05/2026|',
    '3456|ride_app|plan|1|NaN|3.99|GBP|GBP|GB|12/05/2026|12/05/2026|',
    '3456|ride_app|plan|1|2.55|3.99|GBP|GBP|GB|02/30/2026|02/30/2026|',
  ]) assert.throws(() => [...parseFinanceRows('apple-sales', report(salesHeader, [row]), opts)], /Malformed/);
});
