import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SUPPORT_INBOX_APP_LINK, SUPPORT_INBOX_LANDING_PATH, SUPPORT_INBOX_NOTICE_SUBJECT, supportInboxNoticeText } from '../src/supportInboxLink.ts';

test('the neutral notice and project’s script-free landing agree on the exact Inbox destination', () => {
  const markup = readFileSync(new URL('../../docs/support-inbox-landing/index.html', import.meta.url), 'utf8');
  assert.equal(SUPPORT_INBOX_LANDING_PATH, '/account/support/');
  assert.equal(SUPPORT_INBOX_NOTICE_SUBJECT, 'An update from Rider Comms support');
  assert.equal(supportInboxNoticeText('https://fixture.example.test').split('\n')[1], 'https://fixture.example.test/account/support/');
  assert.match(markup, /name="referrer" content="no-referrer"/);
  assert.match(markup, /form-action 'none'/);
  assert.ok(markup.includes(`href="${SUPPORT_INBOX_APP_LINK}"`));
  assert.doesNotMatch(markup, /<script|<form|<iframe|http-equiv="refresh"|https?:\/\//i);
});
