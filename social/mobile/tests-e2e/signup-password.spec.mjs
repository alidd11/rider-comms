import { test, expect } from '@playwright/test';
import { NEW_ACCOUNT_PASSWORD_MESSAGE, NEW_ACCOUNT_PASSWORD_MIN_LENGTH } from '../../../shared/src/accountPassword.ts';

test('Social validates a new account password, but forwards an existing one unchanged', async ({ page }) => {
  const signups = [];
  const logins = [];
  await page.route(/\/auth\/(signup|login)$/, async route => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'POST,OPTIONS',
    };
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const captured = request.url().endsWith('/signup') ? signups : logins;
    captured.push(request.postDataJSON().password);
    return route.fulfill({ status: 401, headers, json: { error: 'invalid_credentials' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await page.getByRole('textbox', { name: 'Email' }).fill('sample@example.test');
  const password = page.getByLabel('Password', { exact: true });
  await expect(page.getByText(NEW_ACCOUNT_PASSWORD_MESSAGE, { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Accept Terms and Guidelines' }).click();
  for (const invalid of ['abcdefgh', 'a'.repeat(128) + '!']) {
    await password.fill(invalid);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByTestId('auth-field-error-password')).toHaveText(NEW_ACCOUNT_PASSWORD_MESSAGE);
    await expect(password).toBeFocused();
    expect(signups).toEqual([]);
  }
  const valid = 'a'.repeat(NEW_ACCOUNT_PASSWORD_MIN_LENGTH - 1) + '!';
  await password.fill(valid);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect.poll(() => signups).toEqual([valid]);

  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByText(NEW_ACCOUNT_PASSWORD_MESSAGE, { exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Username' }).fill('sample-rider');
  await password.fill('abcdefgh');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect.poll(() => logins).toEqual(['abcdefgh']);
});
