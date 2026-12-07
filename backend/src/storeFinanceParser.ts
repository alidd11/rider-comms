export type FinanceSource = 'apple-sales' | 'apple-subscriptions' | 'apple-financial' | 'google-estimated' | 'google-earnings';
export type FinanceRow = {
  source: FinanceSource; date: string; product: string; country: string; currency: string;
  buyerCurrency?: string; units?: bigint; activePaid?: bigint; buyerGrossMinor?: bigint;
  buyerRefundMinor?: bigint; proceedsMinor?: bigint; refundMinor?: bigint;
  feeMinor?: bigint; taxMinor?: bigint; adjustmentMinor?: bigint;
};
type Options = { day?: string; appleAppId?: string; appleSku?: string; googlePackage?: string };
type Cells = (header: string) => string;
const bad = (): never => { throw new Error('Malformed or unsupported store finance report'); };
const abs = (n: bigint) => n < 0n ? -n : n;
const isoDate = (s: string): string => {
  if (!/^\d{4}-\d\d-\d\d$/.test(s)) return bad();
  const d = new Date(s);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : bad();
};
function appleDate(s: string): string {
  const [month, day, year, extra] = s.split('/');
  if (!month || !day || !year || extra !== undefined) return bad();
  return isoDate(year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0'));
}
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function googleDate(s: string): string {
  const m = /^(?:(\d{1,2}) ([A-Za-z]{3})|([A-Za-z]{3}) (\d{1,2}),) (\d{4})$/.exec(s);
  if (!m) return isoDate(s);
  return isoDate(m[5] + '-' + String(months.indexOf((m[2] || m[3]).toLowerCase()) + 1).padStart(2, '0') + '-' + (m[1] || m[4]).padStart(2, '0'));
}
function decimal(s: string, places: number, multiplier = 1n): bigint {
  if (s.length > 48 || !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{0})(?:\.\d+)?$/.test(s) || !/\d/.test(s)) return bad();
  const [whole, fraction = ''] = s.replace(/[,+-]/g, '').split('.');
  const divisor = 10n ** BigInt(fraction.length);
  const scaled = BigInt(whole + fraction) * multiplier * 10n ** BigInt(places);
  if (scaled % divisor !== 0n) return bad();
  return (s.startsWith('-') ? -scaled : scaled) / divisor;
}
const currencies = new Set(Intl.supportedValuesOf('currency'));
const scales = new Map<string, number>();
const currency = (s: string): string => currencies.has(s) ? s : bad();
function minor(s: string, code: string, multiplier = 1n): bigint {
  let scale = scales.get(code);
  if (scale === undefined) {
    scale = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    scales.set(code, scale);
  }
  return decimal(s, scale, multiplier);
}
const product = (s: string): string => /^[A-Za-z0-9_.-]{1,100}$/.test(s) ? s : bad();
const country = (s: string): string => /^[A-Z]{2}$/.test(s) ? s : bad();

function* records(input: string, separator: string): Generator<string[]> {
  const body = input.replace(/^\uFEFF/, '');
  let line: string[] = [];
  let field = '', quoted = false, closed = false;
  for (let i = 0; i <= body.length; i++) {
    const char = body[i];
    if (quoted) {
      if (char === undefined) return bad();
      if (char === '"' && body[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === separator || char === '\n' || char === '\r' || char === undefined) {
      line.push(field.trim()); field = ''; closed = false;
      if (char === separator) continue;
      if (char === '\r' && body[i + 1] === '\n') i++;
      if (line.some(Boolean)) yield line;
      line = [];
    } else if (closed) return bad();
    else if (separator === ',' && char === '"' && !field) quoted = true;
    else field += char;
  }
}
const headers: Record<FinanceSource, string[]> = {
  'apple-sales': ['Apple Identifier','Parent Identifier','SKU','Units','Developer Proceeds','Customer Price','Customer Currency','Currency of Proceeds','Country Code','Begin Date','End Date','CMB'],
  'apple-subscriptions': ['App Apple ID','Subscription Apple ID','Country','Proceeds Currency','Active Standard Price Subscriptions'],
  'apple-financial': ['Apple Identifier','SKU','Country of Sale','Quantity','Extended Partner Share','Partner Share Currency','Customer Price','Customer Currency','Sale or Return','Settlement Date'],
  'google-estimated': ['Package ID','SKU ID','Order Charged Date','Country of Buyer','Currency of Sale','Financial Status','Charged Amount','Taxes Collected'],
  'google-earnings': ['Package ID','SKU ID','Transaction Date','Buyer Country','Buyer Currency','Amount (Buyer Currency)','Merchant Currency','Amount (Merchant Currency)','Transaction Type'],
};

// No raw columns or provider-provided values are included in errors.
export function* parseFinanceRows(source: FinanceSource, data: string, opts: Options): Generator<FinanceRow> {
  const apple = source.startsWith('apple');
  if ((apple ? !opts.appleAppId : !opts.googlePackage) || (source === 'apple-sales' && !opts.appleSku)) return bad();
  const rows = records(data, apple ? '\t' : ',');
  const first = rows.next();
  if (first.done) return bad();
  const header = first.value.map(h => h.toLowerCase());
  const cols = new Map(header.map((h, i) => [h, i]));
  if (cols.size !== header.length || !headers[source].every(h => cols.has(h.toLowerCase()))) return bad();
  for (const row of rows) {
    if (row.length !== header.length) return bad();
    const get: Cells = (h) => row[cols.get(h.toLowerCase()) ?? bad()];
    if (source === 'apple-sales') {
      const parent = get('Parent Identifier');
      if (parent ? parent !== opts.appleSku : get('Apple Identifier') !== opts.appleAppId) continue;
      const date = appleDate(get('End Date'));
      if (date !== opts.day || appleDate(get('Begin Date')) !== date) return bad();
      const units = decimal(get('Units'), 0), count = abs(units) || 1n;
      const buyerCurrency = currency(get('Customer Currency')), code = currency(get('Currency of Proceeds'));
      const price = minor(get('Customer Price'), buyerCurrency, count);
      const share = minor(get('Developer Proceeds'), code, count);
      const dims = { source, date, product: product(get('SKU')), country: country(get('Country Code')), currency: code, buyerCurrency, units };
      if (get('CMB') === 'CMB-C') yield { ...dims, adjustmentMinor: -abs(share) };
      else if (units < 0n || share < 0n || price < 0n) yield { ...dims, refundMinor: abs(share), buyerRefundMinor: abs(price) };
      else yield { ...dims, proceedsMinor: share, buyerGrossMinor: price };
    } else if (source === 'apple-subscriptions') {
      if (get('App Apple ID') !== opts.appleAppId) continue;
      const activePaid = decimal(get('Active Standard Price Subscriptions'), 0);
      if (activePaid < 0n) return bad();
      yield { source, date: isoDate(opts.day ?? ''), product: product(get('Subscription Apple ID')), country: country(get('Country')), currency: currency(get('Proceeds Currency')), activePaid };
    } else if (source === 'apple-financial') {
      if (get('Apple Identifier') !== opts.appleAppId) continue;
      const date = appleDate(get('Settlement Date')), units = decimal(get('Quantity'), 0), status = get('Sale or Return');
      const code = currency(get('Partner Share Currency')), buyerCurrency = currency(get('Customer Currency'));
      const share = minor(get('Extended Partner Share'), code);
      const paid = minor(get('Customer Price'), buyerCurrency, abs(units) || 1n);
      if ((status !== 'S' && status !== 'R') || (status === 'S' && (units < 0n || share < 0n)) || (status === 'R' && (units > 0n || share > 0n))) return bad();
      const dims = { source, date, product: product(get('SKU')), country: country(get('Country of Sale')), currency: code, buyerCurrency, units };
      if (status === 'R') yield { ...dims, refundMinor: -share, buyerRefundMinor: abs(paid) };
      else yield { ...dims, proceedsMinor: share, buyerGrossMinor: paid };
    } else {
      if (get('Package ID') !== opts.googlePackage) continue;
      const id = product(get('SKU ID') || String(opts.googlePackage));
      if (source === 'google-estimated') {
        const date = isoDate(get('Order Charged Date')), code = currency(get('Currency of Sale'));
        const status = get('Financial Status').toLowerCase(), amount = minor(get('Charged Amount'), code);
        const rawTax = get('Taxes Collected'), tax = rawTax ? minor(rawTax, code) : undefined;
        const dims = { source, date, product: id, country: country(get('Country of Buyer')), currency: code, buyerCurrency: code };
        if (status === 'charged') yield { ...dims, units: 1n, buyerGrossMinor: amount, taxMinor: tax };
        else if (status === 'refund' || status === 'partial refund') yield { ...dims, units: status === 'refund' ? -1n : 0n, buyerRefundMinor: abs(amount), taxMinor: tax === undefined ? undefined : -abs(tax) };
        else return bad();
      } else {
        const date = googleDate(get('Transaction Date')), code = currency(get('Merchant Currency')), buyerCurrency = currency(get('Buyer Currency'));
        const amount = minor(get('Amount (Merchant Currency)'), code), buyer = minor(get('Amount (Buyer Currency)'), buyerCurrency);
        const dims = { source, date, product: id, country: country(get('Buyer Country')), currency: code, buyerCurrency };
        switch (get('Transaction Type').toLowerCase()) {
          case 'charge': case 'charge rebill':
            if (amount < 0n) return bad();
            yield { ...dims, proceedsMinor: amount, buyerGrossMinor: buyer }; break;
          case 'charge refund':
            if (amount > 0n) return bad();
            yield { ...dims, refundMinor: -amount, buyerRefundMinor: abs(buyer) }; break;
          case 'google fee': case 'google fee refund': case 'google fee rebill':
            yield { ...dims, feeMinor: amount }; break;
          case 'tax': case 'tax rebill':
            yield { ...dims, taxMinor: amount }; break;
          case 'adjustment':
            yield { ...dims, adjustmentMinor: amount }; break;
          default: return bad();
        }
      }
    }
  }
}
