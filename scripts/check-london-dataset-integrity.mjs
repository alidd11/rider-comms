import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, symlinkSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { validateLondonDatasetPin, verifyPinnedDataset, readDownloadInstant } from './london-dataset-integrity.mjs';
const pin = validateLondonDatasetPin(JSON.parse(readFileSync(new URL('../map-lab/london-dataset-pin.json', import.meta.url), 'utf8')));
assert.throws(() => validateLondonDatasetPin({...pin,sha256:'wrong'}));
assert.throws(() => validateLondonDatasetPin({...pin,sourceUrl:pin.sourceUrl.replace('https:','http:')}));
assert.throws(() => validateLondonDatasetPin({...pin,sourceUrl:pin.sourceUrl.replace('261101','latest')}));
const dir = realpathSync(mkdtempSync(join(tmpdir(),'london-dataset-check-')));
try {
  const pbf = join(dir,'synthetic.pbf');
  const bytes = Buffer.from('SYNTHETIC ONLY; not real map data');
  writeFileSync(pbf,bytes);
  const digest = createHash('sha256').update(bytes).digest('hex');
  await verifyPinnedDataset(pbf,digest);
  await assert.rejects(()=>verifyPinnedDataset(pbf,pin.sha256),/SHA-256 mismatch/);
  await assert.rejects(()=>verifyPinnedDataset(pbf,'bad'),/Invalid expected/);
  const link = join(dir,'link.pbf');
  symlinkSync(pbf,link);
  await assert.rejects(()=>verifyPinnedDataset(link,digest),/Invalid cached/);
  writeFileSync(pbf,'changed bytes');
  await assert.rejects(()=>verifyPinnedDataset(pbf,digest),/SHA-256 mismatch/);
  const stamp = join(dir,'downloaded-at.txt');
  writeFileSync(stamp,'2026-11-28T12:35:18Z\n');
  // Test calendar parsing using a fixed past date independent of execution time.
  writeFileSync(stamp,'2020-01-01T00:00:00Z\n');
  assert.equal(readDownloadInstant(stamp),'2020-01-01T00:00:00Z');
  for (const bad of ['2020-02-30T00:00:00Z','bad','9999-01-01T00:00:00Z']) {
    writeFileSync(stamp,bad);
    assert.throws(()=>readDownloadInstant(stamp));
  }
} finally { rmSync(dir,{recursive:true,force:true}); }
console.log('London dataset cache: independent pin, corruption and timestamp guards validated (synthetic bytes only).');
