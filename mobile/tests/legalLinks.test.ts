import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEGAL_LINKS } from '../src/legalLinks.ts';

test('native links use BTS Labs policies without retiring the existing support path', () => {
  assert.deepEqual(LEGAL_LINKS, {
    terms: 'https://btslabs.co.uk/terms/',
    guidelines: 'https://btslabs.co.uk/guidelines/',
    privacy: 'https://btslabs.co.uk/privacy/',
    support: 'https://alidd11.github.io/rider-comms/support.html',
  });
});
