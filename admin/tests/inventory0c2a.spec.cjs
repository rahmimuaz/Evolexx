const { test, expect } = require('@playwright/test');

const ARTIFACT_DIR = '/Users/rahmimuaz/.gemini/antigravity/brain/a587e973-e8c1-4643-a22f-1a6e05a09925';

function makeProductsFixture() {
  return [
    {
      _id: 'prod-1',
      productId: 'PID-10001',
      productCode: 'EVX-APP-0001',
      name: 'iPhone 17 Pro 256GB',
      category: 'Electronics',
      price: 420000,
      discountPrice: 399000,
      stock: 3,
      effectiveStock: 3,
      status: 'active',
      isActive: true,
      isFeatured: true,
      bestSeller: true,
      soldUnits: 12,
      priceRevision: 1,
      stockRevision: 2,
      hasVariations: true,
      createdAt: new Date().toISOString(),
      images: [],
      variations: [
        { _id: 'var-1a', attributes: { color: 'Titanium', storage: '256GB' }, sku: 'EVX-APP-0001-TI256', stock: 3, price: 420000, discountPrice: 399000, isActive: true },
        { _id: 'var-1b', attributes: { color: 'Black', storage: '512GB' }, sku: 'EVX-APP-0001-BK512', stock: 0, price: 480000, isActive: false },
      ],
    },
    {
      _id: 'prod-2',
      productId: 'PID-10002',
      productCode: 'EVX-ANK-0002',
      name: 'Anker 65W GaN Charger',
      category: 'Mobile Accessories',
      price: 18500,
      stock: 0,
      effectiveStock: 0,
      status: 'active',
      isActive: true,
      isFeatured: false,
      bestSeller: false,
      soldUnits: 1,
      priceRevision: 0,
      stockRevision: 0,
      hasVariations: false,
      createdAt: '2026-01-10T00:00:00.000Z',
      images: [],
      variations: [],
    },
    {
      _id: 'prod-3',
      productId: 'PID-10003',
      productCode: 'EVX-GEN-0003',
      name: 'Legacy Discontinued Cable',
      category: 'Mobile Accessories',
      price: 2500,
      stock: 5,
      effectiveStock: 5,
      status: 'archived',
      isActive: false,
      archivedAt: '2026-02-01T00:00:00.000Z',
      priceRevision: 0,
      stockRevision: 0,
      hasVariations: false,
      createdAt: '2025-12-01T00:00:00.000Z',
      images: [],
      variations: [],
    },
  ];
}

async function setupAdminRoutes(page, state) {
  await page.addInitScript(() => {
    localStorage.setItem('authToken', 'admin-session');
  });
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path.endsWith('/verify-token')) {
      return route.fulfill({ status: 200, json: { valid: true, user: { _id: 'adm-1', role: 'super_admin', username: 'owner' } } });
    }
    if (path === '/api/products/admin/list') {
      return route.fulfill({ status: 200, json: state.products });
    }
    if (path === '/api/products/admin/prod-1') {
      return route.fulfill({ status: 200, json: state.products[0] });
    }
    if (path === '/api/products/prod-1/price' && method === 'PATCH') {
      const body = req.postDataJSON();
      if (!state.staleHitOnce && body.expectedPriceRevision === 1) {
        state.staleHitOnce = true;
        state.products[0].priceRevision = 2;
        return route.fulfill({ status: 409, json: { message: 'Product price changed concurrently.' } });
      }
      state.products[0].priceRevision += 1;
      state.products[0].variations[0].price = body.price;
      state.products[0].variations[0].discountPrice = body.discountPrice;
      return route.fulfill({ status: 200, json: state.products[0] });
    }
    if (path === '/api/products/prod-1/stock' && method === 'PATCH') {
      const body = req.postDataJSON();
      state.products[0].stockRevision += 1;
      state.products[0].variations[0].stock += body.delta || 0;
      state.products[0].stock = state.products[0].variations[0].stock;
      state.products[0].effectiveStock = state.products[0].stock;
      return route.fulfill({ status: 200, json: state.products[0] });
    }
    if (path === '/api/products/prod-2/status' && method === 'PATCH') {
      const body = req.postDataJSON();
      state.products[1].status = body.status;
      state.products[1].isActive = body.status === 'active';
      return route.fulfill({ status: 200, json: state.products[1] });
    }
    if (path === '/api/products/admin/bulk-status' && method === 'PATCH') {
      const body = req.postDataJSON();
      for (const p of state.products) {
        if (body.productIds.includes(p._id) && p.status !== 'archived') {
          p.status = body.status;
          p.isActive = body.status === 'active';
        }
      }
      return route.fulfill({ status: 200, json: { matchedCount: 2, modifiedCount: 2, status: body.status } });
    }
    if (path === '/api/products/admin/prod-1/inventory-history') {
      return route.fulfill({
        status: 200,
        json: {
          items: [
            {
              _id: 'mov-1',
              createdAt: '2026-12-17T08:00:00.000Z',
              movementType: 'manual_addition',
              variationSku: 'EVX-APP-0001-TI256',
              previousQuantity: 1,
              quantityChange: 2,
              resultingQuantity: 3,
              reason: 'restock',
              reference: { type: 'Product', number: 'EVX-APP-0001' },
              actor: { type: 'admin' },
            },
          ],
          page: 1,
          limit: 15,
          total: 1,
          totalPages: 1,
        },
      });
    }
    if (path === '/api/products/admin/prod-1/price-history') {
      return route.fulfill({
        status: 200,
        json: {
          items: [
            {
              _id: 'ph-1',
              createdAt: '2026-12-17T07:00:00.000Z',
              changeSource: 'quick_price',
              scope: 'variation',
              variationSku: 'EVX-APP-0001-TI256',
              previousPrice: 425000,
              previousDiscountPrice: null,
              newPrice: 420000,
              newDiscountPrice: 399000,
              newEffectivePrice: 399000,
              reason: 'Launch promo',
            },
          ],
          page: 1,
          limit: 15,
          total: 1,
          totalPages: 1,
        },
      });
    }
    return route.fulfill({ status: 200, json: {} });
  });
}

test('admin Manage Products supports filters, quick price with 409 refresh, quick stock, history, and responsive mobile view', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const state = { products: makeProductsFixture(), staleHitOnce: false };
  await setupAdminRoutes(page, state);

  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto('/products');

  const desktop = page.locator('.evx-desktop-table');
  await expect(page.getByRole('heading', { name: 'Manage Products' })).toBeVisible();
  await expect(desktop.getByText('EVX-APP-0001', { exact: true })).toBeVisible();
  await expect(desktop.getByText('Save 5%')).toBeVisible();
  await expect(desktop.getByText('Best Seller')).toBeVisible();

  await page.screenshot({ path: `${ARTIFACT_DIR}/admin_products_desktop.png`, fullPage: false });

  // Filter tabs
  await page.getByRole('tab', { name: /Out of Stock/i }).click();
  await expect(desktop.getByText('Anker 65W GaN Charger')).toBeVisible();
  await expect(desktop.getByText('iPhone 17 Pro 256GB')).toHaveCount(0);

  await page.getByRole('tab', { name: /^All/i }).click();
  await expect(desktop.getByText('iPhone 17 Pro 256GB')).toBeVisible();

  // Quick Price Modal -> triggers 409 refresh first, then saves on retry
  await page.getByRole('button', { name: 'Quick edit price for iPhone 17 Pro 256GB' }).click();
  await expect(page.getByRole('dialog', { name: 'Quick price edit' })).toBeVisible();
  await page.getByRole('button', { name: 'Save Price' }).click();
  await expect(page.getByText(/Latest price values refreshed from server/i)).toBeVisible();
  await page.getByRole('button', { name: 'Save Price' }).click();
  await expect(page.getByRole('dialog', { name: 'Quick price edit' })).toHaveCount(0);

  // Quick Stock Modal -> add +2
  await page.getByRole('button', { name: 'Adjust stock for iPhone 17 Pro 256GB' }).click();
  await expect(page.getByRole('dialog', { name: 'Quick stock adjustment' })).toBeVisible();
  await page.locator('.evx-modal-dialog input[type="number"]').fill('2');
  await page.getByRole('button', { name: 'Apply Adjustment' }).click();
  await expect(page.getByRole('dialog', { name: 'Quick stock adjustment' })).toHaveCount(0);

  // History Modal -> Inventory & Price tabs
  await page.getByRole('button', { name: 'History' }).first().click();
  const historyDialog = page.getByRole('dialog', { name: 'Product inventory and price history' });
  await expect(historyDialog).toBeVisible();
  await expect(historyDialog.getByRole('cell', { name: 'manual addition' })).toBeVisible();
  await historyDialog.getByRole('button', { name: 'Price History' }).click();
  await expect(historyDialog.getByText('Launch promo')).toBeVisible();
  await historyDialog.getByRole('button', { name: 'Close' }).click();

  // Bulk select & deactivate
  await desktop.getByLabel('Select Anker 65W GaN Charger').check();
  await expect(page.getByText('1 product(s) selected')).toBeVisible();
  await page.getByRole('button', { name: 'Deactivate Selected' }).click();

  // Mobile responsive layout & screenshot
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.evx-mobile-cards')).toBeVisible();
  await page.screenshot({ path: `${ARTIFACT_DIR}/admin_products_mobile.png`, fullPage: false });

  expect(errors).toEqual([]);
});
