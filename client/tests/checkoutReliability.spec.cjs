const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

let buildDir;

test.beforeAll(() => {
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolexx-checkout-0a-'));
  require('node:child_process').execFileSync(
    process.execPath,
    [viteBin, 'build', '--outDir', buildDir],
    {
      cwd: path.resolve(__dirname, '..'),
      env: {
        ...process.env,
        VERCEL_ENV: 'production',
        REACT_APP_ANALYTICS_ENABLED: 'true',
        REACT_APP_GA_MEASUREMENT_ID: 'G-N5KYTFYYG9',
        REACT_APP_CLOUDFLARE_WEB_ANALYTICS_TOKEN: 'a'.repeat(32),
        REACT_APP_META_PIXEL_ID: '2708545502919190',
        REACT_APP_META_PIXEL_ENABLED: 'true',
        REACT_APP_META_PIXEL_CONSENT_MODE: 'opt-out',
        REACT_APP_META_CAPI_ENABLED: 'true',
      },
      stdio: 'pipe',
    }
  );
});

test.afterAll(() => {
  if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
});

const origin = 'https://www.evolexx.lk';
const product = {
  _id: '6975ca688bfcea629f5f52f4',
  name: 'Fixture Phone 0A',
  slug: 'fixture-phone-0a',
  category: 'Mobile Phone',
  price: 1000,
  stock: 5,
  images: ['/logo192.png'],
  reviews: [],
  details: { brand: 'Apple' },
  description: 'Fixture description',
  variations: [],
};
// Deliberately omit `token` to prove cookie-only session compatibility
const cookieOnlyUser = {
  _id: '6975ca688bfcea629f5f52f1',
  name: 'Private Shopper',
  email: 'private@example.com',
};
const mime = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.html': 'text/html',
};
const headers = Object.fromEntries(
  require('../vercel.json').headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value])
);

const metaMockScript = `(() => {
  if (!window.fbq) return;
  let locked = false;
  const exec = (a) => {
    const args = Array.from(a);
    if (args[0] === 'consent') {
      if (args[1] === 'revoke') { locked = true; return; }
      if (args[1] === 'grant') { locked = false; drain(); return; }
    }
    if (locked) { window.fbq.queue.push(a); return; }
    window.__recordMeta(args);
  };
  const drain = () => { while (window.fbq.queue && window.fbq.queue.length && !locked) exec(window.fbq.queue.shift()); };
  window.fbq.callMethod = (...args) => exec(args);
  drain();
})();`;

async function setup(page, options = {}) {
  const state = {
    hits: [],
    metaHits: [],
    errors: [],
    orderRequests: [],
    uploadRequests: 0,
    cart: [{ _id: '6975ca688bfcea629f5f52f2', product, quantity: 1 }],
    orderResponseQueue: [],
    idempotencyLookupResponses: [],
    currentUser: cookieOnlyUser,
    expireSessionOnOrder: false,
    shipmentOrder: {
      _id: '6975ca688bfcea629f5f52f6',
      orderNumber: 'OID-SHIP-0A',
      status: 'accepted',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      customerName: 'Private Shopper',
      email: 'private@example.com',
      mobileNumber: '0771234567',
      address: '100 Main St',
      city: 'Colombo',
      postalCode: '00100',
      totalPrice: 1000,
      createdAt: new Date().toISOString(),
      orderItems: [{ product: product._id, name: product.name, quantity: 1, price: 1000 }],
    },
    ...options,
  };

  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  await page.exposeFunction('__recordAnalytics', command => state.hits.push(command));
  await page.exposeFunction('__recordMeta', command => state.metaHits.push(command));
  page.on('pageerror', err => state.errors.push(err.message));

  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());

    if (url.hostname === 'www.googletagmanager.com') {
      return route.fulfill({
        contentType: 'application/javascript',
        body: `(() => { const rec = c => { const a = Array.from(c); if (a[0] === 'event') window.__recordAnalytics(a); }; const q = window.dataLayer; q.forEach(rec); const p = q.push.bind(q); q.push = function(c) { rec(c); return p(c); }; })();`,
      });
    }
    if (url.hostname === 'connect.facebook.net') {
      return route.fulfill({ contentType: 'application/javascript', body: metaMockScript });
    }
    if (url.hostname === 'www.facebook.com' || url.hostname === 'static.cloudflareinsights.com') {
      return route.fulfill({ status: 204, body: '' });
    }
    if (url.hostname !== 'www.evolexx.lk') return route.abort();

    const p = url.pathname;
    if (p.startsWith('/api/')) {
      if (p === '/api/users/me') {
        return route.fulfill({ status: 200, json: state.currentUser });
      }
      if (p === '/api/users/logout' && req.method() === 'POST') {
        state.currentUser = null;
        return route.fulfill({ status: 200, json: { message: 'Logged out.' } });
      }
      if (p === '/api/users/cart') {
        if (req.method() === 'DELETE') state.cart = [];
        return route.fulfill({ status: 200, json: state.cart });
      }
      if (p === '/api/upload/bank-transfer-proof' && req.method() === 'POST') {
        state.uploadRequests += 1;
        if (state.uploadDelayMs) await new Promise(r => setTimeout(r, state.uploadDelayMs));
        return route.fulfill({
          status: 201,
          json: {
            fileUrl: '6975ca688bfcea629f5f52f8',
            proofId: '6975ca688bfcea629f5f52f8',
            fileName: 'receipt.png',
          },
        });
      }
      if (p === '/api/orders' && req.method() === 'POST') {
        if (state.orderDelayMs) await new Promise(r => setTimeout(r, state.orderDelayMs));
        const body = req.postDataJSON();
        const idemKey = req.headers()['idempotency-key'] || null;
        state.orderRequests.push({ key: idemKey, body });

        if (state.expireSessionOnOrder) {
          return route.fulfill({ status: 401, json: { message: 'Session expired' } });
        }

        const nextSpec = state.orderResponseQueue.shift();
        const orderDoc = {
          _id: '6975ca688bfcea629f5f52f5',
          orderNumber: 'OID-0A-001',
          createdAt: new Date().toISOString(),
          orderItems: [{ product, name: product.name, quantity: 1, price: 1000 }],
          totalPrice: 1000,
          paymentMethod: body.paymentMethod,
          shippingAddress: body.shippingAddress,
          status: 'pending',
        };
        if (nextSpec?.commitOnServer) {
          state.savedOrder = orderDoc;
          if (idemKey) {
            state.committedByKey = state.committedByKey || {};
            state.committedByKey[idemKey] = orderDoc;
          }
          if (nextSpec.nextCart !== undefined) {
            state.cart = nextSpec.nextCart;
          }
        } else {
          state.savedOrder = orderDoc;
        }

        if (nextSpec) {
          return route.fulfill({
            status: nextSpec.status,
            headers: nextSpec.headers || {},
            json: nextSpec.status < 300 ? orderDoc : { message: nextSpec.message || 'Temporary failure' },
          });
        }
        return route.fulfill({ status: 201, json: orderDoc });
      }
      if (p.startsWith('/api/orders/idempotency/')) {
        const key = decodeURIComponent(p.split('/').pop() || '');
        const queued = state.idempotencyLookupResponses.shift();
        if (queued) {
          return route.fulfill({ status: queued.status, json: queued.body });
        }
        const committed = state.committedByKey?.[key];
        if (committed) {
          return route.fulfill({
            status: 200,
            headers: { 'x-idempotent-replayed': 'true' },
            json: { status: 'completed', order: committed },
          });
        }
        return route.fulfill({
          status: 404,
          json: { status: 'not_found', message: 'No matching checkout attempt found.' },
        });
      }
      if (p.startsWith('/api/orders/')) {
        return route.fulfill({ status: 200, json: state.savedOrder || { _id: '6975ca688bfcea629f5f52f5', orderNumber: 'OID-0A-001', shippingAddress: {}, orderItems: [] } });
      }
      if (p.startsWith('/api/tobeshipped/order/')) {
        return route.fulfill({ status: 200, json: state.shipmentOrder });
      }
      if (p === '/api/orders/myorders' || p === '/api/tobeshipped/myorders' || p === '/api/returns/my') {
        return route.fulfill({ status: 200, json: [] });
      }
      return route.fulfill({ status: 200, json: [] });
    }

    let filename = path.join(buildDir, p === '/' ? 'index.html' : p);
    if (!filename.startsWith(buildDir + path.sep)) return route.abort();
    if (!fs.existsSync(filename) || fs.statSync(filename).isDirectory()) {
      filename = path.join(buildDir, 'index.html');
    }
    return route.fulfill({
      status: 200,
      body: fs.readFileSync(filename),
      contentType: mime[path.extname(filename)] || 'application/octet-stream',
      headers: filename.endsWith('index.html') ? headers : {},
    });
  });

  return state;
}

async function fillShipping(page) {
  for (const [id, value] of Object.entries({
    fullName: 'Private Shopper',
    email: 'private@example.com',
    phone: '0771234567',
    address: 'Private Street 1',
    city: 'Colombo',
    postalCode: '00100',
  })) {
    await page.locator(`#${id}`).fill(value);
  }
}

const gaEvents = (state, name) => state.hits.filter(x => x[1] === name);
const metaEvents = (state, name) => state.metaHits.filter(x => x[0] === 'track' && x[1] === name);

test('cookie-only session supports Bank Transfer upload & order placement, and ToBeShippedDetailScreen navigates to /my-orders', async ({ page }) => {
  const state = await setup(page);
  await page.goto(`${origin}/checkout`);
  await fillShipping(page);
  await page.locator('label[for="bank_transfer"]').click();
  await page.getByRole('button', { name: 'Place Order' }).click();

  await expect(page.getByText('Bank Transfer Confirmation')).toBeVisible();
  await page.locator('#transferProof').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  });
  await page.getByRole('button', { name: 'Confirm Transfer' }).click();

  await expect(page).toHaveURL(/\/order\/6975ca688bfcea629f5f52f5/);
  expect(state.uploadRequests).toBe(1);
  expect(state.orderRequests).toHaveLength(1);
  expect(state.orderRequests[0].key).toBeTruthy();
  expect(state.orderRequests[0].body.bankTransferProof).toBe('6975ca688bfcea629f5f52f8');
  expect(gaEvents(state, 'purchase')).toHaveLength(1);
  expect(metaEvents(state, 'Purchase')).toHaveLength(1);
  expect(metaEvents(state, 'Purchase')[0][3]).toEqual({ eventID: 'purchase_6975ca688bfcea629f5f52f5' });

  // Verify ToBeShippedDetailScreen loads without user.token and links to /my-orders
  await page.goto(`${origin}/tobeshipped/order/6975ca688bfcea629f5f52f6`);
  await expect(page.getByText('OID-SHIP-0A')).toBeVisible();
  await page.getByRole('button', { name: 'Back to My Orders' }).click();
  await expect(page).toHaveURL(/\/my-orders/);
  expect(state.errors).toEqual([]);
});

test('double-clicking COD Place Order submits once', async ({ page }) => {
  const codState = await setup(page, { orderDelayMs: 250 });
  await page.goto(`${origin}/checkout`);
  await fillShipping(page);

  const placeBtn = page.getByRole('button', { name: 'Place Order' });
  await placeBtn.dblclick();
  await expect(page).toHaveURL(/\/order\/6975ca688bfcea629f5f52f5/);
  expect(codState.orderRequests).toHaveLength(1);
  expect(codState.errors).toEqual([]);
});

test('double-clicking Bank Transfer Confirm Transfer submits once', async ({ page }) => {
  const bankState = await setup(page, { uploadDelayMs: 250, orderDelayMs: 200 });
  await page.goto(`${origin}/checkout`);
  await fillShipping(page);
  await page.locator('label[for="bank_transfer"]').click();
  await page.getByRole('button', { name: 'Place Order' }).click();
  await page.locator('#transferProof').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  });
  await page.getByRole('button', { name: 'Confirm Transfer' }).dblclick();
  await expect(page).toHaveURL(/\/order\/6975ca688bfcea629f5f52f5/);
  expect(bankState.uploadRequests).toBe(1);
  expect(bankState.orderRequests).toHaveLength(1);
  expect(bankState.errors).toEqual([]);
});

test('bank transfer uncertain 503 + browser refresh reuses exact Idempotency-Key & proof and handles 200 replay without duplicate Purchase events', async ({ page }) => {
  const state = await setup(page, {
    orderResponseQueue: [
      { status: 503, message: 'Gateway timeout' },
      { status: 200, headers: { 'x-idempotent-replayed': 'true' } },
    ],
  });

  await page.goto(`${origin}/checkout`);
  await fillShipping(page);
  await page.locator('label[for="bank_transfer"]').click();
  await page.getByRole('button', { name: 'Place Order' }).click();
  await page.locator('#transferProof').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  });
  await page.getByRole('button', { name: 'Confirm Transfer' }).click();

  await expect(page.getByRole('status')).toContainText('did not confirm your order');
  expect(state.orderRequests).toHaveLength(1);
  const firstKey = state.orderRequests[0].key;

  // Verify sessionStorage stores zero PII
  const storedRaw = await page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'));
  expect(storedRaw).toBeTruthy();
  for (const pii of ['private@example.com', 'Private Street 1', '0771234567', 'Private Shopper']) {
    expect(storedRaw).not.toContain(pii);
  }

  // Reload browser and retry without re-uploading receipt
  await page.reload();
  await expect(page.getByRole('status')).toContainText('previous checkout attempt');
  await expect(page.getByText('Bank transfer receipt already attached.')).toBeVisible();
  await fillShipping(page);
  await page.getByRole('button', { name: 'Place Order' }).click();

  await expect(page).toHaveURL(/\/order\/6975ca688bfcea629f5f52f5/);
  expect(state.uploadRequests).toBe(1);
  expect(state.orderRequests).toHaveLength(2);
  expect(state.orderRequests[1].key).toBe(firstKey);
  expect(state.orderRequests[1].body.bankTransferProof).toBe('6975ca688bfcea629f5f52f8');

  // HTTP 200 replay succeeds in UI and emits ZERO duplicate Purchase events
  expect(gaEvents(state, 'purchase')).toHaveLength(0);
  expect(metaEvents(state, 'Purchase')).toHaveLength(0);
  const afterClear = await page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'));
  expect(afterClear).toBeNull();
  expect(state.errors).toEqual([]);
});

test('session expiration during checkout triggers Session expired notification even without localStorage userInfo', async ({ page }) => {
  const state = await setup(page, { expireSessionOnOrder: true });
  await page.goto(`${origin}/checkout`);
  await fillShipping(page);
  await page.getByRole('button', { name: 'Place Order' }).click();

  await expect(page.getByText('Session expired. Please log in again.')).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('lost response with server-committed order + empty or changed cart recovers original order after refresh without duplicates', async ({ page }) => {
  for (const nextCart of [[], [{ _id: '6975ca688bfcea629f5f52f3', product: { ...product, _id: '6975ca688bfcea629f5f5299', name: 'Changed Item' }, quantity: 2 }]]) {
    const ctx = await page.context().browser().newContext();
    const freshPage = await ctx.newPage();
    const state = await setup(freshPage, {
      orderResponseQueue: [
        { status: 503, message: 'Response dropped after commit', commitOnServer: true, nextCart },
      ],
    });

    await freshPage.goto(`${origin}/checkout`);
    await fillShipping(freshPage);
    await freshPage.locator('label[for="bank_transfer"]').click();
    await freshPage.getByRole('button', { name: 'Place Order' }).click();
    await freshPage.locator('#transferProof').setInputFiles({
      name: 'receipt.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    });
    await freshPage.getByRole('button', { name: 'Confirm Transfer' }).click();

    await expect(freshPage.getByRole('status')).toContainText('did not confirm your order');
    expect(state.orderRequests).toHaveLength(1);
    expect(state.uploadRequests).toBe(1);

    await freshPage.reload();
    await expect(freshPage).toHaveURL(/\/order\/6975ca688bfcea629f5f52f5/);
    expect(state.orderRequests).toHaveLength(1);
    expect(state.uploadRequests).toBe(1);
    expect(gaEvents(state, 'purchase')).toHaveLength(0);
    expect(metaEvents(state, 'Purchase')).toHaveLength(0);
    const remaining = await freshPage.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'));
    expect(remaining).toBeNull();
    expect(state.errors).toEqual([]);
    await ctx.close();
  }
});

test('Start a new checkout attempt requires confirmation, rescues committed orders, and clears safely when confirmed after 404', async ({ page }) => {
  const state = await setup(page, {
    orderResponseQueue: [{ status: 503, message: 'Gateway timeout' }],
  });

  await page.goto(`${origin}/checkout`);
  await fillShipping(page);
  await page.getByRole('button', { name: 'Place Order' }).click();
  await expect(page.getByRole('status')).toBeVisible();

  await page.getByRole('button', { name: 'Start a new checkout attempt' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Confirm starting a new checkout attempt' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('link', { name: 'Check My Orders' })).toHaveAttribute('href', '/my-orders');
  await expect(page.getByRole('button', { name: 'Check Status Now' })).toBeVisible();

  // Cancel leaves sessionStorage intact
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'))).toBeTruthy();

  // If server actually committed before clicking discard, rescue instead of discarding
  state.idempotencyLookupResponses.push({
    status: 200,
    body: {
      status: 'completed',
      order: {
        _id: '6975ca688bfcea629f5f52f5',
        orderNumber: 'OID-0A-RESCUED',
        orderItems: [{ product, name: product.name, quantity: 1, price: 1000 }],
        totalPrice: 1000,
        paymentMethod: 'cod',
      },
    },
  });
  await page.getByRole('button', { name: 'Start a new checkout attempt' }).click();
  await page.getByRole('button', { name: 'Yes, discard and start new attempt' }).click();
  await expect(page).toHaveURL(/\/order\/6975ca688bfcea629f5f52f5/);
  expect(state.errors).toEqual([]);
});

test('Start a new checkout attempt clears cleanly when server confirms 404 not_found', async ({ page }) => {
  const state = await setup(page, {
    orderResponseQueue: [{ status: 503, message: 'Gateway timeout' }],
  });

  await page.goto(`${origin}/checkout`);
  await fillShipping(page);
  await page.getByRole('button', { name: 'Place Order' }).click();
  await expect(page.getByRole('status')).toBeVisible();

  await page.getByRole('button', { name: 'Start a new checkout attempt' }).click();
  await page.getByRole('button', { name: 'Yes, discard and start new attempt' }).click();
  await expect(page.getByRole('status')).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'))).toBeNull();
  expect(state.errors).toEqual([]);
});

test('logout and account switch clear user-scoped checkout attempts', async ({ page }) => {
  const state = await setup(page, {
    orderResponseQueue: [{ status: 503, message: 'Gateway timeout' }],
  });

  await page.goto(`${origin}/checkout`);
  await fillShipping(page);
  await page.getByRole('button', { name: 'Place Order' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'))).toBeTruthy();

  // Switching to another user on reload clears previous user's attempt
  state.currentUser = { _id: '6975ca688bfcea629f5f5999', name: 'Second User', email: 'second@example.com' };
  await page.reload();
  await expect(page.getByRole('status')).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'))).toBeNull();

  // Setting uncertain attempt for Second User and clicking Logout clears sessionStorage
  state.orderResponseQueue.push({ status: 503, message: 'Timeout' });
  await fillShipping(page);
  await page.getByRole('button', { name: 'Place Order' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'))).toBeTruthy();

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Toggle profile menu' }).click();
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect.poll(async () => page.evaluate(() => sessionStorage.getItem('evolexx.checkout-attempt.v1'))).toBeNull();
  expect(state.errors).toEqual([]);
});
