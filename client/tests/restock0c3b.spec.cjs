const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

let buildDir;

test.beforeAll(() => {
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  buildDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-client-restock-0c3b-'));
  require('node:child_process').execFileSync(process.execPath, [viteBin, 'build', '--outDir', buildDir], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      VERCEL_ENV: 'production',
      REACT_APP_ANALYTICS_ENABLED: 'false',
      REACT_APP_META_PIXEL_ENABLED: 'false',
    },
    stdio: 'pipe',
  });
});

test.afterAll(() => {
  if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
});

const origin = 'https://www.evolexx.lk';
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.html': 'text/html' };

test('ProductDetail shows Notify Me When Available for OOS product, validates email, handles duplicates, and hides when in stock', async ({ page }) => {
  const oosProduct = {
    _id: '6975ca688bfcea629f5f52f4',
    name: 'OOS Smart Watch',
    slug: 'oos-smart-watch',
    category: 'Wearables',
    price: 15000,
    stock: 0,
    isActive: true,
    images: ['/logo192.png'],
    variations: [],
    reviews: [],
    details: { brand: 'EVOLEXX' },
    description: 'Smart watch',
  };
  const inStockProduct = {
    ...oosProduct,
    _id: '6975ca688bfcea629f5f52f5',
    name: 'In Stock Smart Watch',
    slug: 'in-stock-smart-watch',
    stock: 4,
  };

  let submitted = 0;

  await page.route(`${origin}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/api/products/p/oos-smart-watch') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(oosProduct) });
    }
    if (reqUrl.pathname === '/api/products/p/in-stock-smart-watch') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(inStockProduct) });
    }
    if (reqUrl.pathname === '/api/restock-requests' && route.request().method() === 'POST') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'You will be notified by email when this item is back in stock.',
          status: 'pending',
        }),
      });
    }
    if (reqUrl.pathname === '/api/users/me') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({}) });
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

  await page.goto(`${origin}/product/oos-smart-watch`);
  await expect(page.locator('[data-testid="pd-restock-form"]')).toBeVisible();

  // Invalid email client-side validation
  await page.locator('.pd-restock-input').fill('invalid-email');
  await page.locator('.pd-restock-btn').click();
  await expect(page.locator('[data-testid="pd-restock-feedback"]')).toContainText('valid email');

  // Valid guest submission -> generic confirmation, no Cancel Request button exposed
  await page.locator('.pd-restock-input').fill('guest@example.com');
  await page.locator('.pd-restock-btn').click();
  await expect(page.locator('[data-testid="pd-restock-feedback"]')).toContainText('notified by email');
  await expect(page.locator('[data-testid="pd-restock-cancel"]')).toHaveCount(0);

  // Duplicate submission returns same privacy-safe message
  await page.locator('.pd-restock-btn').click();
  await expect(page.locator('[data-testid="pd-restock-feedback"]')).toContainText('notified by email');

  // In-stock product must NOT show restock form
  await page.goto(`${origin}/product/in-stock-smart-watch`);
  await expect(page.locator('[data-testid="pd-restock-form"]')).toHaveCount(0);
});
