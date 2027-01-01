import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname } from 'node:path';
import { stageUpload } from '../src/socialMediaProcessor.ts';

test('upload staging cleans up a newly created directory if the storage device cannot open the file', async (t) => {
  const realOpen = fs.open;
  const error = Object.assign(new Error('temporary storage unavailable'), { code: 'ENOSPC' });
  let stagingDirectory: string | undefined;
  let consumed = false;
  async function* body() {
    consumed = true;
    yield Buffer.from('not-yet-read');
  }
  const failure = t.mock.method(fs, 'open', async (...args: Parameters<typeof realOpen>) => {
    const [path] = args;
    if (typeof path === 'string' && basename(path) === 'input' && basename(dirname(path)).startsWith('social-upload-')) {
      stagingDirectory = dirname(path);
      assert.ok((await fs.stat(stagingDirectory)).isDirectory());
      throw error;
    }
    return realOpen(...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(stageUpload(body(), 100), (actual) => actual === error);
    assert.equal(consumed, false, 'request body must not be consumed after storage-open failure');
    assert.ok(stagingDirectory, 'the failing operation targeted a staging directory');
    await assert.rejects(fs.stat(stagingDirectory), { code: 'ENOENT' });
  } finally {
    failure.mock.restore();
    syncBuiltinESMExports();
    if (stagingDirectory) await fs.rm(stagingDirectory, { recursive: true, force: true });
  }
});
