import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEGAL_LINKS } from '../src/legalLinks.ts';

test('native policy and support links use the public BTS Labs pages', () => {
  assert.deepEqual(LEGAL_LINKS, {
    terms: 'https://btslabs.co.uk/terms/',
    guidelines: 'https://btslabs.co.uk/guidelines/',
    privacy: 'https://btslabs.co.uk/privacy/',
    support: 'https://btslabs.co.uk/support/',
  });
});
