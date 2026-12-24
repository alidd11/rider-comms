import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RiderCommsClient } from '../src/api/client.ts';

const id = '00000000-0000-4000-8000-000000000001';
const createdAt = 1_700_000_000_000;
const base = 'https://example.invalid';

test('signed-in decision endpoints use only the session and strip any staff or sanction details from reporter outcomes', async () => {
  const requests: { url: string; options?: RequestInit }[] = [];
  const client = new RiderCommsClient(base, async (url, options) => {
    requests.push({ url: String(url), options });
    return Response.json(requests.length === 1 ? { notices: [
      { id, kind: 'report_outcome', createdAt, readAt: null, outcome: 'action_taken', message: 'sanction fixture', staffNote: 'internal fixture' },
      { id: '../../wrong', kind: 'post_removed', createdAt, readAt: null },
    ] } : { ok: true });
  }, 'session-fixture');
  const { signal } = new AbortController();
  assert.deepEqual(await client.getDecisionNotices(signal), [{
    id, createdAt, readAt: null, title: 'We reviewed your report', details: ['Action taken.'], appealBy: null, appealed: false,
  }]);
  await assert.rejects(client.markDecisionRead('../../wrong', signal));
  await client.markDecisionRead(id, signal);
  assert.equal(await client.submitDecisionAppeal(id, ' Check this please. ', signal), 'submitted');
  assert.deepEqual(requests.map(({ url, options }) => [url, options?.method, new Headers(options?.headers).get('authorization'), options?.cache]), [
    [base + '/account/decisions', 'GET', 'Bearer session-fixture', 'no-store'],
    [base + '/account/decisions/' + id + '/read', 'POST', 'Bearer session-fixture', 'no-store'],
    [base + '/account/decisions/' + id + '/appeal', 'POST', 'Bearer session-fixture', 'no-store'],
  ]);
  assert.deepEqual(JSON.parse(String(requests[2]?.options?.body)), { statement: 'Check this please.' });
});

test('disabled decisions are distinct from empty results and failure messages omit body content', async () => {
  const { signal } = new AbortController();
  const disabled = new RiderCommsClient(base, async () => Response.json({ error: 'not_found' }, { status: 404 }), 'session-fixture');
  assert.equal(await disabled.getDecisionNotices(signal), null);
  const failing = new RiderCommsClient(base, async () => Response.json({ error: 'sensitive fixture' }, { status: 500 }), 'session-fixture');
  await assert.rejects(failing.getDecisionNotices(signal), (error) => !String(error).includes('sensitive fixture'));
});

test('appealable notices expose only rider copy with dates; valid reporter dismissal has no appeal', async () => {
  const client = new RiderCommsClient(base, async () => Response.json({ notices: [
    { id, kind: 'post_removed', createdAt, appealBy: createdAt + 1, appealSubmittedAt: createdAt, message: 'Rider copy', guideline: { heading: 'Our rules', url: 'unused' }, staffNote: 'internal fixture' },
    { id, kind: 'report_outcome', createdAt, outcome: 'no_action', appealBy: createdAt + 1 },
  ] }), 'session-fixture');
  const notices = await client.getDecisionNotices(new AbortController().signal);
  assert.deepEqual(notices?.map(({ details, appealBy, appealed }) => [details, appealBy, appealed]), [
    [['Community Guidelines: Our rules', 'Rider copy'], createdAt + 1, true], [['No action under our rules.'], null, false],
  ]);
});

test('formats rider-facing suspension and appeal outcomes without internal notes', async () => {
  const client = new RiderCommsClient(base, async () => Response.json({ notices: [
    { id, kind: 'account_suspended', createdAt, until: createdAt + 60_000, appealBy: createdAt + 86_400_000, outcome: 'ignored',
      source: 'staff', automatedDetection: true, message: 'Your account notice', staffNote: 'internal only' },
    ...['upheld', 'reversed', 'partly_reversed', 'unknown'].map(outcome => ({
      id, kind: 'appeal_outcome', createdAt, outcome, appealBy: createdAt + 1, staffNote: 'internal only',
    })),
  ] }), 'session-fixture');
  const notices = await client.getDecisionNotices(new AbortController().signal);
  assert.equal(notices?.length, 5);
  assert.match(notices?.[0]?.details[0] ?? '', /^Suspended until .+\.$/);
  assert.deepEqual(notices?.[0]?.details.slice(1), ['Your account notice', 'Staff initiated this decision.', 'Automated tools helped detect the issue.']);
  assert.deepEqual(notices?.slice(1).map(({ details, appealBy }) => [details, appealBy]), [
    [['The original decision stands.'], null],
    [['The original decision was reversed.'], null],
    [['The original decision was partly reversed.'], null],
    [[], null],
  ]);
});
