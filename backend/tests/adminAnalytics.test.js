import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-that-is-32-chars-minimum';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:3001';
process.env.ALLOW_TEST_DB = 'true';

const { default: app } = await import('../app.js');
const { default: User } = await import('../models/userModel.js');
const { default: Admin } = await import('../models/Admin.js');
const { default: Product } = await import('../models/Product.js');
const { default: Order } = await import('../models/Order.js');
const { default: ToBeShipped } = await import('../models/ToBeShipped.js');
const { default: LocalSale } = await import('../models/LocalSale.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { issueSession } = await import('../services/sessions.js');
const { getStoreAnalytics, getGa4Analytics, parseRange } = await import('../services/adminAnalytics.js');

const cookieHeader = (setCookies) => setCookies.map((c) => c.split(';')[0]).join('; ');
const address = { fullName: 'Customer', email: 'shopper@example.com', address: '123 Street', city: 'Colombo', postalCode: '00100', phone: '0771234567' };

let repl;
let customerCookie;
let adminCookie;
let customer;
let productA;
let productB;

before(async () => {
  repl = await MongoMemoryServer.create({ binary: { version: '8.0.17' } });
  await mongoose.connect(repl.getUri());
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  customer = await User.create({ name: 'Shopper', email: 'shopper@example.com', password: 'test-password-long', emailVerified: true });
  const admin = await Admin.create({ username: 'owner', email: 'owner@example.com', password: 'test-password-long', role: 'super_admin' });
  const cRes = { cookies: [], cookie(n, v) { this.cookies.push(`${n}=${v}`); } };
  await issueSession(cRes, customer, 'user');
  customerCookie = cookieHeader(cRes.cookies);
  const aRes = { cookies: [], cookie(n, v) { this.cookies.push(`${n}=${v}`); } };
  await issueSession(aRes, admin, 'admin');
  adminCookie = cookieHeader(aRes.cookies);

  productA = await Product.create({ name: 'Phone A', category: 'Other', price: 1000, stock: 3, description: 'Low stock phone', details: { brand: 'Test' } });
  productB = await Product.create({ name: 'Cable B', category: 'Other', price: 500, stock: 0, description: 'Out of stock cable', details: { brand: 'Test' } });

  // Order 1: pending COD (1000)
  await Order.create({
    orderNumber: 'OID-1001', user: customer._id,
    orderItems: [{ product: productA._id, quantity: 1, price: 1000 }],
    shippingAddress: address, paymentMethod: 'cod', totalPrice: 1000, status: 'pending', paymentStatus: 'pending',
  });
  // Order 2: accepted & delivered via ToBeShipped (2000) - present in both collections to test dedup
  const order2 = await Order.create({
    orderNumber: 'OID-1002', user: customer._id,
    orderItems: [{ product: productA._id, quantity: 2, price: 1000 }],
    shippingAddress: address, paymentMethod: 'bank_transfer', totalPrice: 2000, status: 'accepted', paymentStatus: 'completed', isPaid: true,
  });
  await ToBeShipped.create({
    orderId: order2._id, user: customer._id, orderNumber: 'OID-1002',
    customerName: 'Shopper', email: 'shopper@example.com', mobileNumber: '0771234567',
    address: '123 Street', city: 'Colombo', postalCode: '00100',
    paymentMethod: 'bank_transfer', paymentStatus: 'completed', totalPrice: 2000, status: 'delivered',
    orderItems: [{ name: 'Phone A', product: productA._id, quantity: 2, price: 1000 }],
  });
  // Order 3: declined (should not count in placed/paid revenue)
  await Order.create({
    orderNumber: 'OID-1003', user: customer._id,
    orderItems: [{ product: productB._id, quantity: 1, price: 500 }],
    shippingAddress: address, paymentMethod: 'cod', totalPrice: 500, status: 'declined', paymentStatus: 'failed',
  });

  await LocalSale.create({
    customerName: 'Walk-in', customerPhone: '0770000000', paymentMethod: 'cash',
    items: [{ product: productB._id, productName: 'Cable B', quantity: 3, unitPrice: 500, totalPrice: 1500 }],
    subtotal: 1500, totalAmount: 1500,
  });

  await ReturnRequest.create({
    orderId: order2._id, orderType: 'Order', user: customer._id, orderNumber: 'OID-1002',
    items: [{ product: productA._id, name: 'Phone A', quantity: 1, price: 1000 }],
    reason: 'defective', status: 'refunded', totalRefundAmount: 1000,
  });
});

after(async () => {
  await mongoose.disconnect();
  if (repl) await repl.stop();
});

test('GET /api/admin/analytics requires admin authentication and validates range', async () => {
  assert.equal((await request(app).get('/api/admin/analytics')).status, 401);
  assert.equal((await request(app).get('/api/admin/analytics').set('Cookie', customerCookie)).status, 401);
  assert.equal((await request(app).get('/api/admin/analytics?range=invalid').set('Cookie', adminCookie)).status, 400);
  assert.equal((await request(app).get('/api/admin/analytics?range=all').set('Cookie', adminCookie)).status, 400);

  const res = await request(app).get('/api/admin/analytics?range=30d').set('Cookie', adminCookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.range, '30d');
  assert.equal(res.body.summary.onlineOrders, 3);
  assert.equal(res.body.ga4.configured, false);
});

test('reporting windows use whole Asia/Colombo days and a bounded 365-day maximum', () => {
  const window = parseRange('7d', new Date('2026-12-14T20:00:00Z'));
  assert.equal(window.startDate, '2026-12-09');
  assert.equal(window.endDate, '2026-12-15');
  assert.equal(window.since.toISOString(), '2026-12-08T18:30:00.000Z');
  assert.equal(window.until.toISOString(), '2026-12-15T18:30:00.000Z');
  assert.equal(parseRange('365d', new Date('2026-12-14T00:00:00Z')).days, 365);
});

test('store analytics deduplicates Order/ToBeShipped and separates revenue states', async () => {
  const data = await getStoreAnalytics('30d');
  assert.equal(data.summary.totalProducts, 2);
  assert.equal(data.summary.lowStockProducts, 1);
  assert.equal(data.summary.outOfStockProducts, 1);
  assert.equal(data.summary.totalUsers, 1);
  assert.equal(data.onlineOrders.byStatus.pending, 1);
  assert.equal(data.onlineOrders.byStatus.delivered, 1);
  assert.equal(data.onlineOrders.byStatus.declined, 1);
  assert.equal(data.onlineOrders.byStatus.accepted, 0);
  // OID-1001 (1000) + OID-1002 (2000) = 3000 (OID-1002 not double-counted; OID-1003 excluded)
  assert.equal(data.summary.placedRevenue, 3000);
  assert.equal(data.summary.paidRevenue, 2000);
  assert.equal(data.summary.deliveredRevenue, 2000);
  assert.equal(data.summary.localRevenue, 1500);
  assert.equal(data.summary.refundedAmount, 1000);
  assert.equal(data.summary.grossRevenue, 4500);
  assert.equal(data.summary.netCollectedRevenue, 2500);
  assert.equal(data.topProducts[0].units, 3);
});

test('GA4 analytics parses batchRunReports and handles errors gracefully', async () => {
  const creds = { propertyId: '493465239', clientEmail: 'svc@test.iam.gserviceaccount.com', privateKey: 'key' };
  let requestedRange;
  const ok = await getGa4Analytics('7d', {
    skipCache: true,
    credentials: creds,
    getAccessToken: async () => 'token',
    fetchImpl: async (_url, options) => {
      requestedRange = JSON.parse(options.body).requests[0].dateRanges[0];
      return ({
      ok: true,
      json: async () => ({
        reports: [
          { rows: [{ metricValues: [{ value: '42' }, { value: '55' }, { value: '120' }, { value: '3' }, { value: '45000' }] }] },
          { rows: [{ dimensionValues: [{ value: 'view_item' }], metricValues: [{ value: '80' }] }, { dimensionValues: [{ value: 'add_to_cart' }], metricValues: [{ value: '18' }] }, { dimensionValues: [{ value: 'purchase' }], metricValues: [{ value: '3' }] }] },
          { rows: [{ dimensionValues: [{ value: '/product/item' }], metricValues: [{ value: '60' }, { value: '30' }] }] },
          { rows: [{ dimensionValues: [{ value: 'google' }, { value: 'organic' }], metricValues: [{ value: '25' }, { value: '20' }] }] },
          { rows: [{ dimensionValues: [{ value: '(not set)' }], metricValues: [{ value: '10' }] }, { dimensionValues: [{ value: 'iphone 16' }], metricValues: [{ value: '7' }] }] },
        ],
      }),
      });
    },
  });
  assert.equal(ok.configured, true);
  assert.equal(requestedRange.startDate, parseRange('7d').startDate);
  assert.equal(requestedRange.endDate, parseRange('7d').endDate);
  assert.deepEqual(ok.overview, { activeUsers: 42, sessions: 55, pageViews: 120, purchases: 3, purchaseRevenue: 45000 });
  assert.deepEqual(ok.funnel, { view_item: 80, add_to_cart: 18, begin_checkout: 0, purchase: 3 });
  assert.deepEqual(ok.topSearches, [{ term: 'iphone 16', count: 7 }]);

  const failed = await getGa4Analytics('7d', {
    skipCache: true,
    credentials: creds,
    getAccessToken: async () => 'token',
    fetchImpl: async () => ({ ok: false, status: 403 }),
  });
  assert.equal(failed.configured, true);
  assert.match(failed.error, /403/);
});
