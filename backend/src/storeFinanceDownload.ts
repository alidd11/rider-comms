import { sign } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { AppleFinanceConfig } from './storeFinanceConfig.ts';
import type { FinanceSource } from './storeFinanceParser.ts';

const compressedLimit = 12 * 1024 * 1024;
const decodedLimit = 48 * 1024 * 1024;
export type FinanceDownloadErrorCode = 'network' | 'credentials' | 'throttled' | 'http' | 'invalid_archive' | 'size_limit';
export class FinanceDownloadError extends Error {
  readonly code: FinanceDownloadErrorCode;
  constructor(code: FinanceDownloadErrorCode) {
    super(`Store report download: ${code}`);
    this.code = code;
  }
}
type AppleSource = Extract<FinanceSource, `apple-${string}`>;

export async function readFinanceDownload(response: Response, cap = compressedLimit): Promise<Buffer> {
  const size = response.headers.get('Content-Length');
  if (size && Number(size) > cap) {
    await response.body?.cancel().catch(() => undefined);
    throw new FinanceDownloadError('size_limit');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new FinanceDownloadError('invalid_archive');
  const chunks: Uint8Array[] = [];
  let read = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      read += result.value.byteLength;
      if (read > cap) {
        await reader.cancel().catch(() => undefined);
        throw new FinanceDownloadError('size_limit');
      }
      chunks.push(result.value);
    }
  } catch (error) {
    if (error instanceof FinanceDownloadError) throw error;
    throw new FinanceDownloadError('network');
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, read);
}

export function checkFinanceResponse(response: Response): boolean {
  if (response.ok) return true;
  if (response.status === 404) return false;
  if (response.status === 401 || response.status === 403) throw new FinanceDownloadError('credentials');
  if (response.status === 429) throw new FinanceDownloadError('throttled');
  throw new FinanceDownloadError('http');
}

function appleReportUrl(source: AppleSource, vendorNumber: string, period: string): URL {
  const monthly = source === 'apple-financial';
  const pattern = monthly ? /^\d{4}-(?:0[1-9]|1[0-2])$/ : /^\d{4}-\d{2}-\d{2}$/;
  if (!pattern.test(period)) throw new FinanceDownloadError('http');
  const endpoint = monthly ? 'financeReports' : 'salesReports';
  const url = new URL(`https://api.appstoreconnect.apple.com/v1/${endpoint}`);
  const filters = monthly
    ? { reportType: 'FINANCE_DETAIL', regionCode: 'Z1' }
    : { reportType: source === 'apple-sales' ? 'SALES' : 'SUBSCRIPTION', reportSubType: 'SUMMARY',
      frequency: 'DAILY', version: source === 'apple-sales' ? '1_0' : '1_3' };
  for (const [name, value] of Object.entries({ ...filters, vendorNumber, reportDate: period })) {
    url.searchParams.set(`filter[${name}]`, value);
  }
  return url;
}

export function createAppleFinanceSource(settings: AppleFinanceConfig, request: typeof fetch = fetch, now: () => number = Date.now) {
  return async (source: AppleSource, period: string): Promise<string | null> => {
    const url = appleReportUrl(source, settings.vendorNumber, period);
    const iat = Math.floor(now() / 1000);
    const header = { alg: 'ES256', kid: settings.keyId, typ: 'JWT' };
    const claims = { iss: settings.issuerId, iat, exp: iat + 300, aud: 'appstoreconnect-v1',
      scope: [`GET ${url.pathname}`] };
    const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');
    const message = `${encode(header)}.${encode(claims)}`;
    let response: Response;
    try {
      const signed = sign('sha256', Buffer.from(message), { key: settings.key, dsaEncoding: 'ieee-p1363' });
      response = await request(url, {
        redirect: 'error', signal: AbortSignal.timeout(25_000),
        headers: { Authorization: `Bearer ${message}.${signed.toString('base64url')}`, Accept: 'application/a-gzip' },
      });
    } catch {
      throw new FinanceDownloadError('network');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (!checkFinanceResponse(response)) return null;
    }
    const compressed = await readFinanceDownload(response);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(gunzipSync(compressed, { maxOutputLength: decodedLimit }));
    } catch {
      throw new FinanceDownloadError('invalid_archive');
    }
  };
}
