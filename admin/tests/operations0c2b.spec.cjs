const { test, expect } = require('@playwright/test');

test('Local Sales POS supports idempotency recovery, partial payment, void, per-item inspection, and refund', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const seenKeys = [];
  let failFirstAttempt = true;

  const salesState = [
    {
      _id: 'sale-existing',
      invoiceNumber: 'INV-2026-0001',
      customerName: 'Existing Buyer',
      customerPhone: '0771112233',
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      collectedAmount: 10000,
      outstandingAmount: 0,
      totalAmount: 10000,
      status: 'completed',
      saleDate: '2026-12-17T08:00:00.000Z',
      shareToken: 'a'.repeat(64),
      items: [
        {
          product: 'p1',
          productName: 'Anker Cable',
          productCode: 'EVX-ANK-0001',
          variationSku: 'EVX-ANK-0001-BLK',
          quantity: 2,
          unitPrice: 5000,
          totalPrice: 10000,
        },
      ],
    },
  ];

  await page.addInitScript(() => {
    localStorage.setItem('authToken', 'admin-session');
    sessionStorage.removeItem('evolexx_pos_attempt_key');
  });

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path.endsWith('/verify-token')) {
      return route.fulfill({ status: 200, json: { valid: true, user: { _id: 'adm1', role: 'super_admin' } } });
    }
    if (path === '/api/products/admin/list') {
      return route.fulfill({
        status: 200,
        json: [
          {
            _id: 'p1',
            productCode: 'EVX-ANK-0001',
            name: 'Anker Cable',
            price: 5000,
            stock: 10,
            effectiveStock: 10,
            status: 'active',
            isActive: true,
            hasVariations: true,
            variations: [
              { _id: 'v1', attributes: { color: 'Black' }, sku: 'EVX-ANK-0001-BLK', stock: 10, price: 5000, isActive: true },
            ],
          },
        ],
      });
    }
    if (path === '/api/local-sales' && method === 'GET') {
      return route.fulfill({ status: 200, json: salesState });
    }
    if (path === '/api/local-sales' && method === 'POST') {
      const key = req.headers()['idempotency-key'];
      seenKeys.push(key);
      if (failFirstAttempt) {
        failFirstAttempt = false;
        return route.fulfill({ status: 503, json: { message: 'Temporary network timeout' } });
      }
      return route.fulfill({ status: 201, json: salesState[0] });
    }
    if (path.startsWith('/api/local-sales/idempotency/') && method === 'GET') {
      const newSale = {
        _id: 'sale-new',
        invoiceNumber: 'INV-2026-0002',
        customerName: 'Partial Buyer',
        customerPhone: '0772223344',
        paymentMethod: 'cash',
        paymentStatus: 'partial',
        collectedAmount: 2000,
        outstandingAmount: 3000,
        totalAmount: 5000,
        status: 'completed',
        saleDate: '2026-12-17T09:00:00.000Z',
        shareToken: 'b'.repeat(64),
        items: [{ product: 'p1', productName: 'Anker Cable', productCode: 'EVX-ANK-0001', quantity: 1, unitPrice: 5000, totalPrice: 5000 }],
      };
      salesState.unshift(newSale);
      return route.fulfill({ status: 200, json: { status: 'completed', sale: newSale } });
    }
    if (path === '/api/local-sales/sale-existing/void' && method === 'POST') {
      salesState[salesState.length - 1] = {
        ...salesState[salesState.length - 1],
        status: 'voided',
        refundRequired: true,
        refundStatus: 'required',
        restockDisposition: 'pending_inspection',
      };
      return route.fulfill({ status: 200, json: salesState[salesState.length - 1] });
    }
    if (path === '/api/local-sales/sale-existing/restock' && method === 'PATCH') {
      salesState[salesState.length - 1] = {
        ...salesState[salesState.length - 1],
        restockResolved: true,
        stockRestored: true,
        restockDisposition: 'partial_restocked',
      };
      return route.fulfill({ status: 200, json: salesState[salesState.length - 1] });
    }
    if (path === '/api/local-sales/sale-existing/refund' && method === 'PATCH') {
      salesState[salesState.length - 1] = {
        ...salesState[salesState.length - 1],
        refundStatus: 'issued',
        refundedAmount: 10000,
      };
      return route.fulfill({ status: 200, json: salesState[salesState.length - 1] });
    }
    return route.fulfill({ status: 200, json: {} });
  });

  await page.goto('/admin/local-sales');
  await expect(page.getByRole('heading', { name: /Local Sales/i })).toBeVisible();

  await page.getByRole('button', { name: /New Sale/i }).click();
  await page.locator('.local-sales-form-card input[type="text"]').nth(0).fill('Partial Buyer');
  await page.locator('.local-sales-form-card input[type="text"]').nth(1).fill('0772223344');

  const selects = page.locator('.local-sales-form-card select');
  await selects.nth(1).selectOption('partial');
  await page.locator('.local-sales-form-card input[type="number"]').first().fill('2000');

  await selects.nth(2).selectOption('p1');
  await selects.nth(3).selectOption('0');
  await page.getByRole('button', { name: 'Add Item' }).click();

  await page.getByRole('button', { name: /Create Sale & Generate Invoice/i }).click();
  await expect(page.getByRole('button', { name: /Check Attempt Status/i })).toBeVisible();
  expect(seenKeys[0]).toBeTruthy();

  await page.getByRole('button', { name: /Check Attempt Status/i }).click();
  await expect(page.getByText('Invoice #: INV-2026-0002')).toBeVisible();
  await page.locator('.modal-close').click();

  // Void, inspect, and refund existing sale
  await page.getByRole('button', { name: /Void/i }).last().click();
  const voidDlg = page.getByRole('dialog', { name: 'Void local sale' });
  await voidDlg.locator('input[type="text"]').fill('Wrong cable');
  await voidDlg.getByRole('button', { name: 'Confirm Void' }).click();

  await page.getByRole('button', { name: /Inspect/i }).click();
  const inspDlg = page.getByRole('dialog', { name: 'Inspect voided sale items' });
  await inspDlg.locator('input[type="number"]').nth(0).fill('1');
  await inspDlg.locator('input[type="number"]').nth(1).fill('1');
  await inspDlg.getByRole('button', { name: 'Save Inspection & Restock' }).click();

  await page.getByRole('button', { name: /Refund/i }).click();
  const refDlg = page.getByRole('dialog', { name: 'Record voided sale refund' });
  await refDlg.locator('input[type="text"]').first().fill('POS-REF-100');
  await refDlg.getByRole('button', { name: 'Confirm Refund' }).click();

  await expect(page.getByText(/Refund:\s*issued/i)).toBeVisible();
  expect(errors).toEqual([]);
});

test('ReturnList handles inspection with lost-item authorization, manual reconciliation persistence, and verified refunds', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const returnsState = [
    {
      _id: 'ret-1',
      orderNumber: 'ORD-RET-700',
      user: { name: 'Ayesha', email: 'ayesha@example.com' },
      reason: 'defective',
      status: 'received',
      inspectionStatus: 'pending',
      eligibleRefundAmount: 20000,
      refundRequired: false,
      refundStatus: 'none',
      createdAt: '2026-12-17T08:00:00.000Z',
      items: [
        {
          name: 'MagSafe Powerbank',
          productCode: 'EVX-ANK-0005',
          quantity: 2,
          price: 10000,
          selectedVariation: { sku: 'EVX-ANK-0005-BLK', attributes: { color: 'Black' } },
        },
      ],
    },
    {
      _id: 'ret-2',
      orderNumber: 'ORD-RET-701',
      user: { name: 'Kamal', email: 'kamal@example.com' },
      reason: 'wrong_item',
      status: 'received',
      inspectionStatus: 'manual_reconciliation',
      manualReconciliationRequired: true,
      manualReconciliationReason: 'Purchased product variation was removed; manual inventory reconciliation required.',
      eligibleRefundAmount: 15000,
      refundRequired: false,
      refundStatus: 'none',
      createdAt: '2026-12-17T07:00:00.000Z',
      items: [{ name: 'Removed Variant Item', quantity: 1, price: 15000 }],
    },
  ];

  await page.addInitScript(() => localStorage.setItem('authToken', 'admin-session'));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;

    if (path.endsWith('/verify-token')) {
      return route.fulfill({ status: 200, json: { valid: true, user: { _id: 'adm1', role: 'super_admin' } } });
    }
    if (path === '/api/returns/admin/list') {
      return route.fulfill({ status: 200, json: returnsState });
    }
    if (path === '/api/returns/admin/ret-1/inspect') {
      const body = req.postDataJSON();
      expect(body.authorizeLostItemRefund).toBe(true);
      expect(body.lostRefundAuthorizationReason).toBe('Courier lost 1 unit');
      returnsState[0] = {
        ...returnsState[0],
        status: 'refund_required',
        inspectionStatus: 'inspected',
        refundRequired: true,
        refundStatus: 'required',
        eligibleRefundAmount: 20000,
        items: [{ ...returnsState[0].items[0], inspection: { sellableQty: 1, damagedQty: 0, lostQty: 1, notReturnedQty: 0 } }],
      };
      return route.fulfill({ status: 200, json: returnsState[0] });
    }
    if (path === '/api/returns/admin/ret-1/refund') {
      returnsState[0] = {
        ...returnsState[0],
        status: 'refunded',
        refundStatus: 'issued',
        refundedAmount: 20000,
        refundReference: 'HNB-20000',
      };
      return route.fulfill({ status: 200, json: returnsState[0] });
    }
    return route.fulfill({ status: 200, json: {} });
  });

  await page.goto('/admin/returns');
  await expect(page.getByText(/Manual reconciliation required:/i)).toBeVisible();

  await page.getByRole('button', { name: /Inspect & Restock/i }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Physical return inspection' });
  await dlg.locator('input[type="number"]').nth(0).fill('1'); // sellable
  await dlg.locator('input[type="number"]').nth(2).fill('1'); // lost
  await dlg.getByLabel(/Authorize refund for 1 lost unit/i).check();
  await dlg.locator('input[placeholder*="Courier confirmed"]').fill('Courier lost 1 unit');
  await dlg.getByRole('button', { name: 'Submit Inspection' }).click();

  await page.getByRole('button', { name: /Record Refund/i }).click();
  const refDlg = page.getByRole('dialog', { name: 'Record return refund' });
  await refDlg.locator('input[placeholder*="Bank transfer"]').fill('HNB-20000');
  await refDlg.getByRole('button', { name: 'Confirm Refund' }).click();

  await expect(page.getByText(/HNB-20000/)).toBeVisible();
  expect(errors).toEqual([]);
});
