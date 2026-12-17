const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

let buildDir;

test.beforeAll(() => {
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  buildDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-cat-1e-'));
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

test('CategoryPage renders dynamic categories, breadcrumbs, URL-synced filters, and mobile/desktop views', async ({ page }) => {
  const categoryTree = [
    {
      _id: 'm-audio',
      name: 'Audio',
      slug: 'audio',
      level: 0,
      productCount: 2,
      subcategories: [
        { _id: 's-earbuds', name: 'Earbuds', slug: 'earbuds', parent: 'm-audio', level: 1, productCount: 1 },
        { _id: 's-headphones', name: 'Headphones', slug: 'headphones', parent: 'm-audio', level: 1, productCount: 1 },
      ],
    },
  ];

  const earbudsMeta = {
    _id: 's-earbuds',
    name: 'Earbuds',
    slug: 'earbuds',
    parent: 'm-audio',
    level: 1,
    subcategories: [],
    specTemplates: [
      { key: 'noiseCancellation', label: 'Noise Cancellation', type: 'select', options: ['Active', 'None'], filterable: true },
    ],
  };

  const audioMeta = {
    _id: 'm-audio',
    name: 'Audio',
    slug: 'audio',
    parent: null,
    level: 0,
    subcategories: categoryTree[0].subcategories,
    specTemplates: [
      { key: 'noiseCancellation', label: 'Noise Cancellation', type: 'select', options: ['Active', 'None'], filterable: true },
    ],
  };

  const audioProducts = [
    {
      _id: 'p1',
      name: 'Anker Soundcore R50i NC',
      slug: 'anker-r50i-nc',
      brand: 'Anker',
      condition: 'new',
      compatibility: ['iOS', 'Android'],
      connectorTypes: ['USB-C'],
      specifications: { noiseCancellation: 'Active' },
      price: 9500,
      stock: 5,
      images: ['/logo192.png'],
      variations: [],
    },
    {
      _id: 'p2',
      name: 'Baseus Bowie Buds',
      slug: 'baseus-bowie',
      brand: 'Baseus',
      condition: 'new',
      compatibility: ['Android'],
      connectorTypes: ['USB-C'],
      specifications: { noiseCancellation: 'None' },
      price: 6000,
      stock: 0,
      images: ['/logo192.png'],
      variations: [],
    },
  ];

  await page.route(`${origin}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/api/categories') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(categoryTree) });
    }
    if (reqUrl.pathname === '/api/categories/audio') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(audioMeta) });
    }
    if (reqUrl.pathname === '/api/categories/earbuds') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(earbudsMeta) });
    }
    if (reqUrl.pathname === '/api/products/category/audio') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(audioProducts) });
    }
    if (reqUrl.pathname === '/api/products/category/earbuds') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([audioProducts[0]]) });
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
    return route.fulfill({ status: 200, contentType: mime[ext] || 'application/octet-stream', body: fs.readFileSync(filePath) });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${origin}/category/audio`);
  await expect(page.locator('[data-testid="category-nav-pills"]')).toContainText('Audio (2)');
  await expect(page.locator('[data-testid="subcategory-nav-pills"]')).toContainText('Earbuds');
  await expect(page.locator('[data-testid="category-product-count"]')).toContainText('2 products found');

  // Open filters and filter by Brand = Anker
  await page.locator('[data-testid="category-filter-toggle"]').click();
  await page.locator('.brand-select-dropdown').selectOption('Anker');
  await expect(page).toHaveURL(/brand=Anker/);
  await expect(page.locator('[data-testid="category-product-count"]')).toContainText('1 product found');
  await expect(page.locator('[data-testid="active-filter-chips"]')).toContainText('Brand: Anker');

  await page.screenshot({ path: '/Users/rahmimuaz/.gemini/antigravity/brain/a587e973-e8c1-4643-a22f-1a6e05a09925/client_category_desktop.png', fullPage: true });

  // Reset filters
  await page.locator('[data-testid="reset-filters-btn"]').click();
  await expect(page.locator('[data-testid="category-product-count"]')).toContainText('2 products found');

  // Navigate to subcategory Earbuds -> verify breadcrumb Home / Audio / Earbuds
  await page.locator('[data-testid="subcategory-nav-pills"] a', { hasText: 'Earbuds' }).click();
  await expect(page.locator('[data-testid="category-breadcrumb"]')).toContainText('Home/Audio/Earbuds');

  // Mobile check
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  expect(overflow).toBe(false);
  await page.screenshot({ path: '/Users/rahmimuaz/.gemini/antigravity/brain/a587e973-e8c1-4643-a22f-1a6e05a09925/client_category_mobile.png', fullPage: true });
});
