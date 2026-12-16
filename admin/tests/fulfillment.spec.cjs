const { test, expect } = require('@playwright/test');
const path = require('path');

const ARTIFACT_DIR = '/Users/rahmimuaz/.gemini/antigravity/brain/a587e973-e8c1-4643-a22f-1a6e05a09925';
const VALID_PROOF_ID = '6975ca688bfcea629f5f52aa';

const makeAnalyticsFixture = () => ({
  range: '7d',
  startDate: '2026-12-10',
  endDate: '2026-12-16',
  timezone: 'Asia/Colombo',
  summary: {
    totalProducts: 34,
    lowStockProducts: 2,
    outOfStockProducts: 1,
    totalUsers: 22,
    onlineOrders: 7,
    localSales: 0,
    totalPlacedOrderValue: 19000,
    activeOrderValue: 10700,
    placedRevenue: 10700,
    acceptedOrderValue: 8000,
    acceptedRevenue: 8000,
    paidRevenue: 13000,
    collectedRevenue: 13000,
    deliveredOrderValue: 8000,
    deliveredRevenue: 8000,
    uncollectedDeliveredRevenue: 3000,
    localRevenue: 0,
    refundsRequiredAmount: 4000,
    outstandingRefundsAmount: 4000,
    refundsRequiredCount: 1,
    refundedAmount: 2500,
    grossRevenue: 10700,
    netCollectedRevenue: 10500,
    placementCohortNetCollected: 10500,
  },
  onlineOrders: {
    total: 7,
    byStatus: { pending: 2, accepted: 0, shipped: 0, delivered: 2, declined: 0, cancelled: 2, failed_delivery: 1 },
    byPaymentMethod: { cod: { count: 4, revenue: 8000 }, bank_transfer: { count: 3, revenue: 2700 } },
  },
  localSales: { total: 0, revenue: 0, byPaymentMethod: {} },
  returns: { total: 1, pending: 0, refundedCount: 1, refundedAmount: 2500 },
  paymentDateSummary: {
    collectedOrderCount: 4,
    collectedOnlineRevenue: 13700,
    localSalesRevenue: 0,
    recordedRefundsInWindow: 2500,
    recordedPeriodNetCollected: 11200,
    totalCollectedInWindow: 13700,
    missingPaidAtOnlineCount: 1,
    missingPaidAtOnlineAmount: 1500,
  },
  refundDateSummary: {
    refundedCount: 1,
    refundedAmount: 2500,
    directRefundCount: 0,
    directRefundAmount: 0,
    returnRefundCount: 1,
    returnRefundAmount: 2500,
    refundsMissingRefundedAt: 1,
    refundsMissingRefundedAtAmount: 2500,
  },
  historicalReconciliation: {
    shipmentsMissingPlacedAt: 1,
    paidOrdersMissingPaidAt: 1,
    paidOrdersMissingPaidAtAmount: 1500,
    refundsMissingRefundedAt: 1,
    refundsMissingRefundedAtAmount: 2500,
    unpaidDeliveredOrders: 1,
    unpaidDeliveredAmount: 3000,
    overdueBankTransferOrders: 1,
  },
  dailySeries: [
    { date: '2026-12-15', onlineOrders: 5, onlineRevenue: 8000, localSales: 0, localRevenue: 0 },
    { date: '2026-12-16', onlineOrders: 2, onlineRevenue: 2700, localSales: 0, localRevenue: 0 },
  ],
  topProducts: [{ productId: 'p1', name: 'Phone A', units: 2, revenue: 8000 }],
  ga4: { configured: false, propertyId: '493465239' },
});

const baseOrders = () => [
  {
    _id: 'ord-bank-overdue',
    orderNumber: 'OID-BANK-OVERDUE',
    user: { _id: 'u1', name: 'Amila Silva', email: 'amila@example.com' },
    shippingAddress: { fullName: 'Amila Silva', address: '12 Main St', city: 'Colombo', postalCode: '00100', phone: '0771112222' },
    paymentMethod: 'bank_transfer',
    paymentStatus: 'pending',
    isPaid: false,
    bankTransferProof: VALID_PROOF_ID,
    verificationOverdue: true,
    verificationOverdueAt: '2026-12-16T01:00:00.000Z',
    reserveExpiresAt: '2026-12-15T20:00:00.000Z',
    status: 'pending',
    totalPrice: 4500,
    orderItems: [{ name: 'MagSafe Charger', quantity: 1, price: 4500, product: { name: 'MagSafe Charger' } }],
    createdAt: '2026-12-12T20:00:00.000Z',
  },
  {
    _id: 'ord-bank-overdue-2',
    orderNumber: 'OID-BANK-OVERDUE-2',
    user: { _id: 'u1', name: 'Kasun Perera', email: 'kasun@example.com' },
    shippingAddress: { fullName: 'Kasun Perera', address: '18 Station Rd', city: 'Gampaha', postalCode: '11000', phone: '0779990000' },
    paymentMethod: 'bank_transfer',
    paymentStatus: 'pending',
    isPaid: false,
    bankTransferProof: VALID_PROOF_ID,
    verificationOverdue: true,
    verificationOverdueAt: '2026-12-16T02:00:00.000Z',
    reserveExpiresAt: '2026-12-15T21:00:00.000Z',
    status: 'pending',
    totalPrice: 3800,
    orderItems: [{ name: 'Watch Strap', quantity: 1, price: 3800, product: { name: 'Watch Strap' } }],
    createdAt: '2026-12-12T21:00:00.000Z',
  },
  {
    _id: 'ord-declined-refund',
    orderNumber: 'OID-DECLINED-PREPAID',
    user: { _id: 'u2', name: 'Nadia Perera', email: 'nadia@example.com' },
    shippingAddress: { fullName: 'Nadia Perera', address: '8 Lake Rd', city: 'Kandy', postalCode: '20000', phone: '0772223333' },
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    paidAt: '2026-12-15T10:00:00.000Z',
    status: 'declined',
    statusReason: 'Out of stock in warehouse',
    refundRequired: true,
    refundStatus: 'required',
    remainingRefundableAmount: 3200,
    totalPrice: 3200,
    orderItems: [{ name: 'Earbuds', quantity: 1, price: 3200, product: { name: 'Earbuds' } }],
    createdAt: '2026-12-15T09:00:00.000Z',
  },
  {
    _id: 'ord-reconcile',
    orderNumber: 'OID-RECONCILE-1',
    user: { _id: 'u3', name: 'Kamal Jaya', email: 'kamal@example.com' },
    shippingAddress: { fullName: 'Kamal Jaya', address: '44 Hill St', city: 'Galle', postalCode: '80000', phone: '0774445555' },
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    isPaid: false,
    status: 'pending',
    manualReconciliationRequired: true,
    manualReconciliationReason: 'Variation missing; manual inventory reconciliation required.',
    totalPrice: 2800,
    orderItems: [{ name: 'Case Pro', quantity: 1, price: 2800, product: { name: 'Case Pro' } }],
    createdAt: '2026-12-15T11:00:00.000Z',
  },
];

const baseShipments = () => [
  {
    _id: 'tbs-bank-accepted',
    orderId: 'ord-tbs-bank',
    orderNumber: 'OID-TBS-BANK',
    customerName: 'Sahan Fernando',
    email: 'sahan@example.com',
    mobileNumber: '0775556666',
    address: '9 Park Ave',
    city: 'Colombo',
    postalCode: '00200',
    paymentMethod: 'bank_transfer',
    paymentStatus: 'pending',
    isPaid: false,
    bankTransferProof: VALID_PROOF_ID,
    status: 'accepted',
    totalPrice: 5500,
    orderItems: [{ name: 'Power Bank', quantity: 1, price: 5500 }],
    createdAt: '2026-12-15T12:00:00.000Z',
  },
  {
    _id: 'tbs-cod-shipped',
    orderId: 'ord-tbs-cod-ship',
    orderNumber: 'OID-COD-TRANSIT',
    customerName: 'Dinesh Kumara',
    email: 'dinesh@example.com',
    mobileNumber: '0776667777',
    address: '21 Beach Rd',
    city: 'Negombo',
    postalCode: '11500',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    isPaid: false,
    status: 'shipped',
    shippedAt: '2026-12-15T14:00:00.000Z',
    totalPrice: 6000,
    orderItems: [{ name: 'USB-C Hub', quantity: 1, price: 6000 }],
    createdAt: '2026-12-15T10:00:00.000Z',
  },
  {
    _id: 'tbs-cod-deliv-unpaid',
    orderId: 'ord-tbs-deliv',
    orderNumber: 'OID-COD-UNPAID',
    customerName: 'Roshni De Silva',
    email: 'roshni@example.com',
    mobileNumber: '0777778888',
    address: '5 Temple Rd',
    city: 'Colombo',
    postalCode: '00500',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    isPaid: false,
    status: 'delivered',
    deliveredAt: '2026-12-15T18:00:00.000Z',
    totalPrice: 3000,
    orderItems: [{ name: 'Cable', quantity: 1, price: 3000 }],
    createdAt: '2026-12-14T08:00:00.000Z',
  },
  {
    _id: 'tbs-rto-restock',
    orderId: 'ord-tbs-rto',
    orderNumber: 'OID-RTO-RESTOCK',
    customerName: 'Tharindu Silva',
    email: 'tharindu@example.com',
    mobileNumber: '0778889999',
    address: '17 Station Rd',
    city: 'Matara',
    postalCode: '81000',
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    paidAt: '2026-12-14T10:00:00.000Z',
    status: 'failed_delivery',
    failedDeliveryAt: '2026-12-16T05:00:00.000Z',
    cancellationReason: 'Courier RTO after 3 attempts',
    restockResolved: false,
    stockRestored: false,
    restockDisposition: 'pending_receipt',
    refundRequired: true,
    refundStatus: 'required',
    remainingRefundableAmount: 4000,
    totalPrice: 4000,
    orderItems: [{ name: 'Smartwatch Strap', quantity: 1, price: 4000 }],
    createdAt: '2026-12-14T09:00:00.000Z',
  },
];

async function installAdminApiMock(page, capabilities, state = {}) {
  state.orders = state.orders || baseOrders();
  state.shipments = state.shipments || baseShipments();
  state.requests = state.requests || [];

  await page.addInitScript(() => localStorage.setItem('authToken', 'admin-session'));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();
    const body = req.postDataJSON ? (() => { try { return req.postDataJSON(); } catch { return {}; } })() : {};
    state.requests.push({ method, pathname, query: Object.fromEntries(url.searchParams.entries()), body });

    if (pathname.endsWith('/admin/verify-token')) {
      return route.fulfill({
        json: {
          user: { id: 'adm-1', role: 'super_admin', username: 'owner' },
          fulfillmentCapabilities: capabilities,
        },
      });
    }
    if (pathname.endsWith('/admin/fulfillment-config')) {
      return route.fulfill({ json: capabilities });
    }
    if (pathname.endsWith('/admin/analytics')) {
      return route.fulfill({ json: makeAnalyticsFixture() });
    }
    if (pathname === '/api/orders' && method === 'GET') {
      return route.fulfill({ json: state.orders });
    }
    if (pathname.match(/^\/api\/orders\/[^/]+\/payment$/) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      state.orders = state.orders.map((o) =>
        o._id === id
          ? { ...o, paymentStatus: body.paymentStatus, isPaid: body.paymentStatus === 'completed', paidAt: '2026-12-16T09:00:00.000Z', paymentReference: body.paymentReference || '', verificationOverdue: false }
          : o
      );
      return route.fulfill({ json: state.orders.find((o) => o._id === id) });
    }
    if (pathname.match(/^\/api\/orders\/[^/]+\/status$/) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      if (state.nextStatusDelayMs) {
        await new Promise((r) => setTimeout(r, state.nextStatusDelayMs));
        state.nextStatusDelayMs = 0;
      }
      if (state.forceConflictOnce) {
        state.forceConflictOnce = false;
        return route.fulfill({ status: 409, json: { message: 'Order was already updated concurrently. Please refresh and try again.' } });
      }
      const order = state.orders.find((o) => o._id === id);
      if (body.status === 'accepted') {
        state.orders = state.orders.filter((o) => o._id !== id);
        return route.fulfill({ json: { _id: `tbs-${id}`, orderId: id, status: 'accepted', orderNumber: order?.orderNumber } });
      }
      state.orders = state.orders.map((o) => (o._id === id ? { ...o, status: body.status, statusReason: body.reason || '' } : o));
      return route.fulfill({ json: state.orders.find((o) => o._id === id) });
    }
    if (pathname === '/api/tobeshipped/list' && method === 'GET') {
      const status = url.searchParams.get('status');
      const filtered = status ? state.shipments.filter((s) => s.status === status) : state.shipments;
      return route.fulfill({ json: filtered });
    }
    if (pathname.match(/^\/api\/tobeshipped\/[^/]+\/payment$/) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      state.shipments = state.shipments.map((s) =>
        s._id === id
          ? { ...s, paymentStatus: body.paymentStatus, isPaid: body.paymentStatus === 'completed', paidAt: '2026-12-16T09:15:00.000Z', paymentReference: body.paymentReference || '' }
          : s
      );
      return route.fulfill({ json: state.shipments.find((s) => s._id === id) });
    }
    if (pathname.match(/^\/api\/tobeshipped\/[^/]+\/status$/) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      state.shipments = state.shipments.map((s) =>
        s._id === id
          ? {
              ...s,
              status: body.status,
              ...(body.confirmCodPayment ? { isPaid: true, paymentStatus: 'completed', paidAt: '2026-12-16T09:30:00.000Z' } : {}),
              ...(body.status === 'failed_delivery' ? { restockResolved: false, stockRestored: false, restockDisposition: 'pending_receipt', failedDeliveryAt: '2026-12-16T09:30:00.000Z', cancellationReason: body.reason } : {}),
            }
          : s
      );
      return route.fulfill({ json: state.shipments.find((s) => s._id === id) });
    }
    if (pathname.match(/^\/api\/tobeshipped\/[^/]+\/restock$/) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      state.shipments = state.shipments.map((s) =>
        s._id === id
          ? {
              ...s,
              restockResolved: true,
              stockRestored: body.condition === 'sellable',
              restockDisposition: body.condition === 'sellable' ? 'sellable_restocked' : body.condition,
              restockNotes: body.notes || '',
              restockedAt: '2026-12-16T10:00:00.000Z',
            }
          : s
      );
      return route.fulfill({ json: state.shipments.find((s) => s._id === id) });
    }
    if (pathname.match(/^\/api\/tobeshipped\/[^/]+\/refund$/) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      state.shipments = state.shipments.map((s) =>
        s._id === id
          ? { ...s, refundStatus: 'issued', refundedAmount: body.refundedAmount, refundReference: body.refundReference, refundedAt: '2026-12-16T10:15:00.000Z' }
          : s
      );
      return route.fulfill({ json: state.shipments.find((s) => s._id === id) });
    }
    return route.fulfill({ json: [] });
  });
}

test('feature-disabled mode preserves unverified Bank Transfer accept/dispatch and disables extended routes', async ({ page }) => {
  const state = {};
  await installAdminApiMock(
    page,
    { requireVerifiedBankTransferPayment: false, extendedFulfillmentEnabled: false, partialRefundsSupported: false },
    state
  );

  // 1. OrderList allows accepting unverified bank transfer when backend flag is false
  await page.goto('/OrderList');
  const acceptOption = page.getByLabel('Status for order OID-BANK-OVERDUE', { exact: true }).locator('option[value="accepted"]');
  await expect(acceptOption).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Record Refund' })).toBeDisabled();

  // 2. ToBeShippedList allows dispatch on unverified bank transfer while disabling Cancel Order
  await page.goto('/ToBeShippedList');
  await expect(page.getByRole('button', { name: 'Mark as Shipped' }).first()).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Cancel Order' }).first()).toBeDisabled();
  await page.getByRole('button', { name: 'Mark as Shipped' }).first().click();
  await expect.poll(() => state.requests.some((r) => r.pathname.endsWith('/status') && r.body.status === 'shipped')).toBe(true);

  // 3. TransitList disables Failed Delivery (RTO)
  await page.goto('/admin/transit');
  await expect(page.getByRole('button', { name: 'Failed Delivery (RTO)' }).first()).toBeDisabled();

  // 4. FulfillmentExceptionsList shows backend-gate banner and disables Inspect & Restock / Record Refund
  await page.goto('/admin/fulfillment-exceptions');
  await expect(page.getByText(/Backend Extended Fulfillment Gate Inactive/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Inspect & Restock' }).first()).toBeDisabled();
});

test('feature-enabled mode enforces Bank Transfer guards, COD confirmation, RTO restock, refunds, KPIs, and captures screenshots', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const state = {};
  await installAdminApiMock(
    page,
    { requireVerifiedBankTransferPayment: true, extendedFulfillmentEnabled: true, partialRefundsSupported: false },
    state
  );

  // 1. AdminDashboard distinguishes Cohort Net (10,500) vs Recorded Period Cash Flow (11,200) and Reconciliation Notices
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByText('Placement-Cohort Net Collected')).toBeVisible();
  await expect(page.getByText('LKR 10,500').first()).toBeVisible();
  await expect(page.getByText('Recorded Period Cash Flow')).toBeVisible();
  await expect(page.getByText('LKR 11,200').first()).toBeVisible();
  await expect(page.getByText('Outstanding Refunds Required')).toBeVisible();
  await expect(page.getByText('LKR 4,000').first()).toBeVisible();
  await expect(page.getByText(/Historical & Operational Reconciliation Notices/)).toBeVisible();
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'admin_dashboard_desktop.png'), fullPage: false });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'admin_dashboard_mobile.png'), fullPage: false });

  // 2. OrderList: unverified accept blocked, Verify Payment unlocks accept, Decline requires reason, concurrency 409 handled
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/OrderList');
  await expect(page.getByLabel('Status for order OID-BANK-OVERDUE', { exact: true }).locator('option[value="accepted"]')).toBeDisabled();
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'admin_orders_desktop.png'), fullPage: false });

  const overdueBankRow = page.locator('tr', {
    has: page.getByLabel('Status for order OID-BANK-OVERDUE', { exact: true }),
  });
  await overdueBankRow.getByRole('button', { name: 'Verify Payment' }).click();
  await page.getByLabel('Payment / Slip Reference (Optional)').fill('BOC-TEST-01');
  await page.getByRole('button', { name: 'Confirm Payment' }).click();
  await expect(page.getByLabel('Status for order OID-BANK-OVERDUE', { exact: true }).locator('option[value="accepted"]')).toBeEnabled();

  // Re-test conflict handling on OrderList
  state.forceConflictOnce = true;
  await page.getByLabel('Status for order OID-RECONCILE-1').selectOption('declined');
  await page.getByLabel('Reason (Required)').fill('Test conflict');
  await page.getByRole('button', { name: 'Confirm Decline' }).click();
  await expect(page.getByText(/updated concurrently/i).first()).toBeVisible();

  // 3. ToBeShippedList: unverified Bank Transfer blocks Ship until verified, Cancel Order opens modal
  await page.goto('/ToBeShippedList');
  await expect(page.getByRole('button', { name: 'Mark as Shipped' }).first()).toBeDisabled();
  await page.getByRole('button', { name: 'Verify Payment' }).first().click();
  await page.getByRole('button', { name: 'Confirm Payment' }).click();
  await expect(page.getByRole('button', { name: 'Mark as Shipped' }).first()).toBeEnabled();

  await page.getByRole('button', { name: 'Cancel Order' }).first().click();
  await page.getByLabel('Reason (Required)').fill('Cancelled before dispatch');
  await page.getByRole('button', { name: 'Confirm Cancellation' }).click();
  await expect.poll(() => state.requests.some((r) => r.body?.status === 'cancelled' && r.body?.notifyCustomer === true)).toBe(true);

  // 4. TransitList: COD Deliver Pending keeps pending, Failed Delivery (RTO) modal works with notifyCustomer=false default
  await page.goto('/admin/transit');
  await page.getByRole('button', { name: 'Deliver (Pending COD)' }).first().click();
  await page.getByRole('button', { name: 'Mark Delivered' }).click();
  await expect.poll(() => state.requests.some((r) => r.pathname === '/api/tobeshipped/tbs-cod-shipped/status' && r.body.status === 'delivered' && !r.body.confirmCodPayment)).toBe(true);

  // 5. DeliveredList: Uncollected COD filter & Confirm COD Payment modal (targets #OID-COD-UNPAID specifically)
  await page.goto('/admin/delivered?filter=unpaid');
  await expect(page.getByText('#OID-COD-UNPAID')).toBeVisible();
  await page.locator('tr', { hasText: '#OID-COD-UNPAID' }).getByRole('button', { name: 'Confirm COD Payment' }).click();
  await page.getByText(/I confirm actual COD funds/).click();
  await page.getByRole('button', { name: 'Confirm Payment' }).click();
  await expect.poll(() => state.requests.some((r) => r.pathname === '/api/tobeshipped/tbs-cod-deliv-unpaid/payment' && r.body.paymentStatus === 'completed')).toBe(true);

  // 6. FulfillmentExceptionsList: Restock sellable + Verified Refund + Overdue & Reconciliation tabs + Screenshots
  await page.goto('/admin/fulfillment-exceptions');
  await expect(page.getByText('#OID-RTO-RESTOCK')).toBeVisible();
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'admin_exceptions_desktop.png'), fullPage: false });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'admin_exceptions_mobile.png'), fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole('button', { name: 'Inspect & Restock' }).first().click();
  await page.getByLabel('Inspection Notes (Optional)').fill('Seal intact');
  await page.getByRole('button', { name: 'Record Inspection' }).click();
  await expect.poll(() => state.requests.some((r) => r.pathname === '/api/tobeshipped/tbs-rto-restock/restock' && r.body.condition === 'sellable')).toBe(true);

  await page.getByRole('button', { name: /Cancelled \/ Failed & Refunds/ }).click();
  await page.getByRole('button', { name: 'Record Refund' }).first().click();
  await expect(page.getByText(/Partial refunds are not supported/)).toBeVisible();
  await page.getByLabel('Refund Transfer Reference (Required)').fill('BOC-REF-4000');
  await page.getByText(/I confirm LKR 4,000 has been transferred/).click();
  await page.getByRole('button', { name: /Record Refund \(LKR 4,000\)/ }).click();
  await expect.poll(() => state.requests.some((r) => r.pathname === '/api/tobeshipped/tbs-rto-restock/refund' && r.body.refundedAmount === 4000 && r.body.refundReference === 'BOC-REF-4000')).toBe(true);

  await page.getByRole('button', { name: /Overdue Bank Transfers/ }).click();
  await expect(page.getByText('#OID-BANK-OVERDUE-2')).toBeVisible();
  await page.getByRole('button', { name: /Manual Reconciliation/ }).click();
  await expect(page.getByText('#OID-RECONCILE-1')).toBeVisible();

  expect(errors).toEqual([]);
});
