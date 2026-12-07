import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountEmail } from '../src/accountEmail.ts';

test('verification has a labelled button, copyable code and plaintext fallback', () => {
  const url = 'https://btslabs.co.uk/account/verify?verifyToken=sample&source=email';
  const fields = accountEmail('verify', url, 'sample-verification-code');
  assert.equal(fields.subject, 'Verify your Rider Comms email');
  assert.match(fields.html, /<html lang="en">/);
  assert.match(fields.html, /<h1[^>]*>Confirm your email address<\/h1>/);
  assert.match(fields.html, /href="https:\/\/btslabs\.co\.uk\/account\/verify\?verifyToken=sample&amp;source=email"/);
  assert.match(fields.html, />Verify email address<\/a>/);
  assert.doesNotMatch(fields.html, />https:\/\/[^<]+\?verifyToken/);
  assert.ok(fields.text.includes(url));
  for (const body of [fields.text, fields.html]) {
    assert.match(body, /sample-verification-code/);
    assert.match(body, /expire in 24 hours/);
    assert.match(body, /BTS Labs Ltd/);
  }
  assert.doesNotMatch(fields.html, /<img|<script/i);
});

test('password reset has separate copy, expiry, and escaped substitutions', () => {
  const fields = accountEmail('reset', 'https://example.test/?value="<>&\'', '"<>&\'');
  assert.equal(fields.subject, 'Reset your Rider Comms password');
  assert.match(fields.html, /href="https:\/\/example\.test\/\?value=&quot;&lt;&gt;&amp;&#39;"/);
  assert.match(fields.html, />&quot;&lt;&gt;&amp;&#39;<\/strong>/);
  assert.match(fields.html, />Choose a new password<\/a>/);
  for (const body of [fields.text, fields.html]) {
    assert.match(body, /expire in one hour/);
    assert.match(body, /Your password won’t change/);
  }
});

test('branded email has a private button token but never asks the rider to type it', () => {
  for (const kind of ['verify', 'reset'] as const) {
    const url = 'https://btslabs.co.uk/account/verify/#verifyToken=demo-synthetic';
    const fields = accountEmail(kind, url);
    assert.match(fields.html, /href="[^"]+demo-synthetic"/);
    assert.equal(fields.html.match(/demo-synthetic/g)?.length, 1);
    assert.doesNotMatch(fields.html, /enter this code/i);
    assert.doesNotMatch(fields.text, /enter this code/i);
    assert.match(fields.text, /This link expires/);
    assert.ok(fields.text.includes(url));
  }
});
