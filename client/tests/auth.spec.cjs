const { test, expect } = require('@playwright/test');
test('customer login completes email verification without persisting a bearer credential', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('https://accounts.google.com/**', route => route.abort());
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    let status = 200, json = [];
    if (path.endsWith('/me')) { status = 401; json = { message: 'Sign in' }; }
    if (path.endsWith('/login')) json = { requiresVerification: true, challengeId: '123456789012345678901234' };
    if (path.endsWith('/verify-email')) { expect(route.request().postDataJSON().code).toBe('123456'); json = { _id: 'user', name: 'Shopper', email: 'shopper@example.com', token: 'user-session' }; }
    if (path.endsWith('/hero-video')) json = { enabled: false };
    return route.fulfill({ status, json });
  });
  await page.goto('/login');
  await page.locator('form #email').fill('shopper@example.com');
  await page.locator('form #password').fill('test-password-long');
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('#verification-code')).toBeVisible();
  await page.locator('#verification-code').fill('123456');
  await page.locator('form button[type=submit]').click();
  await expect(page).toHaveURL('http://localhost:4173/');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('userInfo')).token)).toBe('user-session');
  expect(errors).toEqual([]);
});
test('registration presents verification and rejects a short password', async ({ page }) => {
  await page.route('https://accounts.google.com/**', route => route.abort());
  await page.route('**/api/**', route => route.fulfill({ status: route.request().url().endsWith('/me') ? 401 : 200, json: route.request().method() === 'POST' ? { requiresVerification: true, challengeId: '123456789012345678901234' } : [] }));
  await page.goto('/register');
  await page.locator('form #name').fill('Shopper'); await page.locator('form #email').fill('shopper@example.com');
  await page.locator('form #password').fill('short'); await page.locator('form #confirmPassword').fill('short');
  await page.locator('form button[type=submit]').click();
  await expect(page.getByText('Password must contain 12–72 characters')).toBeVisible();
  await page.locator('form #password').fill('test-password-long'); await page.locator('form #confirmPassword').fill('test-password-long');
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('#verification-code')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('userInfo'))).toBeNull();
});
test('tokenized invoice loads and exports a PDF using the updated PDF libraries', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('/local-sales/')) {
      expect(url.searchParams.get('token')).toBe('share-token');
      return route.fulfill({ json: { _id: 'invoice', invoiceNumber: 'INV-TEST', customerName: 'Shopper', saleDate: '2026-12-03', paymentMethod: 'cash', items: [{ productName: 'Phone', quantity: 1, unitPrice: 100, totalPrice: 100 }], subtotal: 100, tax: 0, discount: 0, totalAmount: 100 } });
    }
    return route.fulfill({ status: url.pathname.endsWith('/me') ? 401 : 200, json: [] });
  });
  await page.goto('/invoice/invoice?token=share-token');
  await expect(page.getByText('Invoice #: INV-TEST')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /download/i }).click();
  expect((await download).suggestedFilename()).toBe('Invoice_INV-TEST.pdf');
  expect(errors).toEqual([]);
});
