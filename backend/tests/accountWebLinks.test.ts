import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountActionOrigins, brandedAccountLink } from '../src/accountWebLinks.ts';

test('marketing origin is allowed only on opted-in account action paths', () => {
  const options = {
    enabled: true, origin: 'https://btslabs.co.uk', method: 'OPTIONS', pathname: '/auth/verify-email',
    existing: new Set(['https://legacy.example.test']),
  };
  assert.equal(accountActionOrigins(options).has(options.origin), true);
  assert.equal(accountActionOrigins({ ...options, method: 'POST', pathname: '/auth/password-reset/confirm' }).has(options.origin), true);
  for (const input of [{ enabled: false }, { origin: 'https://elsewhere.example.test' }, { method: 'GET' }, { pathname: '/admin/me' }, { pathname: '/auth/password-reset/request' }]) {
    assert.equal(accountActionOrigins({ ...options, ...input }), options.existing);
  }
});

test('branded destinations are off until both gates are active; codes go in fragments only', () => {
  const web = { ACCOUNT_WEB_ACTIONS_ENABLED: 'true' };
  assert.equal(brandedAccountLink('verify', 'synthetic', web), null);
  assert.equal(brandedAccountLink('verify', 'synthetic', { ACCOUNT_EMAIL_BRANDED_LINKS: 'true' }), null);
  for (const [kind, pathname, field] of [['verify','/account/verify/','verifyToken'], ['reset','/account/reset-password/','resetToken']] as const) {
    const url = new URL(brandedAccountLink(kind, 'synthetic&test', { ...web, ACCOUNT_EMAIL_BRANDED_LINKS: 'true' })!);
    assert.equal(url.origin, 'https://btslabs.co.uk');
    assert.equal(url.pathname, pathname);
    assert.equal(url.search, '');
    assert.equal(new URLSearchParams(url.hash.slice(1)).get(field), 'synthetic&test');
  }
});
