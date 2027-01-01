/* global window */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { URL } from 'node:url';
import { mkdir } from 'node:fs/promises';

const origin = 'https://backend-production-7fa0.up.railway.app';
const fakeAccount = {
  riderId: 'rider-auth-e2e', username: 'sample-rider', emailVerified: false,
  termsAccepted: true, termsVersion: 'terms-fixture',
};
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
};
async function fakeBackend(page, options = {}) {
  const { identity = fakeAccount, accountResult = 'ok', pilotResult = 'allowed' } = options;
  await page.route(origin + '/**', async route => {
    const method = route.request().method();
    const pathname = new URL(route.request().url()).pathname;
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    let status = 404;
    let body = { error: 'not_found' };
    if (pathname === '/auth/login' || pathname === '/auth/signup') {
      if (accountResult === 'invalid') {
        status = 401; body = { error: 'invalid_credentials' };
      } else {
        status = pathname === '/auth/signup' ? 201 : 200;
        body = { riderId: identity.riderId, token: randomUUID(),
          emailVerified: identity.emailVerified, termsAccepted: identity.termsAccepted };
      }
    } else if (pathname === '/auth/me') {
      status = accountResult === 'expired' ? 401 : 200;
      body = status === 401 ? { error: 'unauthorized' } : identity;
    } else if (pathname === '/social/bootstrap') {
      status = pilotResult === 'denied' ? 403 : pilotResult === 'unavailable' ? 503 : 200;
      body = pilotResult === 'allowed' ? { entitlement: 'pilot', policyVersion: 'social-pilot-v1', capabilities: {
  mediaUpload: false, privatePosting: false, publicPosting: false,
  liveStreaming: false, marketplaceCheckout: false, creatorPayouts: false } }
        : pilotResult === 'malformed' ? { entitlement: 'pilot' }
          : { error: status === 403 ? 'social_beta_not_enabled' : 'service_unavailable' };
    } else if (pathname === '/auth/password-reset/request') {
      status = 200; body = { accepted: true };
    } else if (pathname === '/auth/logout') {
      return route.fulfill({ status: 204, headers: cors });
    } else if (pathname === '/auth/accept-terms') {
      status = 200; body = { accepted: true };
    } else if (pathname === '/riders/' + identity.riderId + '/friends') {
      status = 200; body = { friends: [], nextCursor: null };
    } else if (pathname === '/conversations') {
      status = 200; body = { conversations: [], nextCursor: null };
    }
    return route.fulfill({ status, contentType: 'application/json',
      headers: cors, body: JSON.stringify(body) });
  });
}

test('Social account deletion requires explicit irreversible confirmation and clears its session', async ({ page }) => {
  await fakeBackend(page, { identity: { ...fakeAccount, emailVerified: true } });
  let deletions = 0;
  await page.route(origin + '/auth/me', async route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    deletions += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '{}' });
  });
  await page.addInitScript((id) => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-deletion-token');
    window.sessionStorage.setItem('rider_social_age_ack_v1', id);
    window.localStorage.setItem('@rider-comms/social-demo/v2/' + id, '{"profile":{},"garage":[]}');
  }, fakeAccount.riderId);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open profile', exact: true }).or(page.getByRole('tab', { name: 'Profile', exact: true })).first().click();
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await expect(page.getByRole('button', { name: 'Clear local Social drafts' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete Rider Comms account' }).click();
  const confirm = page.getByRole('button', { name: 'Confirm permanent account deletion' });
  await expect(confirm).toBeDisabled();
  await page.getByRole('textbox', { name: 'Type DELETE to confirm account deletion' }).fill('NOT YET');
  await expect(confirm).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel account deletion' }).click();
  expect(deletions).toBe(0);
  await page.getByRole('button', { name: 'Delete Rider Comms account' }).click();
  await page.getByRole('textbox', { name: 'Type DELETE to confirm account deletion' }).fill('DELETE');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(deletions).toBe(1);
  const remaining = await page.evaluate(() => ({
    token: window.sessionStorage.getItem('rider_social_account_session_v1'),
    age: window.sessionStorage.getItem('rider_social_age_ack_v1'),
    localDraft: window.localStorage.getItem('@rider-comms/social-demo/v2/rider-auth-e2e'),
  }));
  expect(remaining.token).toBeNull();
  expect(remaining.age).toBeNull();
  expect(remaining.localDraft).toBeNull();
});

test('account deletion server failure keeps the signed-in account and displays a retryable error', async ({ page }) => {
  await fakeBackend(page, { identity: { ...fakeAccount, emailVerified: true } });
  let deletions = 0;
  await page.route(origin + '/auth/me', async route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    deletions += 1;
    await route.fulfill({ status: 503, contentType: 'application/json', headers: cors,
      body: JSON.stringify({ error: 'server_unavailable' }) });
  });
  await page.addInitScript((id) => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-deletion-token');
    window.sessionStorage.setItem('rider_social_age_ack_v1', id);
  }, fakeAccount.riderId);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open profile', exact: true }).or(page.getByRole('tab', { name: 'Profile', exact: true })).first().click();
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await page.getByRole('button', { name: 'Delete Rider Comms account' }).click();
  await page.getByRole('textbox', { name: 'Type DELETE to confirm account deletion' }).fill('DELETE');
  await page.getByRole('button', { name: 'Confirm permanent account deletion' }).click();
  await expect(page.getByText(/Account deletion was not confirmed/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete Rider Comms account' })).toBeVisible();
  expect(deletions).toBe(1);
  expect(await page.evaluate(() =>
    window.sessionStorage.getItem('rider_social_account_session_v1'))).toBe('synthetic-deletion-token');
});

async function deletionStepUp(page, proof, repeatChallenge = false, pilotResult = 'allowed') {
  await fakeBackend(page, { identity: { ...fakeAccount, emailVerified: true }, pilotResult });
  const seen = [];
  await page.route(origin + '/auth/me', async route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    seen.push(['delete', route.request().headers().authorization]);
    if (seen.length === 1 || repeatChallenge) return route.fulfill({ status: 403, headers: cors, json: { error: 'reauth_required' } });
    return route.fulfill({ status: 204, headers: cors });
  });
  await page.route(origin + '/auth/reauthenticate', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = request.postDataJSON();
    seen.push(['proof', request.headers().authorization, body]);
    const status = await proof(body.password);
    return route.fulfill({ status, headers: cors, json: status === 200 ?
      { reauthenticated: true, validForMs: 900_000 } : { error: 'invalid_credentials' } });
  });
  await page.addInitScript(id => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-stepup-token');
    window.sessionStorage.setItem('rider_social_age_ack_v1', id);
    window.localStorage.setItem('@rider-comms/social-demo/v2/' + id, '{"profile":{},"garage":[]}');
  }, fakeAccount.riderId);
  await page.goto('/');
  if (pilotResult === 'allowed') {
    await page.getByRole('button', { name: 'Open profile', exact: true }).or(page.getByRole('tab', { name: 'Profile', exact: true })).first().click();
    await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  } else {
    await page.getByRole('button', { name: 'Account settings', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Delete Rider Comms account' }).click();
  await page.getByRole('textbox', { name: 'Type DELETE to confirm account deletion' }).fill('DELETE');
  await page.getByRole('button', { name: 'Confirm permanent account deletion' }).click();
  const password = page.getByLabel('Current password for account deletion');
  await expect(password).toBeVisible();
  return { seen, password, confirm: page.getByRole('button', { name: 'Confirm password and delete account' }) };
}

test('Social account deletion keeps the same session on wrong proof and retries exactly once after valid proof', async ({ page }) => {
  const { seen, password, confirm } = await deletionStepUp(page, pw => pw === 'synthetic-correct' ? 200 : 401);
  await expect(confirm).toBeDisabled();
  await password.fill('synthetic-wrong');
  await confirm.click();
  await expect(page.getByText('That password is incorrect. Try again.')).toBeVisible();
  await expect(password).toHaveValue('');
  expect(seen.map(([op]) => op)).toEqual(['delete', 'proof']);
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_account_session_v1'))).toBe('synthetic-stepup-token');
  await password.fill('synthetic-correct');
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(seen).toEqual([
    ['delete', 'Bearer synthetic-stepup-token'],
    ['proof', 'Bearer synthetic-stepup-token', { password: 'synthetic-wrong' }],
    ['proof', 'Bearer synthetic-stepup-token', { password: 'synthetic-correct' }],
    ['delete', 'Bearer synthetic-stepup-token'],
  ]);
});

test('Social account deletion cancellation on invite gate ignores an in-flight proof and preserves session and draft', async ({ page }) => {
  let releaseProof;
  const proof = new Promise(resolve => { releaseProof = resolve; });
  const { seen, password, confirm } = await deletionStepUp(page, () => proof, false, 'denied');
  await password.fill('synthetic-correct');
  await confirm.click();
  await expect.poll(() => seen.map(([op]) => op)).toEqual(['delete', 'proof']);
  await expect(password).toHaveValue('');
  const settled = page.waitForResponse(r => r.url() === origin + '/auth/reauthenticate' && r.status() === 200);
  await page.getByRole('button', { name: 'Cancel account deletion' }).click();
  await expect(password).toHaveCount(0);
  releaseProof(200);
  await settled;
  await expect(page.getByRole('button', { name: 'Delete Rider Comms account' })).toBeEnabled();
  expect(seen.map(([op]) => op)).toEqual(['delete', 'proof']);
  expect(await page.evaluate(id => ({
    token: window.sessionStorage.getItem('rider_social_account_session_v1'),
    draft: window.localStorage.getItem('@rider-comms/social-demo/v2/' + id),
  }), fakeAccount.riderId)).toEqual({ token: 'synthetic-stepup-token', draft: '{"profile":{},"garage":[]}' });
});

test('Social account deletion stops after one retry when the server challenges again', async ({ page }) => {
  const { seen, password, confirm } = await deletionStepUp(page, () => 200, true);
  await password.fill('synthetic-correct');
  await confirm.click();
  await expect(page.getByText(/Account deletion was not confirmed/)).toBeVisible();
  await expect(password).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Confirm permanent account deletion' })).toBeDisabled();
  expect(seen.map(([op]) => op)).toEqual(['delete', 'proof', 'delete']);
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_account_session_v1'))).toBe('synthetic-stepup-token');
});

test('sign-in stays top anchored while iPhone keyboard viewport changes', async ({ page }) => {
  await fakeBackend(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const form = page.locator('#social-auth-form');
  const loginScroll = page.locator('#social-auth-scroll');
  await expect(form).toBeVisible();
  const start = await form.boundingBox();
  const username = page.getByRole('textbox', { name: 'Username' });
  await username.focus();
  const inputSize = await username.evaluate(input => parseFloat(window.getComputedStyle(input).fontSize));
  expect(inputSize).toBeGreaterThanOrEqual(16);
  await page.setViewportSize({ width: 390, height: 545 });
  const focused = await form.boundingBox();
  expect(Math.abs((focused?.y ?? -100) - (start?.y ?? -200))).toBeLessThan(10);
  expect(await loginScroll.evaluate(scroll => scroll.scrollTop)).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const restored = await form.boundingBox();
  expect(Math.abs((restored?.y ?? -100) - (start?.y ?? -200))).toBeLessThan(10);
});

test('sign-in textboxes have no filled blue rectangle and keep a visible focus underline', async ({ page }) => {
  await fakeBackend(page);
  await page.goto('/');
  const field = page.getByTestId('auth-field-username');
  const input = field.locator('input');
  const look = await input.evaluate(node => {
    const own = window.getComputedStyle(node);
    const wrapper = window.getComputedStyle(node.parentElement);
    return {
      fill: own.backgroundColor,
      wrapperFill: wrapper.backgroundColor,
      topWidth: parseFloat(wrapper.borderTopWidth),
      bottomWidth: parseFloat(wrapper.borderBottomWidth),
    };
  });
  expect(['transparent', 'rgba(0, 0, 0, 0)']).toContain(look.fill);
  expect(['transparent', 'rgba(0, 0, 0, 0)']).toContain(look.wrapperFill);
  expect(look.topWidth).toBe(0);
  expect(look.bottomWidth).toBeGreaterThan(0);
  await input.focus();
  const focused = await input.evaluate(node => window.getComputedStyle(node).boxShadow);
  expect(focused).not.toBe('none');
});

test('login errors sit beside the affected input instead of shifting the page header', async ({ page }) => {
  await fakeBackend(page, { accountResult: 'invalid' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('auth-field-error-username')).toHaveText('Enter your Rider Comms username.');
  const username = page.getByRole('textbox', { name: 'Username' });
  await username.fill('sample-rider');
  await expect(page.getByTestId('auth-field-error-username')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('auth-field-error-password')).toHaveText('Enter your password.');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const message = page.getByTestId('auth-field-error-password');
  await expect(message).toHaveText('Username or password is incorrect.');
  const password = await page.getByTestId('auth-field-password').boundingBox();
  const feedback = await message.boundingBox();
  expect(feedback?.y ?? -1).toBeGreaterThan(password?.y ?? 10000);
  expect((feedback?.y ?? 10000) - ((password?.y ?? 0) + (password?.height ?? 0))).toBeLessThan(26);
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByRole('button', { name: 'Hide password' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(page.getByRole('button', { name: 'Show password' })).toBeVisible();
});

test('unavailable account service presents compact non-password error and stays on sign-in', async ({ page }) => {
  await page.route(origin + '/**', async route => route.abort('failed'));
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const error = page.getByTestId('auth-error');
  await expect(error).toContainText('Connection unavailable');
  await expect(error).toContainText('Rider Comms is unreachable');
  await expect(error).toContainText('web access enabled');
  await expect(page.getByTestId('auth-field-error-password')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
  const look = await error.evaluate(node => {
    const css = window.getComputedStyle(node);
    return { fill: css.backgroundColor, borderLeft: parseFloat(css.borderLeftWidth) };
  });
  expect(['transparent', 'rgba(0, 0, 0, 0)']).toContain(look.fill);
  expect(look.borderLeft).toBeGreaterThan(0);
  const injectedCss = await page.locator('#social-edge-to-edge').textContent();
  expect(injectedCss).toContain('input:-webkit-autofill');
  expect(injectedCss).toContain('-webkit-text-fill-color');
});

test('Social begins with Rider Comms sign-in and rejects invalid credentials', async ({ page }) => {
  await fakeBackend(page, { accountResult: 'invalid' });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Username or password is incorrect.')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
});
test('Settings clears device drafts without deleting the Rider Comms account', async ({ page }, testInfo) => {
  await fakeBackend(page);
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('checkbox', { name: 'I confirm I am at least 16' }).click();
  await page.getByRole('button', { name: 'Continue to Social' }).click();
  await page.getByRole('button', { name: 'Open profile' }).click();
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await expect(page.getByTestId('social-settings')).toBeVisible();
  const heading = page.getByText('Settings & privacy', { exact: true });
  await expect(heading).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to profile' })).toBeVisible();
  const position = await heading.boundingBox();
  expect(position?.y ?? -1).toBeGreaterThanOrEqual(46);
  expect(position?.y ?? 9999).toBeLessThan(245);
  await expect(page.getByRole('link', { name: 'Privacy policy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dismiss notice' })).toHaveCount(0);
  await mkdir('test-results/screenshots', { recursive: true });
  await page.screenshot({ path: 'test-results/screenshots/' +
    testInfo.project.name + '-settings-privacy.png' });
  await page.getByRole('button', { name: 'Clear local Social drafts' }).click();
  await expect(page.getByTestId('confirm-clear-social-drafts')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm clear local drafts' }).click();
  await expect(page.getByText('Drafts cleared.')).toBeVisible();
  await page.getByRole('button', { name: 'Back to profile' }).click();
  await expect(page.getByTestId('social-profile-summary')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Open profile' }).click();
  await expect(page.getByTestId('social-profile-summary')).toBeVisible();
});

test('shared-account login requires separate Social age acknowledgment and signs out', async ({ page }) => {
  await fakeBackend(page);
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to Social' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'I confirm I am at least 16' }).click();
  await page.getByRole('button', { name: 'Continue to Social' }).click();
  await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible();
  await page.getByRole('button', { name: 'Open profile' }).click();
  await expect(page.getByTestId('social-profile-summary').getByText('@sample-rider', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await expect(page.getByTestId('social-settings')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out of Social' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  const stored = await page.evaluate(() => window.sessionStorage.getItem('rider_social_account_session_v1'));
  expect(stored).toBeNull();
});
test('failed server logout clears the device session and explains how to revoke it', async ({ page }) => {
  await fakeBackend(page);
  // The most recently installed route overrides the normal successful logout.
  await page.route(origin + '/auth/logout', route => route.abort('failed'));
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('checkbox', { name: 'I confirm I am at least 16' }).click();
  await page.getByRole('button', { name: 'Continue to Social' }).click();
  await page.getByRole('button', { name: 'Open profile' }).click();
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await expect(page.getByTestId('social-settings')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out of Social' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByTestId('auth-error')).toContainText('Session safety');
  await expect(page.getByTestId('auth-error')).toContainText('Revoke the session from Rider Comms when connected');
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_account_session_v1'))).toBeNull();
});

test('a guest identity with null username is not accepted into Social', async ({ page }) => {
  await fakeBackend(page, { identity: { ...fakeAccount, username: null } });
  await page.addInitScript(() => window.sessionStorage.setItem('rider_social_account_session_v1', 'not-a-real-session'));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_account_session_v1'))).toBeNull();
});
test('transient restore failure offers Retry and preserves the valid device session', async ({ page }) => {
  await fakeBackend(page);
  let sessionChecks = 0;
  // Override just /auth/me, leaving the normal fixture for other requests.
  await page.route(origin + '/auth/me', async route => {
    sessionChecks += 1;
    if (sessionChecks === 1) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      status: 200, headers: cors, contentType: 'application/json',
      body: JSON.stringify(fakeAccount),
    });
  });
  await page.addInitScript(() => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-restore-token');
  });
  await page.goto('/');
  await expect(page.getByTestId('auth-error')).toContainText('Connection unavailable');
  await expect(page.getByRole('button', { name: 'Retry session check' })).toBeVisible();
  expect(await page.evaluate(() =>
    window.sessionStorage.getItem('rider_social_account_session_v1'))).toBe('synthetic-restore-token');

  await page.getByRole('button', { name: 'Retry session check' }).click();
  await expect(page.getByRole('button', { name: 'Continue to Social' })).toBeVisible();
  expect(sessionChecks).toBe(2);
  expect(await page.evaluate(() =>
    window.sessionStorage.getItem('rider_social_account_session_v1'))).toBe('synthetic-restore-token');
});

test('retry restores the same session-scoped age confirmation after a temporary outage', async ({ page }) => {
  await fakeBackend(page);
  let checks = 0;
  await page.route(origin + '/auth/me', async route => {
    checks += 1;
    if (checks === 1) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      status: 200, headers: cors, contentType: 'application/json',
      body: JSON.stringify(fakeAccount),
    });
  });
  await page.addInitScript((riderId) => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-restore-token');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, fakeAccount.riderId);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Retry session check' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry session check' }).click();
  await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to Social' })).toHaveCount(0);
  expect(checks).toBe(2);
});

test('server 401 during session restore clears local credential and shows sign-in', async ({ page }) => {
  await fakeBackend(page, { accountResult: 'expired' });
  await page.addInitScript((riderId) => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'not-a-real-session');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, fakeAccount.riderId);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_account_session_v1'))).toBeNull();
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_age_ack_v1'))).toBeNull();
});
test('signed-out restore drops old age acknowledgement and requires confirmation after a new login', async ({ page }) => {
  await fakeBackend(page);
  await page.addInitScript((riderId) => {
    if (window.sessionStorage.getItem('fixture_age_marker_seeded')) return;
    window.sessionStorage.setItem('fixture_age_marker_seeded', 'yes');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, fakeAccount.riderId);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_age_ack_v1'))).toBeNull();
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to Social' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Continue to Social' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
});
test('temporary restore outage preserves the marker until the server confirms expiry', async ({ page }) => {
  await fakeBackend(page, { accountResult: 'expired' });
  let checks = 0;
  await page.route(origin + '/auth/me', async route => {
    checks++;
    if (checks === 1) return route.abort('failed');
    return route.fallback();
  });
  await page.addInitScript((riderId) => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-expiring-session');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, fakeAccount.riderId);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Retry session check' })).toBeVisible();
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_age_ack_v1'))).toBe(fakeAccount.riderId);
  await page.getByRole('button', { name: 'Retry session check' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_account_session_v1'))).toBeNull();
  expect(await page.evaluate(() => window.sessionStorage.getItem('rider_social_age_ack_v1'))).toBeNull();
  expect(checks).toBe(2);
});
test('signup never submits without accepting Terms and Guidelines', async ({ page }) => {
  await fakeBackend(page);
  let signupRequests = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/auth/signup') signupRequests += 1; });
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Email' }).fill('example@invalid.test');
  await page.getByRole('textbox', { name: 'Password' }).fill(randomUUID());
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByText('Accept the Terms and Community Guidelines to continue.')).toBeVisible();
  expect(signupRequests).toBe(0);
  await page.getByRole('checkbox', { name: 'Accept Terms and Guidelines' }).click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to Social' })).toBeVisible();
  expect(signupRequests).toBe(1);
});

test('non-pilot cannot enter Social but can still manage and delete their account', async ({ page }) => {
  await fakeBackend(page, { pilotResult: 'denied' });
  await page.addInitScript(riderId => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-non-pilot');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, fakeAccount.riderId);
  await page.goto('/');
  await expect(page.getByText('Social is currently invite-only')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Account settings' }).click();
  await expect(page.getByRole('button', { name: 'Delete Rider Comms account' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to profile' }).click();
  await page.getByRole('button', { name: 'Sign out of Social' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});
test('Social bootstrap outage cannot reveal the feed or Create screen', async ({ page }) => {
  await fakeBackend(page, { pilotResult: 'unavailable' });
  await page.addInitScript(riderId => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-pilot-outage');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, fakeAccount.riderId);
  await page.goto('/');
  await expect(page.getByText('Social is temporarily unavailable')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry Social access check' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
});

test('policy links show a selectable URL when the external browser rejects them', async ({ page }) => {
  await fakeBackend(page, { identity: { ...fakeAccount, emailVerified: true } });
  await page.addInitScript(riderId => {
    // Only synthetic browser failure; never open a real account or external site.
    Object.defineProperty(window, 'open', {
      configurable: true,
      value: () => { throw new Error('External browser unavailable in test'); },
    });
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-policy-test');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, fakeAccount.riderId);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open profile' }).click();
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await page.getByRole('link', { name: 'Privacy policy' }).click();
  await expect(page.getByTestId('policy-link-fallback')).toBeVisible();
  await expect(page.getByText(/Couldn't open Privacy policy/)).toBeVisible();
  await expect(page.getByLabel('Policy website address')).toHaveText(
    'https://btslabs.co.uk/privacy/');
  await page.getByRole('button', { name: 'Dismiss policy link error' }).click();
  await expect(page.getByTestId('policy-link-fallback')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Terms of service' })).toBeVisible();
});

test('auth layout is responsive and retains keyboard-sized fields and accessible recovery', async ({ page }, testInfo) => {
  await fakeBackend(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.getByTestId('social-auth-hero')).toBeVisible();
  await expect(page.getByText('Share your ride photos and videos.', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible();
  expect(await page.locator('#social-auth-scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.getByRole('textbox', { name: 'Username' }).fill('sample_rider');
  await page.getByRole('textbox', { name: 'Username' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Password' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Password' }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Forgot password' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Email' }).fill('rider@example.invalid');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByTestId('auth-notice')).toContainText("If that email has an account");
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('textbox', { name: 'Password' })).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'Username' })).toHaveValue('sample_rider');
  await expect(page.getByRole('link', { name: 'Privacy policy' })).toBeVisible();
  await mkdir('test-results/screenshots', { recursive: true });
  await page.screenshot({ path: 'test-results/screenshots/' + testInfo.project.name + '-login-compact.png' });
  await page.setViewportSize({ width: 1200, height: 800 });
  // Device emulation can use a smaller layout viewport; only assert the split
  // when the actual CSS viewport meets the component's wide breakpoint. The
  // layout follows the window size on the next render, so measure until the
  // form has moved beside the picture rather than once, straight after the resize.
  if (await page.evaluate(() => window.innerWidth >= 900)) {
    await expect.poll(async () => {
      const hero = await page.getByTestId('social-auth-hero').boundingBox();
      const controls = await page.getByTestId('social-auth-controls').boundingBox();
      return controls.x - (hero.x + hero.width - 1);
    }).toBeGreaterThan(0);
  }
  await page.screenshot({ path: 'test-results/screenshots/' + testInfo.project.name + '-login-wide.png' });
});

test('pending login cannot switch modes or submit again', async ({ page }) => {
  await fakeBackend(page, { accountResult: 'invalid' });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let requests = 0;
  await page.route(origin + '/auth/login', async route => {
    requests++;
    await held;
    await route.fulfill({ status: 401, contentType: 'application/json', headers: cors,
      body: JSON.stringify({ error: 'invalid_credentials' }) });
  });
  try {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Username' }).fill('sample_rider');
    await page.getByRole('textbox', { name: 'Password' }).fill('synthetic-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Create account' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Forgot password' })).toBeDisabled();
    await expect(page.getByText('Signing in…')).toBeVisible();
    expect(requests).toBe(1);
  } finally { release(); }
  await expect(page.getByText('Username or password is incorrect.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
});
