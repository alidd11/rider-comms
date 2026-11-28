// Public research dataset pin. No network access, no live navigation.
import { readFileSync, lstatSync, realpathSync, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA = /^[a-f0-9]{64}$/;
export function validateLondonDatasetPin(pin) {
  if (pin?.schemaVersion !== 1 || pin.license !== 'ODbL-1.0'
    || typeof pin.sourceUrl !== 'string'
    || !/^https:\/\/download\.geofabrik\.de\/europe\/united-kingdom\/england\/greater-london\/greater-london-\d{6}\.osm\.pbf$/.test(pin.sourceUrl)
    || typeof pin.sha256 !== 'string' || !SHA.test(pin.sha256)) throw new Error('Invalid London dataset pin');
  return pin;
}
export async function verifyPinnedDataset(path, expectedSha256) {
  if (typeof expectedSha256 !== 'string' || !SHA.test(expectedSha256)) throw new Error('Invalid expected dataset digest');
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 200_000_000
    || realpathSync(path) !== resolve(path)) throw new Error('Invalid cached dataset file');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== expectedSha256) throw new Error('Pinned London dataset SHA-256 mismatch');
}
export function readDownloadInstant(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64
    || realpathSync(path) !== resolve(path)) throw new Error('Invalid cached dataset timestamp file');
  const value = readFileSync(path, 'utf8').trim();
  const ms = Date.parse(value);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)
    || !Number.isFinite(ms) || new Date(ms).toISOString() !== value.replace(/Z$/, '.000Z')
    || ms > Date.now()) throw new Error('Invalid cached dataset timestamp');
  return value;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const pin = validateLondonDatasetPin(JSON.parse(readFileSync(new URL('../map-lab/london-dataset-pin.json', import.meta.url), 'utf8')));
    if (process.argv.length === 3 && process.argv[2] === '--pin') {
      console.log(pin.sourceUrl);
      console.log(pin.sha256);
    } else if (process.argv.length === 4 && process.argv[2] === '--verify') {
      const pbf = resolve(process.argv[3]);
      await verifyPinnedDataset(pbf, pin.sha256);
      console.log(readDownloadInstant(resolve(dirname(pbf), 'downloaded-at.txt')));
    } else throw new Error('Usage: --pin | --verify /absolute/path/london.osm.pbf');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
