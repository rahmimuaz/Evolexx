const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

let buildDir;

test.beforeAll(() => {
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  buildDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-admin-cat-1c-'));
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

test('Admin Categories page renders tree, spec editor, delete warning, and desktop/mobile screenshots', async ({ page }) => {
  let categories = [
    {
      _id: 'cat-main-1',
      name: 'Audio',
      slug: 'audio',
      parent: null,
      level: 0,
      displayOrder: 1,
      isActive: true,
      productCount: 10,
      specTemplates: [],
    },
    {
      _id: 'cat-sub-1',
      name: 'Earbuds',
      slug: 'earbuds',
      parent: 'cat-main-1',
      level: 1,
      displayOrder: 1,
      isActive: true,
      productCount: 7,
      specTemplates: [{ key: 'noiseCancellation', label: 'Noise Cancellation', type: 'select', options: ['Active', 'None'], filterable: true }],
    },
  ];

  await page.addInitScript(() => {
    localStorage.setItem('authToken', 'admin-session-token');
  });

  await page.route(`${origin}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/api/admin/me') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ _id: 'a1', username: 'admin', role: 'super_admin' }) });
    }
    if (reqUrl.pathname === '/api/categories/admin' && route.request().method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(categories) });
    }
    if (reqUrl.pathname === '/api/categories/admin' && route.request().method() === 'POST') {
      const body = JSON.parse(route.request().postData() || '{}');
      const created = { _id: 'cat-new', ...body, level: body.parent ? 1 : 0, productCount: 0 };
      categories = [...categories, created];
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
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
    return route.fulfill({ status: 200, contentType: mime[ext] || 'application/octet-stream', body: fs.readFileSync(filePath) });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${origin}/admin/categories`);
  await expect(page.locator('h1')).toContainText('Categories');
  await expect(page.locator('table')).toContainText('Audio');
  await expect(page.locator('table')).toContainText('Earbuds');

  await page.screenshot({ path: '/Users/rahmimuaz/.gemini/antigravity/brain/a587e973-e8c1-4643-a22f-1a6e05a09925/admin_categories_desktop.png', fullPage: true });

  // Delete warning on referenced category
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.locator('.modal-card')).toContainText('Deletion is blocked');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Add category modal with spec template
  await page.getByRole('button', { name: '+ Add Main Category' }).click();
  await page.locator('.modal-card input[type="text"]').first().fill('Wearables');
  await page.getByRole('button', { name: '+ Add Spec Field' }).click();
  await page.getByRole('button', { name: 'Save Category' }).click();
  await expect(page.locator('table')).toContainText('Wearables');

  // Mobile screenshot
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '/Users/rahmimuaz/.gemini/antigravity/brain/a587e973-e8c1-4643-a22f-1a6e05a09925/admin_categories_mobile.png', fullPage: true });
});
