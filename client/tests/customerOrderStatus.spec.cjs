const { test, expect } = require('@playwright/test');
const path = require('path');

const ARTIFACT_DIR = '/Users/rahmimuaz/.gemini/antigravity/brain/a587e973-e8c1-4643-a22f-1a6e05a09925';

const CUSTOMER = {
  _id: '6975ca688bfcea629f5f52f1',
  name: 'Nadia Customer',
  email: 'nadia-buyer@example.com',
  token: 'user-session',
};

const CANCELLED_PREPAID = {
  _id: '6975ca688bfcea629f5f5301',
  orderId: '6975ca688bfcea629f5f5401',
  orderNumber: 'OID-CANCEL-01',
  customerName: 'Nadia Customer',
  address: '12 Lake Road',
  city: 'Colombo',
  postalCode: '00300',
  mobileNumber: '0771234567',
  shippingAddress: {
    fullName: 'Nadia Customer',
    address: '12 Lake Road',
    city: 'Colombo',
    postalCode: '00300',
    phone: '0771234567',
  },
  paymentMethod: 'bank_transfer',
  paymentStatus: 'completed',
  isPaid: true,
  paidAt: '2026-12-14T10:00:00.000Z',
  status: 'cancelled',
  placedAt: '2026-12-14T09:00:00.000Z',
  acceptedAt: '2026-12-14T11:00:00.000Z',
  cancelledAt: '2026-12-15T12:00:00.000Z',
  cancellationReason: 'Customer requested cancellation before dispatch',
  refundRequired: true,
  refundStatus: 'required',
  refundRequiredAt: '2026-12-15T12:00:00.000Z',
  totalPrice: 4500,
  orderItems: [{ _id: 'i1', name: 'Anker MagSafe Bank', quantity: 1, price: 4500 }],
  createdAt: '2026-12-14T09:00:00.000Z',
};

const FAILED_DELIVERY_REFUNDED = {
  _id: '6975ca688bfcea629f5f5302',
  orderId: '6975ca688bfcea629f5f5402',
  orderNumber: 'OID-RTO-02',
  customerName: 'Nadia Customer',
  address: '12 Lake Road',
  city: 'Colombo',
  postalCode: '00300',
  mobileNumber: '0771234567',
  shippingAddress: {
    fullName: 'Nadia Customer',
    address: '12 Lake Road',
    city: 'Colombo',
    postalCode: '00300',
    phone: '0771234567',
  },
  paymentMethod: 'bank_transfer',
  paymentStatus: 'completed',
  isPaid: true,
  paidAt: '2026-12-13T10:00:00.000Z',
  status: 'failed_delivery',
  placedAt: '2026-12-13T09:00:00.000Z',
  acceptedAt: '2026-12-13T11:00:00.000Z',
  shippedAt: '2026-12-14T09:00:00.000Z',
  failedDeliveryAt: '2026-12-15T16:00:00.000Z',
  cancellationReason: 'Recipient unreachable on 3 delivery attempts',
  refundRequired: true,
  refundStatus: 'issued',
  refundedAmount: 6200,
  refundedAt: '2026-12-16T09:00:00.000Z',
  totalPrice: 6200,
  orderItems: [{ _id: 'i2', name: 'Soundcore Liberty', quantity: 1, price: 6200 }],
  createdAt: '2026-12-13T09:00:00.000Z',
};

const DELIVERED_COD_UNPAID = {
  _id: '6975ca688bfcea629f5f5303',
  orderId: '6975ca688bfcea629f5f5403',
  orderNumber: 'OID-COD-DELIV-03',
  customerName: 'Nadia Customer',
  address: '12 Lake Road',
  city: 'Colombo',
  postalCode: '00300',
  mobileNumber: '0771234567',
  paymentMethod: 'cod',
  paymentStatus: 'pending',
  isPaid: false,
  status: 'delivered',
  deliveredAt: '2026-12-16T08:00:00.000Z',
  totalPrice: 2900,
  orderItems: [{ _id: 'i3', name: 'USB-C Cable', quantity: 1, price: 2900 }],
  createdAt: '2026-12-12T08:00:00.000Z',
};

const LEGACY_PENDING = {
  _id: '6975ca688bfcea629f5f5404',
  orderNumber: 'OID-LEGACY-04',
  shippingAddress: { fullName: 'Nadia Customer', address: '12 Lake Road', city: 'Colombo', postalCode: '00300', phone: '0771234567' },
  paymentMethod: 'cod',
  paymentStatus: 'pending',
  status: 'pending',
  totalPrice: 1800,
  orderItems: [{ _id: 'i4', name: 'Screen Protector', quantity: 1, price: 1800 }],
  createdAt: '2026-12-10T08:00:00.000Z',
};

async function installStorefrontOrderMocks(page) {
  await page.addInitScript(() => localStorage.setItem('userInfo', JSON.stringify({ _id: '6975ca688bfcea629f5f52f1', name: 'Nadia Customer', email: 'nadia-buyer@example.com' })));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const pathName = url.pathname;
    if (pathName === '/api/users/me') {
      return route.fulfill({ json: CUSTOMER });
    }
    if (pathName === '/api/orders/myorders') {
      return route.fulfill({ json: [LEGACY_PENDING] });
    }
    if (pathName === '/api/tobeshipped/myorders') {
      return route.fulfill({ json: [CANCELLED_PREPAID, FAILED_DELIVERY_REFUNDED, DELIVERED_COD_UNPAID] });
    }
    if (pathName === '/api/returns/my') {
      return route.fulfill({ json: [] });
    }
    if (
      pathName === `/api/orders/${CANCELLED_PREPAID.orderId}` ||
      pathName === `/api/orders/${CANCELLED_PREPAID._id}` ||
      pathName === `/api/tobeshipped/order/${CANCELLED_PREPAID._id}`
    ) {
      return route.fulfill({ json: CANCELLED_PREPAID });
    }
    if (pathName === `/api/orders/${FAILED_DELIVERY_REFUNDED.orderId}` || pathName === `/api/tobeshipped/order/${FAILED_DELIVERY_REFUNDED._id}`) {
      return route.fulfill({ json: FAILED_DELIVERY_REFUNDED });
    }
    if (pathName === `/api/tobeshipped/order/${DELIVERED_COD_UNPAID._id}`) {
      return route.fulfill({ json: DELIVERED_COD_UNPAID });
    }
    if (pathName === `/api/orders/${LEGACY_PENDING._id}`) {
      return route.fulfill({ json: LEGACY_PENDING });
    }
    if (pathName === '/api/products') {
      return route.fulfill({ json: [] });
    }
    return route.fulfill({ json: [] });
  });
}

test('customer MyOrders, OrderDetails, and ToBeShippedDetailScreen render Phase 0B terminal statuses and refunds cleanly', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await installStorefrontOrderMocks(page);

  // 1. MyOrders Desktop: Cancelled prepaid with Refund Required
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/my-orders');
  await expect(page.getByText('Order Cancelled')).toBeVisible();
  await expect(page.getByText(/EST: 4 days/)).toHaveCount(0);
  await expect(page.getByTestId('sidebar-refund-notice')).toContainText('Refund Required: Rs. 4,500.00');
  await expect(page.getByText('Customer requested cancellation before dispatch')).toBeVisible();
  await expect(page.getByRole('button', { name: /Request Return/i })).toHaveCount(0);
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'client_myorders_desktop.png'), fullPage: false });

  // Switch to Failed Delivery + Refund Issued
  await page.locator('.parcel-row', { hasText: 'OID-RTO-02' }).click();
  await expect(page.locator('.order-tracking-subtitle')).toHaveText('Delivery Failed');
  await expect(page.getByText('Failed_delivery')).toHaveCount(0);
  await expect(page.getByTestId('sidebar-refund-notice')).toContainText('Refund Issued: Rs. 6,200.00');
  await expect(page.getByRole('button', { name: /Request Return/i })).toHaveCount(0);

  // Switch to Delivered unpaid COD -> keeps status Delivered & Payment separate ('Awaiting Payment Confirmation') and preserves Request Return
  await page.locator('.parcel-row', { hasText: 'OID-COD-DELIV-03' }).click();
  await expect(page.getByTestId('sidebar-order-status-summary')).toContainText('Delivered');
  await expect(page.getByTestId('sidebar-order-status-summary')).toContainText('Awaiting Payment Confirmation');
  await expect(page.getByTestId('sidebar-refund-notice')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Request Return/i })).toBeVisible();

  // Switch back to Cancelled for mobile MyOrders screenshot
  await page.locator('.parcel-row', { hasText: 'OID-CANCEL-01' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'client_myorders_mobile.png'), fullPage: false });

  // 2. OrderDetails (/order/:id) for Cancelled Prepaid Order
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/order/${CANCELLED_PREPAID.orderId}`);
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('3-7 days')).toHaveCount(0);
  await expect(page.getByTestId('od-refund-banner')).toContainText('Refund Required: Rs. 4,500.00');
  await expect(page.getByTestId('od-reason-banner')).toContainText('Customer requested cancellation before dispatch');
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'client_order_detail_desktop.png'), fullPage: false });

  // 3. ToBeShippedDetailScreen (/tobeshipped/order/:id) for Failed Delivery + Refund Issued (mobile screenshot)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/tobeshipped/order/${FAILED_DELIVERY_REFUNDED._id}`);
  await expect(page.getByText('Delivery Failed', { exact: true })).toBeVisible();
  await expect(page.getByText('Failed_delivery')).toHaveCount(0);
  await expect(page.getByTestId('tbs-refund-banner')).toContainText('Refund Issued: Rs. 6,200.00');
  await expect(page.getByRole('button', { name: 'Back to My Orders' })).toBeVisible();
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'client_shipment_detail_mobile.png'), fullPage: false });

  expect(errors).toEqual([]);
});
