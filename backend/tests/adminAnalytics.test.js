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
const { getStoreAnalytics, getGa4Analytics, getGa4FullDashboard, parseRange } = await import('../services/adminAnalytics.js');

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

test('GET /api/admin/analytics/ga4 enforces auth/range and getGa4FullDashboard parses realtime + reports', async () => {
  assert.equal((await request(app).get('/api/admin/analytics/ga4')).status, 401);
  assert.equal((await request(app).get('/api/admin/analytics/ga4').set('Cookie', customerCookie)).status, 401);
  assert.equal((await request(app).get('/api/admin/analytics/ga4?range=bad').set('Cookie', adminCookie)).status, 400);

  const unconfiguredRes = await request(app).get('/api/admin/analytics/ga4?range=30d').set('Cookie', adminCookie);
  assert.equal(unconfiguredRes.status, 200);
  assert.equal(unconfiguredRes.body.configured, false);

  const creds = { propertyId: '493465239', clientEmail: 'svc@test.iam.gserviceaccount.com', privateKey: 'key' };
  let batchCalls = 0;
  const full = await getGa4FullDashboard('7d', {
    skipCache: true,
    credentials: creds,
    getAccessToken: async () => 'token',
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.endsWith(':runRealtimeReport')) {
        if (body.minuteRanges) {
          return {
            ok: true,
            json: async () => ({
              rows: [
                { dimensionValues: [{ value: 'last30' }], metricValues: [{ value: '5' }, { value: '14' }, { value: '27' }] },
                { dimensionValues: [{ value: 'last5' }], metricValues: [{ value: '3' }, { value: '8' }, { value: '12' }] },
              ],
            }),
          };
        }
        const dim = body.dimensions?.[0]?.name;
        if (dim === 'minutesAgo') {
          return {
            ok: true,
            json: async () => ({
              rows: [
                { dimensionValues: [{ value: '21' }], metricValues: [{ value: '1' }] },
                { dimensionValues: [{ value: '0' }], metricValues: [{ value: '3' }] },
              ],
            }),
          };
        }
        if (dim === 'unifiedScreenName') {
          return {
            ok: true,
            json: async () => ({
              rows: [{ dimensionValues: [{ value: 'EVOLEXX /' }], metricValues: [{ value: '10' }, { value: '4' }] }],
            }),
          };
        }
        if (dim === 'eventName') {
          return {
            ok: true,
            json: async () => ({
              rows: [{ dimensionValues: [{ value: 'view_item_list' }], metricValues: [{ value: '12' }, { value: '4' }] }],
            }),
          };
        }
        if (dim === 'country') {
          return {
            ok: true,
            json: async () => ({
              rows: [{ dimensionValues: [{ value: 'Sri Lanka' }], metricValues: [{ value: '5' }, { value: '14' }] }],
            }),
          };
        }
        if (dim === 'deviceCategory') {
          return {
            ok: true,
            json: async () => ({
              rows: [{ dimensionValues: [{ value: 'mobile' }], metricValues: [{ value: '4' }] }],
            }),
          };
        }
        // Simulate one partial realtime failure (audienceName) without breaking the response.
        return { ok: false, status: 400 };
      }

      batchCalls += 1;
      if (batchCalls === 1) {
        return {
          ok: true,
          json: async () => ({
            reports: [
              { rows: [{ metricValues: [{ value: '42' }, { value: '30' }, { value: '55' }, { value: '40' }, { value: '0.72' }, { value: '135' }, { value: '140' }, { value: '310' }, { value: '3' }, { value: '45000' }] }] },
              { rows: [{ dimensionValues: [{ value: '20261213' }], metricValues: [{ value: '12' }, { value: '15' }, { value: '40' }, { value: '90' }] }] },
              { rows: [{ dimensionValues: [{ value: 'view_item' }], metricValues: [{ value: '80' }, { value: '32' }] }, { dimensionValues: [{ value: 'purchase' }], metricValues: [{ value: '3' }, { value: '3' }] }] },
              { rows: [{ dimensionValues: [{ value: '/product/item' }, { value: 'EVOLEXX /product/item' }], metricValues: [{ value: '60' }, { value: '30' }, { value: '110' }] }] },
              { rows: [{ dimensionValues: [{ value: 'Organic Search' }, { value: 'google' }, { value: 'organic' }], metricValues: [{ value: '25' }, { value: '20' }, { value: '21' }] }] },
            ],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          reports: [
            { rows: [{ dimensionValues: [{ value: 'Sri Lanka' }], metricValues: [{ value: '38' }, { value: '50' }, { value: '130' }] }] },
            { rows: [{ dimensionValues: [{ value: 'mobile' }, { value: 'Chrome' }], metricValues: [{ value: '28' }, { value: '35' }] }] },
            { rows: [{ dimensionValues: [{ value: '(not set)' }], metricValues: [{ value: '4' }] }, { dimensionValues: [{ value: 'iphone 16' }], metricValues: [{ value: '9' }] }] },
            {
              rows: [
                { dimensionValues: [{ value: '(not set)' }, { value: '(not set)' }], metricValues: [{ value: '10' }, { value: '0' }, { value: '0' }, { value: '0' }, { value: '0' }] },
                { dimensionValues: [{ value: 'iPhone 16 Pro' }, { value: 'Phones' }], metricValues: [{ value: '50' }, { value: '12' }, { value: '5' }, { value: '3' }, { value: '120000' }] },
                { dimensionValues: [{ value: 'Anker Cable' }, { value: '(not set)' }], metricValues: [{ value: '40' }, { value: '4' }, { value: '0' }, { value: '0' }, { value: '0' }] },
              ],
            },
          ],
        }),
      };
    },
  });

  assert.equal(full.configured, true);
  assert.equal(full.realtime.error, null);
  assert.equal(full.realtime.activeUsers30m, 5);
  assert.equal(full.realtime.activeUsers5m, 3);
  assert.equal(full.realtime.pageViews30m, 14);
  assert.equal(full.realtime.eventCount30m, 27);
  assert.equal(full.realtime.perMinute.length, 30);
  assert.equal(full.realtime.perMinute[29].activeUsers, 3);
  assert.equal(full.realtime.pages[0].title, 'EVOLEXX /');
  assert.equal(full.realtime.events[0].name, 'view_item_list');
  assert.equal(full.realtime.countries[0].country, 'Sri Lanka');
  assert.equal(full.realtime.devices[0].device, 'mobile');
  assert.deepEqual(full.realtime.audiences, []);

  assert.equal(full.reports.overview.activeUsers, 42);
  assert.equal(full.reports.overview.newUsers, 30);
  assert.equal(full.reports.overview.purchaseRevenue, 45000);
  assert.equal(full.reports.dailySeries[0].date, '2026-12-13');
  assert.deepEqual(full.reports.funnel, { view_item: 80, add_to_cart: 0, begin_checkout: 0, purchase: 3 });
  assert.equal(full.reports.topChannels[0].channelGroup, 'Organic Search');
  assert.equal(full.reports.tech[0].browser, 'Chrome');
  assert.deepEqual(full.reports.topSearches, [{ term: 'iphone 16', count: 9 }]);
  assert.deepEqual(full.reports.products, [
    {
      name: 'iPhone 16 Pro',
      category: 'Phones',
      viewed: 50,
      addedToCart: 12,
      checkedOut: 5,
      purchased: 3,
      revenue: 120000,
      cartRate: 24,
      purchaseRate: 6,
    },
    {
      name: 'Anker Cable',
      category: 'Uncategorized',
      viewed: 40,
      addedToCart: 4,
      checkedOut: 0,
      purchased: 0,
      revenue: 0,
      cartRate: 10,
      purchaseRate: 0,
    },
  ]);
});
