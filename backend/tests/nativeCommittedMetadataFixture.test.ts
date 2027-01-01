import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const fixture = new URL('../../scripts/private-mls-apple-fixture/',import.meta.url);

test('Apple committed metadata fixture exactly matches actual backend transcripts and deterministic synthetic Ed25519 signatures',()=>{
  // The generator imports backend code; keep its detached V8 counters out
  // of the backend fixture test coverage counters.
  const env = {...process.env};
  delete env.NODE_V8_COVERAGE;
  const generated = execFileSync(process.execPath,
    ['--experimental-strip-types',fileURLToPath(new URL('generate-committed-metadata-vector.mjs',fixture))],
    {encoding:'utf8',timeout:30000,env});
  assert.equal(generated,readFileSync(new URL('CommittedMetadataVector.swift',fixture),'utf8'));
  const smoke = readFileSync(new URL('CommittedMetadataSmoke.swift',fixture),'utf8');
  assert.match(smoke,/try verifier\.verifyBinding\(/);
  assert.match(smoke,/try verifier\.signCommittedMetadataProof\(/);
  assert.match(smoke,/try rejectMetadata/);
  const verifier = readFileSync(new URL('../../mobile/native-private-mls-ffi/apple-staging/NativeCommittedMetadataVerifier.swift',import.meta.url),'utf8');
  assert.match(verifier,/private_mls_committed_metadata/);
  assert.match(verifier,/exactReceipt == receipt/);
  assert.match(verifier,/authority\.isValidSignature\(receiptSignature, for: receipt\)/);
  // These are source guards only. Actual Swift assertions must execute in
  // the Apple smoke simulator before any native compatibility claims.
  assert.doesNotMatch(verifier,/rc_mls_install_voice|ModuleDefinition|NativeSessionGrantVerifier\.consume/);
});
