import { parseDecisionNotices, noticeDate } from '../../src/api/decisionNotices';
import { suspensionAppealFromResponse } from '../../src/api/suspensionAppeal';

const id = '00000000-0000-4000-8000-000000000001';
const createdAt = Date.UTC(2026, 1, 1, 12);
const until = Date.UTC(2026, 1, 2, 12);
const appealBy = Date.UTC(2026, 7, 1, 12);
const base = { id, createdAt, until, appealBy, readAt: null };

test('only approved rider copy and valid dates appear in a restriction notice', () => {
  const [item] = parseDecisionNotices({ notices: [{
    ...base, kind: 'account_suspended', message: ' Rider explanation. ', legalGround: 'Rider legal ground.',
    source: 'report', automatedDetection: true, guideline: { heading: 'Ride safely' },
    redress: { internal: 'Internal appeal.', external: 'External redress.', secret: 'Private field' },
    staffNote: 'Private note',
  }] });
  expect(item).toEqual({ id, title: 'Account suspended', createdAt, readAt: null, appealBy, appealed: false, details: [
    `Suspended until ${noticeDate(until)}.`, 'Community Guidelines: Ride safely', 'Rider legal ground.',
    'Rider explanation.', 'This decision followed a report.', 'Automated tools helped detect the issue.',
    'Internal appeal.', 'External redress.',
  ] });
});

test.each([
  ['action_taken', 'Action taken.'],
  ['no_action', 'No action under our rules.'],
])('reporters get only the generic outcome even when the payload includes more (%s)', (outcome, expected) => {
  const [item] = parseDecisionNotices({ notices: [{
    ...base, kind: 'report_outcome', outcome, appealSubmittedAt: createdAt, message: 'Do not show details',
    staffNote: 'Staff only', sanction: 'Private sanction', rider: 'Private identity',
  }] });
  expect(item).toEqual({ id, createdAt, readAt: null, title: 'We reviewed your report', details: [expected], appealed: false, appealBy: null });
});

test.each([
  ['upheld', 'The original decision stands.'],
  ['reversed', 'The original decision was reversed.'],
  ['partly_reversed', 'The original decision was partly reversed.'],
])('appeal outcomes keep their disposition but cannot be appealed again (%s)', (outcome, expected) => {
  const [item] = parseDecisionNotices({ notices: [{ ...base, kind: 'appeal_outcome', outcome, source: 'staff' }] });
  expect(item?.details).toEqual([expected, 'Staff initiated this decision.']);
  expect(item?.appealBy).toBeNull();
});

test('invalid response envelopes fail and invalid entries are filtered without losing valid entries', () => {
  expect(() => parseDecisionNotices(null)).toThrow('Invalid decision notices response');
  expect(parseDecisionNotices({ notices: [
    null, { ...base, id: '../notice', kind: 'post_removed' }, { ...base, kind: '__proto__' },
    { ...base, createdAt: Infinity, kind: 'account_reinstated' },
    { ...base, kind: 'report_outcome', outcome: 'unexpected' },
    { ...base, kind: 'post_removed', appealSubmittedAt: createdAt, readAt: createdAt },
  ] })).toEqual([{ id, title: 'Post removed', readAt: createdAt, createdAt, appealBy, appealed: true, details: [] }]);
});

const notice = {
  ...base, kind: 'account_suspended', scope: 'account', source: 'staff', automatedDetection: true,
  guideline: { heading: 'Ride safely' }, appealSubmittedAt: null, message: ' Rider-only explanation. ',
  redress: { internal: 'Internal appeal.', external: 'External redress.' },
};
const token = 'a'.repeat(43);
const payload = { error: 'account_suspended', appealToken: token, notice };

test('validated suspension handoff preserves its rider copy while the credential stays private', async () => {
  const submit = jest.fn().mockResolvedValue('submitted');
  const handoff = suspensionAppealFromResponse(403, payload, submit);
  expect(handoff?.notice).toEqual({
    id, until, message: 'Rider-only explanation.', appealBy, appealSubmittedAt: null, source: 'staff',
    guideline: 'Ride safely', legalGround: null, automatedDetection: true, internalRedress: 'Internal appeal.', externalRedress: 'External redress.',
  });
  expect(JSON.stringify(handoff)).not.toContain(token);
  const { signal } = new AbortController();
  await expect(handoff?.submit('    ', signal)).resolves.toBe('invalid_statement');
  await expect(handoff?.submit('a'.repeat(2001), signal)).resolves.toBe('invalid_statement');
  expect(submit).not.toHaveBeenCalled();
  await expect(handoff?.submit(' Please review this. ', signal)).resolves.toBe('submitted');
  expect(submit).toHaveBeenCalledWith(`/auth/appeals/${id}/submit`, `Appeal ${token}`, 'Please review this.', signal);
});

test('invalid proof responses cannot generate an appeal handoff', () => {
  const submit = jest.fn();
  expect(suspensionAppealFromResponse(401, payload, submit)).toBeNull();
  expect(suspensionAppealFromResponse(403, null, submit)).toBeNull();
  expect(suspensionAppealFromResponse(403, { ...payload, appealToken: 'short' }, submit)).toBeNull();
  for (const invalid of [{ id: '../../wrong' }, { scope: 'post' }, { appealBy: NaN }, { until: 'soon' }, { appealSubmittedAt: undefined }, { message: ' ' }]) {
    expect(suspensionAppealFromResponse(403, { ...payload, notice: { ...notice, ...invalid } }, submit)).toBeNull();
  }
  expect(submit).not.toHaveBeenCalled();
});
