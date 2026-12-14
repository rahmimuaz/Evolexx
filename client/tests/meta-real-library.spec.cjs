const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const fbeventsPath = process.env.META_FBEVENTS_PATH || '/tmp/fbevents.js';
const hasFbevents = fs.existsSync(fbeventsPath);
const fbeventsCode = hasFbevents ? fs.readFileSync(fbeventsPath, 'utf8') : '';
const fbeventsVersion = (fbeventsCode.match(/2\.9\.\d+/) || ['unknown'])[0];

const origin = 'https://www.evolexx.lk';
const headers = Object.fromEntries(
  require('../vercel.json').headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]),
);
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.html': 'text/html' };

let buildDir;
test.beforeAll(() => {
  if (!hasFbevents) return;
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  buildDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-meta-real-'));
  require('node:child_process').execFileSync(process.execPath, [viteBin, 'build', '--outDir', buildDir], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      VERCEL_ENV: 'production',
      REACT_APP_ANALYTICS_ENABLED: 'true',
      REACT_APP_GA_MEASUREMENT_ID: 'G-N5KYTFYYG9',
      REACT_APP_CLOUDFLARE_WEB_ANALYTICS_TOKEN: 'a'.repeat(32),
      REACT_APP_META_PIXEL_ID: '2708545502919190',
      REACT_APP_META_PIXEL_ENABLED: 'true',
    },
    stdio: 'pipe',
  });
});

test.afterAll(() => {
  if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
});

const makeProduct = (idx = 0) => ({
  _id: `6975ca688bfcea629f5f52${String(idx).padStart(2, '0')}`,
  name: `Fixture phone ${idx}`,
  slug: idx === 0 ? 'fixture-phone' : `fixture-phone-${idx}`,
  category: 'Electronics',
  price: 1000,
  stock: 10,
  images: ['/logo192.png'],
  reviews: [],
  details: { brand: 'Apple' },
  description: 'Fixture description',
  variations: [],
});

async function setupRealHarness(page, options = {}) {
  const itemCount = options.itemCount || 1;
  const orderId = options.orderId || '6975ca688bfcea629f5f52f5';
  const items = Array.from({ length: itemCount }, (_, i) => makeProduct(i));
  const cart = items.map((product, i) => ({
    _id: `6975ca688bfcea629f5f51${String(i).padStart(2, '0')}`,
    product,
    quantity: 1,
  }));
  const user = { _id: '6975ca688bfcea629f5f52f1', name: 'Private Shopper', email: 'private@example.com', token: 'user-session' };
  const state = {
    fbeventsRequests: 0,
    configRequests: [],
    trRequests: [],
    errors: [],
    order: {
      _id: orderId,
      orderNumber: 'OID-REAL-HARNESS',
      createdAt: new Date().toISOString(),
      orderItems: items.map(product => ({ product, name: product.name, quantity: 1, price: 1000 })),
      totalPrice: itemCount * 1000,
      paymentMethod: 'cod',
      shippingAddress: { fullName: 'Private Shopper' },
      status: 'pending',
    },
  };

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', e => {
      window.__cspViolations.push({ directive: e.violatedDirective, blockedURI: e.blockedURI });
    });
  });
  page.on('pageerror', err => state.errors.push(err.message));

  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname === 'connect.facebook.net') {
      if (url.pathname === '/en_US/fbevents.js') {
        state.fbeventsRequests += 1;
        if (options.delayFbevents) await options.delayFbevents();
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: fbeventsCode });
      }
      if (url.pathname.startsWith('/signals/config/')) {
        state.configRequests.push(req.url());
        return route.fulfill({
          status: 200,
          contentType: 'application/javascript',
          body: 'fbq.registerPlugin("config2708545502919190", { __fbEventsPlugin: 1, plugin: function(fbq, instance) { instance.configLoaded("2708545502919190"); } });',
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    }
    if (url.hostname === 'www.facebook.com') {
      state.trRequests.push({
        method: req.method(),
        resourceType: req.resourceType(),
        urlLen: req.url().length,
        ev: url.searchParams.get('ev'),
        eid: url.searchParams.get('eid'),
        dl: url.searchParams.get('dl'),
        value: url.searchParams.get('cd[value]'),
        currency: url.searchParams.get('cd[currency]'),
        numItems: url.searchParams.get('cd[num_items]'),
        contentIds: url.searchParams.get('cd[content_ids]'),
        contents: url.searchParams.get('cd[contents]'),
      });
      return route.fulfill({
        status: 200,
        contentType: 'image/gif',
        body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
      });
    }
    if (url.hostname === 'www.googletagmanager.com' || url.hostname === 'static.cloudflareinsights.com') {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    }
    if (url.hostname !== 'www.evolexx.lk') return route.abort();

    const p = url.pathname;
    if (p.startsWith('/api/')) {
      if (p.endsWith('/me')) return route.fulfill({ status: options.loggedIn ? 200 : 401, json: options.loggedIn ? user : { message: 'Sign in' } });
      if (p.endsWith('/hero-video')) return route.fulfill({ status: 200, json: { enabled: false } });
      if (p === '/api/users/cart') return route.fulfill({ status: 200, json: cart });
      if (p === '/api/orders' && req.method() === 'POST') return route.fulfill({ status: 201, json: state.order });
      if (p.startsWith('/api/orders/')) return route.fulfill({ status: 200, json: state.order });
      if (p.includes('/products/p/')) return route.fulfill({ status: 200, json: items[0] });
      if (p.startsWith('/api/products')) return route.fulfill({ status: 200, json: items });
      return route.fulfill({ status: 200, json: [] });
    }

    let filename = path.join(buildDir, p === '/' ? 'index.html' : p);
    if (!filename.startsWith(buildDir + path.sep)) return route.abort();
    if (!fs.existsSync(filename) || fs.statSync(filename).isDirectory()) filename = path.join(buildDir, 'index.html');
    return route.fulfill({
      status: 200,
      body: fs.readFileSync(filename),
      contentType: mime[path.extname(filename)] || 'application/octet-stream',
      headers: filename.endsWith('index.html') ? headers : {},
    });
  });
  return state;
}

async function openPreferences(page) {
  const dialog = page.getByRole('dialog', { name: 'Cookie & privacy preferences' });
  if (!(await dialog.isVisible())) {
    await page.getByRole('button', { name: 'Cookie settings', exact: true }).click();
  }
  return dialog;
}

async function setMarketing(page, enabled) {
  await openPreferences(page);
  const sw = page.getByTestId('marketing-toggle');
  const checked = (await sw.getAttribute('aria-checked')) === 'true';
  if (checked !== enabled) await sw.click();
  await page.getByTestId('save-cookie-preferences').click();
}

async function acceptMarketing(page) {
  await setMarketing(page, true);
}

async function withdrawMarketing(page) {
  await setMarketing(page, false);
}

async function navigate(page, route) {
  await page.evaluate(p => {
    history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, route);
}

test(`real fbevents.js (${fbeventsVersion}): initializes Pixel 2708545502919190 without queue deadlock, transmits PageView & ViewContent, and guards private routes`, async ({ page, context }) => {
  test.skip(!hasFbevents, `Real fbevents.js not found at ${fbeventsPath}`);
  const state = await setupRealHarness(page, { loggedIn: true });

  await page.goto(`${origin}/`);
  await expect(page.getByRole('button', { name: 'Cookie settings', exact: true })).toBeVisible();
  expect(state.fbeventsRequests).toBe(0);
  expect(state.configRequests).toEqual([]);
  expect(state.trRequests).toEqual([]);
  expect(await page.evaluate(() => typeof window.fbq)).toBe('undefined');
  expect((await context.cookies(origin)).filter(c => c.name === '_fbp' || c.name === '_fbc')).toHaveLength(0);

  await acceptMarketing(page);
  await expect.poll(() => state.trRequests.filter(r => r.ev === 'PageView').length).toBe(1);
  expect(state.configRequests.some(u => u.includes('/signals/config/2708545502919190'))).toBe(true);

  const runtime = await page.evaluate(() => ({
    version: window.fbq?.version,
    disablePushState: window.fbq?.disablePushState,
    allowDuplicatePageViews: window.fbq?.allowDuplicatePageViews,
    hasCallMethod: typeof window.fbq?.callMethod === 'function',
    queueLen: window.fbq?.queue?.length,
    isLocked: window.fbq?.instance?.locks?.isLocked?.(),
    pixels: window.fbq?.getState?.()?.pixels?.map(p => p.id),
    autoSetup: window.fbq?.instance?.optIns?._opts?.AutomaticSetup,
    csp: window.__cspViolations,
  }));
  expect(runtime.hasCallMethod).toBe(true);
  expect(runtime.disablePushState).toBe(true);
  expect(runtime.allowDuplicatePageViews).toBe(true);
  expect(runtime.queueLen).toBe(0);
  expect(runtime.isLocked).toBe(false);
  expect(runtime.pixels).toEqual(['2708545502919190']);
  expect(runtime.autoSetup?.['2708545502919190']).toBe(false);
  expect(runtime.csp).toEqual([]);

  await navigate(page, '/product/fixture-phone');
  await expect.poll(() => state.trRequests.filter(r => r.ev === 'PageView').length).toBe(2);
  await expect.poll(() => state.trRequests.filter(r => r.ev === 'ViewContent').length).toBe(1);
  const viewEvent = state.trRequests.find(r => r.ev === 'ViewContent');
  expect(viewEvent.method).toBe('GET');
  expect(viewEvent.currency).toBe('LKR');
  expect(viewEvent.value).toBe('1000');

  await navigate(page, '/order/6975ca688bfcea629f5f52f5');
  await expect.poll(() => page.evaluate(() => window.fbq?.instance?.locks?.isConsentLocked?.())).toBe(true);
  expect(state.trRequests.some(r => (r.dl || '').includes('/order/'))).toBe(false);

  await navigate(page, '/');
  await expect.poll(() => state.trRequests.filter(r => r.ev === 'PageView').length).toBe(3);
  expect(await page.evaluate(() => window.fbq?.instance?.locks?.isLocked?.())).toBe(false);
  expect(await page.evaluate(() => window.fbq?.queue?.length)).toBe(0);
  expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
  expect(state.errors).toEqual([]);
});

test(`real fbevents.js (${fbeventsVersion}): delayed script withdrawal leaves zero pixels, zero config/tracking hits, and zero cookies`, async ({ page, context }) => {
  test.skip(!hasFbevents, `Real fbevents.js not found at ${fbeventsPath}`);
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const state = await setupRealHarness(page, { delayFbevents: () => delayed });

  await page.goto(`${origin}/`);
  await acceptMarketing(page);
  await expect.poll(() => state.fbeventsRequests).toBe(1);

  await withdrawMarketing(page);
  release();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(300);

  expect(state.configRequests).toEqual([]);
  expect(state.trRequests).toEqual([]);
  expect(await page.evaluate(() => window.fbq?.getState?.()?.pixels || [])).toEqual([]);
  expect((await context.cookies(origin)).filter(c => c.name === '_fbp' || c.name === '_fbc')).toHaveLength(0);
  expect(state.errors).toEqual([]);
});

for (const [label, itemCount, expectIds, orderId] of [
  ['20-item tier-2 order', 20, true, '6975ca688bfcea629f5f52e1'],
  ['45-item tier-3 order', 45, false, '6975ca688bfcea629f5f52e2'],
]) {
  test(`real fbevents.js (${fbeventsVersion}): ${label} stays on GET /tr/ under existing CSP with accurate order value and eventID`, async ({ page }) => {
    test.skip(!hasFbevents, `Real fbevents.js not found at ${fbeventsPath}`);
    const state = await setupRealHarness(page, { loggedIn: true, itemCount, orderId });

    await page.goto(`${origin}/checkout`);
    await acceptMarketing(page);
    await expect.poll(() => state.trRequests.filter(r => r.ev === 'PageView').length).toBe(1);

    for (const [id, value] of Object.entries({
      fullName: 'Private Shopper',
      email: 'private@example.com',
      phone: '0771234567',
      address: 'Private Street',
      city: 'Colombo',
      postalCode: '00100',
    })) {
      await page.locator(`#${id}`).fill(value);
    }
    await page.getByRole('button', { name: 'Place Order', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/order/${orderId}`));

    await expect.poll(() => state.trRequests.filter(r => r.ev === 'Purchase').length).toBe(1);
    const purchase = state.trRequests.find(r => r.ev === 'Purchase');
    expect(purchase.method).toBe('GET');
    expect(purchase.resourceType).toBe('image');
    expect(purchase.urlLen).toBeLessThan(2048);
    expect(purchase.currency).toBe('LKR');
    expect(purchase.value).toBe(String(itemCount * 1000));
    expect(purchase.numItems).toBe(String(itemCount));
    expect(purchase.eid).toBe(`purchase_${orderId}`);
    expect(purchase.contents).toBeNull();
    if (expectIds) expect(JSON.parse(purchase.contentIds)).toHaveLength(itemCount);
    else expect(purchase.contentIds).toBeNull();

    expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
    expect(state.errors).toEqual([]);
  });
}
