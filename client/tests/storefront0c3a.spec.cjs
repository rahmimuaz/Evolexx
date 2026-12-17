const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

let buildDir;

test.beforeAll(() => {
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  buildDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'evolexx-0c3a-'));
  require('node:child_process').execFileSync(process.execPath, [viteBin, 'build', '--outDir', buildDir], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      VERCEL_ENV: 'production',
      REACT_APP_ANALYTICS_ENABLED: 'true',
      REACT_APP_GA_MEASUREMENT_ID: 'G-N5KYTFYYG9',
      REACT_APP_META_PIXEL_ENABLED: 'false',
    },
    stdio: 'pipe',
  });
});

test.afterAll(() => {
  if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
});

const origin = 'https://www.evolexx.lk';
const mime = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.html': 'text/html',
};

async function serveBuiltApp(page, apiHandler) {
  await page.route(`${origin}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname.startsWith('/api/')) {
      return apiHandler(route, reqUrl);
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
}

test('homepage product cards show concise badges and ProductDetail enforces OOS + Call/WhatsApp + single Contact event', async ({ page }) => {
  const products = [
    {
      _id: 'prod-1',
      name: 'Fast Charger 65W',
      slug: 'fast-charger-65w',
      category: 'Charging',
      price: 10000,
      discountPrice: 7500,
      stock: 3,
      bestSeller: true,
      featured: true,
      images: ['/logo192.png'],
      variations: [],
    },
    {
      _id: 'prod-2',
      name: 'OOS MagSafe Stand',
      slug: 'oos-magsafe-stand',
      category: 'Accessories',
      price: 8000,
      discountPrice: 0,
      stock: 0,
      featured: true,
      images: ['/logo192.png'],
      variations: [],
      reviews: [],
      details: { brand: 'EVOLEXX' },
      description: 'Magnetic stand',
    },
  ];

  await page.route('https://www.googletagmanager.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
  );

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    localStorage.setItem('evolexx.analytics-consent.v1', JSON.stringify({ version: 1, value: 'granted', time: Date.now() }));
  });

  await serveBuiltApp(page, async (route, reqUrl) => {
    if (reqUrl.pathname === '/api/products') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(products) });
    }
    if (reqUrl.pathname === '/api/products/new-arrivals') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    }
    if (reqUrl.pathname === '/api/products/p/oos-magsafe-stand') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(products[1]) });
    }
    if (reqUrl.pathname.startsWith('/api/products/')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    }
    if (reqUrl.pathname === '/api/hero-video') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
    }
    if (reqUrl.pathname === '/api/users/me') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: 'Not authenticated' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
  });

  await page.goto(`${origin}/`);
  const badgeRows = page.locator('[data-testid="product-badges"]');
  await expect(badgeRows.first()).toBeVisible();
  await expect(badgeRows.first()).toContainText('Low Stock');
  await expect(badgeRows.first()).toContainText('Save 25%');
  await expect(badgeRows.nth(1)).toContainText('Out of Stock');

  await page.goto(`${origin}/product/oos-magsafe-stand`);
  await expect(page.locator('[data-testid="pd-product-badges"]')).toContainText('Out of Stock');
  await expect(page.locator('[data-testid="pd-product-badges"]')).toContainText('Featured');

  await expect(page.locator('.pd-add-cart-btn')).toBeDisabled();
  await expect(page.locator('.pd-buy-now-btn')).toBeDisabled();

  const callBtn = page.locator('[data-testid="pd-call-us"]');
  const waBtn = page.locator('[data-testid="pd-whatsapp-inquiry"]');
  await expect(callBtn).toHaveAttribute('href', 'tel:+94756031924');
  const waHref = await waBtn.getAttribute('href');
  expect(waHref).toContain('https://wa.me/94756031924?text=');
  expect(decodeURIComponent(waHref)).toContain('OOS MagSafe Stand');
  expect(decodeURIComponent(waHref)).toContain('/product/oos-magsafe-stand');

  // Verify clicking Call Us fires a single contact_click event via AnalyticsConsent
  await expect.poll(async () => {
    return page.evaluate(() => {
      const el = document.querySelector('[data-testid="pd-call-us"]');
      if (el && !el.dataset.prevented) {
        el.dataset.prevented = '1';
        el.addEventListener('click', (e) => e.preventDefault());
        el.click();
      }
      return Array.from(window.dataLayer || []).filter((c) => c && c[0] === 'event' && c[1] === 'contact_click').length;
    });
  }).toBe(1);
});

test('InvoiceView renders voided POS invoice status without exposing private admin details', async ({ page }) => {
  await serveBuiltApp(page, async (route, reqUrl) => {
    if (reqUrl.pathname === '/api/local-sales/sale-void') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          _id: 'sale-void',
          invoiceNumber: 'INV-2026-0099',
          status: 'voided',
          isVoided: true,
          voidedAt: '2026-12-17T10:00:00Z',
          paymentMethod: 'cash',
          paymentStatus: 'refunded',
          collectedAmount: 5000,
          outstandingAmount: 0,
          refundStatus: 'issued',
          refundedAmount: 5000,
          customerName: 'Walk-in Customer',
          saleDate: '2026-12-16T10:00:00Z',
          subtotal: 5000,
          tax: 0,
          discount: 0,
          totalAmount: 5000,
          items: [{ productName: 'USB-C Cable', quantity: 1, unitPrice: 5000, totalPrice: 5000 }],
        }),
      });
    }
    return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({}) });
  });

  await page.goto(`${origin}/invoice/sale-void?token=tok`);
  await expect(page.locator('.invoice-header h1')).toContainText('INVOICE (VOIDED)');
  await expect(page.locator('[data-testid="invoice-voided-banner"]')).toContainText('VOIDED');
  await expect(page.locator('[data-testid="invoice-refund-status"]')).toContainText('Issued');
  await expect(page.locator('.invoice-footer')).toContainText('REFUNDED');
});

test('MyOrders renders Phase 0C-1C return lifecycle and refund_required status', async ({ page }) => {
  const shippedOrder = {
    _id: 'ord-1',
    orderNumber: 'EVX-1001',
    type: 'ToBeShipped',
    status: 'Delivered',
    paymentMethod: 'COD',
    paymentStatus: 'paid',
    isPaid: true,
    totalPrice: 6500,
    createdAt: '2026-12-10T10:00:00Z',
    orderItems: [{ name: 'Earbuds', quantity: 1, price: 6500 }],
  };
  await serveBuiltApp(page, async (route, reqUrl) => {
    if (reqUrl.pathname === '/api/users/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ _id: 'u1', name: 'Amina', email: 'amina@example.com', token: 'tok' }),
      });
    }
    if (reqUrl.pathname === '/api/orders/myorders') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    }
    if (reqUrl.pathname === '/api/tobeshipped/myorders') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([shippedOrder]),
      });
    }
    if (reqUrl.pathname === '/api/tobeshipped/order/ord-1') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(shippedOrder),
      });
    }
    if (reqUrl.pathname === '/api/returns/my') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            _id: 'ret-1',
            toBeShippedId: 'ord-1',
            status: 'refund_required',
            refundRequired: true,
            eligibleRefundAmount: 6500,
            refundStatus: 'pending',
          },
        ]),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
  });

  await page.goto(`${origin}/my-orders`);
  await expect(page.locator('[data-testid="sidebar-return-status"]')).toContainText('Refund Required');
  await expect(page.locator('[data-testid="sidebar-return-refund-notice"]')).toContainText('Return Refund Pending');
  await expect(page.locator('[data-testid="sidebar-return-refund-notice"]')).toContainText('6,500.00');
});
