import { sign } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';
import type { GoogleFinanceConfig } from './storeFinanceConfig.ts';
import { checkFinanceResponse, FinanceDownloadError, readFinanceDownload } from './storeFinanceDownload.ts';

const oauthUrl = 'https://oauth2.googleapis.com/token';
const scope = 'https://www.googleapis.com/auth/devstorage.read_only';
const storage = 'https://storage.googleapis.com/storage/v1/b/';
const maxZip = 12 * 1024 * 1024, maxCsv = 48 * 1024 * 1024;
const badZip = (): never => { throw new FinanceDownloadError('invalid_archive'); };
type GoogleSource = 'google-estimated' | 'google-earnings';

// Canonical Play archives have one CSV. Read in memory with exact size,
// checksum and filename checks; never extract files or accept other formats.
export function decodeGoogleFinanceArchive(zip: Buffer): string {
  try {
    if (zip.length < 22 || zip.length > maxZip) return badZip();
    let footer = zip.length - 22;
    const min = Math.max(0, footer - 65535);
    for (; footer >= min; footer--) {
      if (zip.readUInt32LE(footer) === 0x06054b50 && footer + 22 + zip.readUInt16LE(footer + 20) === zip.length) break;
    }
    if (footer < min || zip.readUInt16LE(footer + 4) !== 0 || zip.readUInt16LE(footer + 6) !== 0 ||
      zip.readUInt16LE(footer + 8) !== 1 || zip.readUInt16LE(footer + 10) !== 1) return badZip();
    const width = zip.readUInt32LE(footer + 12), central = zip.readUInt32LE(footer + 16);
    if (width < 46 || central + width !== footer || zip.readUInt32LE(central) !== 0x02014b50 ||
      zip.readUInt16LE(central + 34) !== 0) return badZip();
    const flags = zip.readUInt16LE(central + 8), method = zip.readUInt16LE(central + 10);
    const crc = zip.readUInt32LE(central + 16), packed = zip.readUInt32LE(central + 20), size = zip.readUInt32LE(central + 24);
    const len = zip.readUInt16LE(central + 28), extra = zip.readUInt16LE(central + 30), comment = zip.readUInt16LE(central + 32);
    const local = zip.readUInt32LE(central + 42), unixType = (zip.readUInt32LE(central + 38) >>> 16) & 0xf000;
    if ((flags & ~0x080e) !== 0 || (method !== 0 && method !== 8) || packed > maxZip ||
      size > maxCsv || size === 0 || (unixType !== 0 && unixType !== 0x8000) ||
      46 + len + extra + comment !== width || local + 30 > central ||
      zip.readUInt32LE(local) !== 0x04034b50 || zip.readUInt16LE(local + 6) !== flags ||
      zip.readUInt16LE(local + 8) !== method || zip.readUInt16LE(local + 26) !== len) return badZip();
    const name = zip.subarray(central + 46, central + 46 + len);
    if (!/^[a-z0-9_-][a-z0-9_.-]{0,199}\.csv$/i.test(name.toString('utf8')) ||
      !name.equals(zip.subarray(local + 30, local + 30 + len))) return badZip();
    const start = local + 30 + len + zip.readUInt16LE(local + 28);
    if (start + packed > central) return badZip();
    const bytes = zip.subarray(start, start + packed);
    const csv = method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: maxCsv });
    if (csv.length !== size || crc32(csv) !== crc) return badZip();
    const encoding = csv[0] === 0xff && csv[1] === 0xfe ? 'utf-16le'
      : csv[0] === 0xfe && csv[1] === 0xff ? 'utf-16be' : 'utf-8';
    const text = new TextDecoder(encoding, { fatal: true }).decode(csv);
    return text.includes('\0') ? badZip() : text;
  } catch { return badZip(); }
}

export function createGoogleFinanceSource(config: GoogleFinanceConfig, request: typeof fetch = fetch, clock = Date.now) {
  let cache: { token: string; expiry: number } | undefined;
  async function access(): Promise<string> {
    const now = clock();
    if (cache && cache.expiry > now + 60_000) return cache.token;
    try {
      const iat = Math.floor(now / 1000);
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const assertion = encode({ alg: 'RS256', typ: 'JWT' }) + '.' +
        encode({ iss: config.serviceEmail, scope, aud: oauthUrl, iat, exp: iat + 300 });
      const signature = sign('RSA-SHA256', Buffer.from(assertion), config.key).toString('base64url');
      const response = await request(oauthUrl, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: assertion + '.' + signature }),
      });
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new FinanceDownloadError('credentials'); }
      const { access_token: token, token_type: type, expires_in: seconds } =
        JSON.parse((await readFinanceDownload(response, 65536)).toString('utf8'));
      if (typeof token !== 'string' || !/^[A-Za-z0-9._~+/-]{1,4096}={0,2}$/.test(token) ||
        typeof type !== 'string' || type.toLowerCase() !== 'bearer' ||
        !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600) throw new FinanceDownloadError('credentials');
      cache = { token, expiry: now + seconds * 1000 };
      return token;
    } catch {
      throw new FinanceDownloadError('credentials');
    }
  }
  return async (source: GoogleSource, period: string): Promise<string | null> => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new FinanceDownloadError('http');
    const month = period.replace('-', '');
    // Separate adjustment archives are not reconciled into this canonical file.
    const path = source === 'google-estimated' ? `sales/salesreport_${month}.zip` : `earnings/earnings_${month}.zip`;
    const token = await access();
    let response: Response;
    try {
      response = await request(storage + encodeURIComponent(config.bucket) + '/o/' + encodeURIComponent(path) + '?alt=media', {
        headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new FinanceDownloadError('network');
    }
    if (!response.ok) {
      if (response.status === 401) cache = undefined;
      await response.body?.cancel().catch(() => undefined);
      if (!checkFinanceResponse(response)) return null;
    }
    return decodeGoogleFinanceArchive(await readFinanceDownload(response, maxZip));
  };
}
