import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  configureErrorAlerts,
  ErrorAlerter,
  flushErrorAlerts,
  formatAlert,
  MAX_ALERT_SAMPLES,
  reportOperationalError,
} from '../src/errorAlerts.ts';
import type { AlertKind } from '../src/errorAlerts.ts';
import { sendOperationalEmail } from '../src/email.ts';

interface Sent { to: string; subject: string; text: string }

function harness(recipients: string[] = ['ops@example.com']) {
  const sent: Sent[] = [];
  let clock = 1_000_000;
  const alerter = new ErrorAlerter({
    recipients: async () => recipients,
    send: async (to, subject, text) => { sent.push({ to, subject, text }); return true; },
    intervalMs: 60_000,
    now: () => clock,
    environment: 'test',
  });
  return { alerter, sent, advance: (ms: number) => { clock += ms; } };
}

describe('ErrorAlerter', () => {
  it('emails the first error of a quiet period straight away', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { alerter, sent } = harness();
      alerter.record('request_failed', 'GET /rides/current (request abc): database unavailable');
      mock.timers.tick(0);
      await alerter.flush();
      assert.equal(sent.length, 1);
      assert.equal(sent[0].to, 'ops@example.com');
      assert.equal(sent[0].subject, '[Rider Comms test] 1 error reported');
      assert.match(sent[0].text, /Backend request failure \(HTTP 500\): 1/);
      assert.match(sent[0].text, /database unavailable/);
    } finally {
      mock.timers.reset();
    }
  });

  it('deduplicates exact trimmed recipients per batch but preserves distinct case and aliases', async () => {
    const { alerter, sent } = harness([
      'ops@example.com', ' ops@example.com ', 'ops@example.com',
      'OPS@example.com', 'ops+alerts@example.com',
    ]);
    alerter.record('request_failed', 'first batch');
    await alerter.flush();
    assert.deepEqual(sent.map(item => item.to), ['ops@example.com', 'OPS@example.com', 'ops+alerts@example.com']);
    assert.equal(sent.every(item => item.text.includes('first batch')), true);
    alerter.record('request_failed', 'second batch');
    await alerter.flush();
    assert.deepEqual(sent.slice(3).map(item => item.to), ['ops@example.com', 'OPS@example.com', 'ops+alerts@example.com']);
    assert.equal(sent.slice(3).every(item => item.text.includes('second batch')), true);
  });

  it('batches errors inside the interval into one follow-up email', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { alerter, sent, advance } = harness();
      alerter.record('client_error', 'ios: first');
      mock.timers.tick(0);
      await alerter.flush();
      assert.equal(sent.length, 1);

      advance(1_000);
      alerter.record('client_error', 'ios: second');
      alerter.record('request_failed', 'POST /presence: boom');
      mock.timers.tick(58_000);
      assert.equal(sent.length, 1, 'nothing more is sent before the interval ends');

      advance(59_000);
      mock.timers.tick(1_000);
      await alerter.flush();
      assert.equal(sent.length, 2);
      assert.equal(sent[1].subject, '[Rider Comms test] 2 errors reported');
      assert.match(sent[1].text, /ios: second/);
      assert.match(sent[1].text, /POST \/presence: boom/);
    } finally {
      mock.timers.reset();
    }
  });

  it('keeps a queued alert flush visible until every queued send finishes', async () => {
    const gate = () => {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => { release = resolve; });
      return { promise, release };
    };
    const first = gate();
    const second = gate();
    const secondStarted = gate();
    const sent: string[] = [];
    const alerter = new ErrorAlerter({
      recipients: async () => ['ops@example.com'],
      send: async (_to, _subject, text) => {
        sent.push(text);
        if (sent.length === 1) await first.promise;
        else if (sent.length === 2) { secondStarted.release(); await second.promise; }
        return true;
      },
    });
    alerter.record('request_failed', 'first');
    const a = alerter.flush();
    alerter.record('request_failed', 'second');
    const b = alerter.flush();
    first.release();
    await a;
    await secondStarted.promise;
    try {
      // A crash flush with no new samples must still await the queued send.
      assert.equal(alerter.flush(), b);
      alerter.record('uncaught_exception', 'third');
      const c = alerter.flush();
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(sent.length, 2, 'third send must wait for the second');
      second.release();
      await c;
      assert.equal(sent.length, 3);
      assert.match(sent[2], /third/);
    } finally {
      second.release();
      await b;
    }
  });

  it('caps samples, counts the rest and collapses whitespace', () => {
    const counts = new Map<AlertKind, number>([['client_error', MAX_ALERT_SAMPLES + 5]]);
    const samples = Array.from({ length: MAX_ALERT_SAMPLES }, (_, i) => ({ kind: 'client_error' as const, summary: `e${i}`, at: 0 }));
    const { text } = formatAlert(samples, counts, 'test');
    assert.match(text, /\.\.\.and 5 more/);

    const captured: string[] = [];
    const capturing = new ErrorAlerter({ recipients: async () => ['a@example.com'], send: async (_to, _s, t) => { captured.push(t); return true; } });
    capturing.record('client_error', 'line one\n   line two');
    return capturing.flush().then(() => assert.match(captured[0], /line one line two/));
  });

  it('distinguishes unverified client diagnostics from confirmed backend failures', () => {
    const { subject, text } = formatAlert(
      [{ kind: 'client_error', summary: 'ios v1.0.0 [unverified client report]: TypeError', at: 0 }],
      new Map([['client_error', 1], ['web_app_down', 1]]),
      'production',
    );
    assert.equal(subject, '[Rider Comms production] 2 errors reported');
    assert.match(text, /App diagnostic report \(not proof of an app crash\): 1/);
    assert.match(text, /Public website health check failed: 1/);
    assert.match(text, /unverified client report/);
    assert.match(text, /Stack traces may be absent or intentionally omitted/);
    assert.doesNotMatch(text, /Backend crashed|App crash\/error report|Web app or public page unreachable/);
  });

  it('labels a backend crash in the subject', () => {
    const { subject } = formatAlert(
      [{ kind: 'uncaught_exception', summary: 'boom', at: 0 }],
      new Map([['uncaught_exception', 1]]),
      'production',
    );
    assert.equal(subject, '[Rider Comms production] Backend crashed');
  });

  it('skips sending without recipients and never throws when sending fails', async () => {
    const empty = harness([]);
    empty.alerter.record('client_error', 'x');
    await empty.alerter.flush();
    assert.equal(empty.sent.length, 0);

    const failing = new ErrorAlerter({ recipients: async () => { throw new Error('db down'); }, send: async () => true });
    failing.record('client_error', 'x');
    await failing.flush();
  });

  it('is a no-op until the production server configures it', async () => {
    configureErrorAlerts(undefined);
    reportOperationalError('client_error', 'ignored');
    await flushErrorAlerts();

    const sent: string[] = [];
    configureErrorAlerts(new ErrorAlerter({ recipients: async () => ['a@example.com'], send: async (_to, subject) => { sent.push(subject); return true; } }));
    try {
      reportOperationalError('uncaught_exception', 'boom');
      await flushErrorAlerts();
      assert.deepEqual(sent, ['[Rider Comms production] Backend crashed']);
    } finally {
      configureErrorAlerts(undefined);
    }
  });
});

describe('sendOperationalEmail', () => {
  it('sends plain text plus an escaped HTML copy through Resend', async () => {
    const previous = { key: process.env.RESEND_API_KEY, from: process.env.RESEND_FROM_EMAIL };
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'alerts@example.com';
    try {
      let body: Record<string, string> = {};
      const fetchImpl = (async (_url: string, init: RequestInit) => {
        body = JSON.parse(String(init.body));
        return new Response('{}', { status: 200 });
      }) as unknown as typeof fetch;
      assert.equal(await sendOperationalEmail('ops@ridermail.co.uk', 'Subject', 'a <b> & c', fetchImpl), true);
      assert.equal(body.to, 'ops@ridermail.co.uk');
      assert.equal(body.text, 'a <b> & c');
      assert.match(body.html, /a &lt;b&gt; &amp; c/);
    } finally {
      if (previous.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = previous.key;
      if (previous.from === undefined) delete process.env.RESEND_FROM_EMAIL; else process.env.RESEND_FROM_EMAIL = previous.from;
    }
  });
});
