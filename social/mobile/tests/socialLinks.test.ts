import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSocialLink, socialLink } from '../src/socialLinks.ts';

test('shared Social URLs open only known content destinations', () => {
  const destination = { kind: 'profile' as const, id: 'rider_discovery_123' };
  assert.deepEqual(parseSocialLink(socialLink(destination)), destination);
  assert.deepEqual(parseSocialLink('rider-social-dev://reel/1234-abcd'), { kind: 'reel', id: '1234-abcd' });
  assert.equal(parseSocialLink('https://example.com/#/admin/delete'), null);
  assert.equal(parseSocialLink('https://example.com/#/profile/%3Cscript%3E'), null);
  assert.equal(parseSocialLink('broken url'), null);
  assert.equal(socialLink({ kind: 'post', id: '123-abcd' }, 'https://example.com/'), 'https://example.com/#/post/123-abcd');
});
