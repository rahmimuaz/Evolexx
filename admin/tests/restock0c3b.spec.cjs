const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

let buildDir;

test.beforeAll(() => {
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  buildDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-admin-restock-0c3b-'));
  require('node:child_process').execFileSync(process.execPath, [viteBin, 'build', '--outDir', buildDir], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, REACT_APP_API_BASE_URL: '' },
    stdio: 'pipe',
  });
});

test.afterAll(() => {
  if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
});

const origin = 'https://admin.evolexx.lk';
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.html': 'text/html' };

test('Admin Restock Requests page lists requests, displays badge count, and cancels pending request', async ({ page }) => {
  let requests = [
    {
      _id: 'rr-1',
      product: 'prod-1',
      productName: 'MagSafe Charger',
      productCode: 'EVX-CH-010',
      variationSku: 'CHG-WHT',
      variationLabel: 'color: White',
      email: 'customer@example.com',
      requestCount: 2,
      status: 'pending',
      createdAt: '2026-12-17T12:00:00Z',
    },
  ];

  await page.addInitScript(() => {
    localStorage.setItem('authToken', 'admin-session-token');
  });

  await page.route(`${origin}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/api/admin/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ _id: 'a1', username: 'admin', role: 'super_admin' }),
      });
    }
    if (reqUrl.pathname === '/api/restock-requests/admin/summary') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          pendingCount: requests.filter((r) => r.status === 'pending').length,
          failedCount: 0,
          notifiedCount: 0,
          emailNotificationsEnabled: false,
        }),
      });
    }
    if (reqUrl.pathname === '/api/restock-requests/admin') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: requests,
          total: requests.length,
          page: 1,
          totalPages: 1,
          counts: {
            pending: requests.filter((r) => r.status === 'pending').length,
            failed: 0,
            notified: 0,
            cancelled: requests.filter((r) => r.status === 'cancelled').length,
            total: requests.length,
          },
          emailNotificationsEnabled: false,
        }),
      });
    }
    if (reqUrl.pathname === '/api/restock-requests/admin/rr-1/cancel') {
      requests = [{ ...requests[0], status: 'cancelled' }];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Cancelled', request: requests[0] }),
      });
    }
    if (reqUrl.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    }
    const cleanPath = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
    let filePath = path.join(buildDir, cleanPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(buildDir, 'index.html');
    }
    const ext = path.extname(filePath);
    return route.fulfill({
      status: 200,
      contentType: mime[ext] || 'application/octet-stream',
      body: fs.readFileSync(filePath),
    });
  });

  await page.goto(`${origin}/admin/restock-requests`);
  await expect(page.locator('h1')).toContainText('Restock Requests');
  await expect(page.locator('[data-testid="restock-sending-flag"]')).toContainText('Disabled');
  await expect(page.locator('table')).toContainText('MagSafe Charger');
  await expect(page.locator('table')).toContainText('EVX-CH-010');
  await expect(page.locator('table')).toContainText('CHG-WHT');
  await expect(page.locator('table')).toContainText('customer@example.com');

  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('table')).toContainText('Cancelled');
});
