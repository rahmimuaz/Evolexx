const { test, expect } = require('@playwright/test');
test('admin login requires an email code before dashboard access', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    let status = 200, json = [];
    if (path.endsWith('/verify-token')) { status = 401; json = {}; }
    if (path.endsWith('/login')) {
      const body = route.request().postDataJSON();
      json = body.code === '123456' ? { token: 'admin-session', user: { role: 'super_admin' } } : { requiresOtp: true, challengeId: '123456789012345678901234' };
    }
    return route.fulfill({ status, json });
  });
  await page.goto('/login');
  await page.locator('#email').fill('owner@example.com'); await page.locator('#password').fill('test-password-long');
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('#otp')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('authToken'))).toBeNull();
  await page.locator('#otp').fill('123456'); await page.locator('form button[type=submit]').click();
  await expect(page).toHaveURL('http://localhost:4174/');
  expect(await page.evaluate(() => localStorage.getItem('authToken'))).toBe('admin-session');
  await expect(page.getByText('Dashboard', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
