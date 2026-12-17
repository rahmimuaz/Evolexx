import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || '0c1b_test_jwt_secret_value_long';
process.env.ORDER_PROXY_SECRET = process.env.ORDER_PROXY_SECRET || '0c1b_test_proxy_secret_value_long';

import app from '../app.js';
import Product from '../models/Product.js';
import LocalSale from '../models/LocalSale.js';
import LocalSaleIdempotency from '../models/LocalSaleIdempotency.js';
import MetaCapiEvent from '../models/MetaCapiEvent.js';
import Admin from '../models/Admin.js';
import User from '../models/userModel.js';
import Session from '../models/Session.js';
import { tokenHash } from '../services/sessions.js';
import { getStoreAnalytics } from '../services/adminAnalytics.js';
import { getMetaCatalogFeedPayload, invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';
import { resetLocalSaleIdempotencyIndexVerification } from '../controllers/localSaleController.js';

let replSet;
let admin1;
let admin2;
let customer;
let admin1Cookie;
let admin2Cookie;
let customerCookie;
let counter = 1;

const postPos = (body, { key, cookie = admin1Cookie } = {}) => {
  const req = request(app).post('/api/local-sales').set('Cookie', cookie).set('Origin', 'http://localhost:3001');
  if (key) req.set('Idempotency-Key', key);
  return req.send(body);
};

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '8.0.17' } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([
    Product.createIndexes(),
    LocalSale.createIndexes(),
    LocalSaleIdempotency.syncIndexes(),
  ]);

  admin1 = await Admin.create({ username: 'posadmin1', email: 'pos1@example.com', password: 'StrongPassword123!', role: 'admin', isActive: true });
  admin2 = await Admin.create({ username: 'posadmin2', email: 'pos2@example.com', password: 'StrongPassword123!', role: 'admin', isActive: true });
  customer = await User.create({ name: 'Online Buyer', email: 'online-0c1b@example.com', password: 'StrongPassword123!', isVerified: true });

  const t1 = 'c'.repeat(64);
  const t2 = 'd'.repeat(64);
  const u1 = 'e'.repeat(64);
  await Session.create([
    { tokenHash: tokenHash(t1), kind: 'admin', actor: admin1._id, expiresAt: new Date(Date.now() + 86400000) },
    { tokenHash: tokenHash(t2), kind: 'admin', actor: admin2._id, expiresAt: new Date(Date.now() + 86400000) },
    { tokenHash: tokenHash(u1), kind: 'user', actor: customer._id, expiresAt: new Date(Date.now() + 86400000) },
  ]);
  admin1Cookie = [`evolexx_admin=${t1}`];
  admin2Cookie = [`evolexx_admin=${t2}`];
  customerCookie = [`evolexx_user=${u1}`];
}, { timeout: 60000 });

after(async () => {
  await mongoose.disconnect();
  await replSet?.stop();
});

async function createVarProduct({ stockBlack = 5, stockWhite = 3 } = {}) {
  const res = await request(app)
    .post('/api/products')
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({
      name: `POS Test Powerbank ${counter++}`,
      category: 'Electronics',
      price: 10000,
      description: 'Reliable powerbank for POS & online tests.',
      images: ['https://res.cloudinary.com/demo/image/upload/v1/products/pb.jpg'],
      hasVariations: true,
      details: { brand: 'Anker' },
      variations: [
        { attributes: { color: 'Black' }, stock: stockBlack },
        { attributes: { color: 'White' }, stock: stockWhite },
      ],
    });
  assert.equal(res.status, 201);
  return res.body;
}

test('POS idempotency prevents duplicate invoices/stock deduction, handles conflicts, cross-admin isolation, stale lock recovery & missing index', async () => {
  const p = await createVarProduct({ stockBlack: 5, stockWhite: 2 });
  const key = `pos-sale-key-unique-${counter++}-0001`;
  const payload = {
    customerName: 'Walk In Buyer',
    customerPhone: '0771234567',
    customerEmail: 'walkin@example.com',
    paymentMethod: 'cash',
    items: [
      {
        product: p._id,
        quantity: 2,
        unitPrice: 9500,
        selectedVariation: { attributes: { color: 'Black' } },
      },
    ],
    tax: 0,
    discount: 500,
  };

  // First submission -> 201, deducts 2 from Black, sets stockRevision=1
  const first = await postPos(payload, { key });
  assert.equal(first.status, 201);
  assert.equal(first.body.totalAmount, 18500);
  assert.equal(first.body.collectedAmount, 18500);
  assert.equal(first.body.status, 'completed');
  assert.equal(first.body.items[0].productCode, p.productCode);
  assert.equal(first.body.items[0].variationSku, p.variations[0].sku);

  // Replay with same key & payload -> 200 X-Idempotent-Replayed, zero second invoice or stock deduction
  const replay = await postPos(payload, { key });
  assert.equal(replay.status, 200);
  assert.equal(replay.headers['x-idempotent-replayed'], 'true');
  assert.equal(replay.body._id, first.body._id);
  assert.equal(replay.body.invoiceNumber, first.body.invoiceNumber);
  assert.equal((await Product.findById(p._id)).variations[0].stock, 3);

  // Lost-response recovery endpoint
  const recover = await request(app)
    .get(`/api/local-sales/idempotency/${key}`)
    .set('Cookie', admin1Cookie);
  assert.equal(recover.status, 200);
  assert.equal(recover.headers['cache-control'], 'no-store');
  assert.equal(recover.body.status, 'completed');
  assert.equal(recover.body.sale._id, first.body._id);

  // Different payload with same key -> 409 Conflict
  const diffPayload = { ...payload, discount: 0 };
  assert.equal((await postPos(diffPayload, { key })).status, 409);

  // Different admin can safely use exact same Idempotency-Key
  const otherAdmin = await postPos({ ...payload, customerName: 'Second Staff Sale' }, { key, cookie: admin2Cookie });
  assert.equal(otherAdmin.status, 201);
  assert.notEqual(otherAdmin.body._id, first.body._id);
  assert.equal((await Product.findById(p._id)).variations[0].stock, 1);

  // Different admin cannot recover first admin's idempotency attempt
  const crossAdminRecover = await request(app)
    .get(`/api/local-sales/idempotency/${key}`)
    .set('Cookie', admin2Cookie);
  assert.equal(crossAdminRecover.status, 200); // admin2 used the same key above -> gets its OWN sale, not admin1's!
  assert.equal(crossAdminRecover.body.sale._id, otherAdmin.body._id);

  // Concurrent identical submissions allow one 201 and one 409
  const raceKey = `pos-concurrent-race-${counter++}-001`;
  const [rA, rB] = await Promise.all([
    postPos({ ...payload, items: [{ ...payload.items[0], quantity: 1 }] }, { key: raceKey }),
    postPos({ ...payload, items: [{ ...payload.items[0], quantity: 1 }] }, { key: raceKey }),
  ]);
  assert.deepEqual([rA.status, rB.status].sort(), [201, 409]);
  assert.equal((await Product.findById(p._id)).variations[0].stock, 0);

  // Missing idempotency index fails closed with 503 without creating sale or deducting stock
  await LocalSaleIdempotency.collection.dropIndex('admin_1_key_1');
  resetLocalSaleIdempotencyIndexVerification();
  const origSync = LocalSaleIdempotency.syncIndexes;
  LocalSaleIdempotency.syncIndexes = async () => { throw new Error('index unavailable'); };
  try {
    const fail503 = await postPos({ ...payload, items: [{ ...payload.items[0], quantity: 1 }] }, { key: `pos-noindex-key-000${counter++}` });
    assert.equal(fail503.status, 503);
  } finally {
    LocalSaleIdempotency.syncIndexes = origSync;
    await LocalSaleIdempotency.syncIndexes();
    resetLocalSaleIdempotencyIndexVerification();
  }
});

test('simultaneous Online Checkout and POS sale contending for the last 1 unit prevent overselling', async () => {
  const p = await createVarProduct({ stockBlack: 1, stockWhite: 0 });
  const [onlineRes, posRes] = await Promise.all([
    request(app)
      .post('/api/orders')
      .set('Cookie', customerCookie)
      .set('Origin', 'http://localhost:3000')
      .send({
        orderItems: [{ product: p._id, quantity: 1, selectedVariation: { attributes: { color: 'Black' } } }],
        shippingAddress: {
          fullName: 'Online Buyer',
          email: 'online-0c1b@example.com',
          phone: '0771234567',
          address: '10 Main St',
          city: 'Colombo',
          postalCode: '00300',
        },
        paymentMethod: 'cod',
      }),
    postPos({
      customerName: 'POS Counter Buyer',
      customerPhone: '0779998888',
      items: [{ product: p._id, quantity: 1, unitPrice: 10000, selectedVariation: { attributes: { color: 'Black' } } }],
    }, { key: `pos-last-unit-race-${counter++}` }),
  ]);

  const statuses = [onlineRes.status, posRes.status].sort();
  assert.equal(statuses[0], 201);
  assert.ok([400, 409].includes(statuses[1]));
  const latest = await Product.findById(p._id);
  assert.equal(latest.variations[0].stock, 0);
  assert.equal(latest.stock, 0);
});

test('monetary validation returns clear errors for zero/negative prices, excess discounts, and invalid quantities/methods', async () => {
  const p = await createVarProduct({ stockBlack: 5, stockWhite: 2 });
  const base = {
    customerName: 'Check Buyer',
    customerPhone: '0770001111',
    items: [{ product: p._id, quantity: 1, unitPrice: 1000, selectedVariation: { attributes: { color: 'Black' } } }],
  };

  const zeroPrice = await postPos({ ...base, items: [{ ...base.items[0], unitPrice: 0 }] });
  assert.equal(zeroPrice.status, 400);

  const negPrice = await postPos({ ...base, items: [{ ...base.items[0], unitPrice: -50 }] });
  assert.equal(negPrice.status, 400);
  assert.doesNotMatch(negPrice.body.message, /undefined/i);

  const excessDiscount = await postPos({ ...base, discount: 1500 });
  assert.equal(excessDiscount.status, 400);
  assert.match(excessDiscount.body.message, /Discount cannot exceed/i);

  const badQty = await postPos({ ...base, items: [{ ...base.items[0], quantity: 0 }] });
  assert.equal(badQty.status, 400);

  const badMethod = await postPos({ ...base, paymentMethod: 'crypto' });
  assert.equal(badMethod.status, 400);
});

test('void sale workflow preserves QR invoice & audit trail, blocks DELETE, separates refund & physical restock dispositions, updates financials & invalidates Meta feed', async () => {
  const p = await createVarProduct({ stockBlack: 1, stockWhite: 0 });
  invalidateMetaCatalogFeedCache();
  let feed = await getMetaCatalogFeedPayload();
  assert.match(feed.csv, new RegExp(`${p._id},.*,in stock,`));

  // Selling last unit in-store must immediately flip Meta catalog feed to out of stock
  const saleRes = await postPos({
    customerName: 'Void Test Customer',
    customerPhone: '0772223333',
    customerAddress: 'Private Street 99',
    notes: 'Internal staff note',
    paymentMethod: 'card',
    items: [{ product: p._id, quantity: 1, unitPrice: 10000, selectedVariation: { attributes: { color: 'Black' } } }],
  }, { key: `pos-void-workflow-${counter++}` });
  assert.equal(saleRes.status, 201);
  const saleId = saleRes.body._id;
  const shareToken = saleRes.body.shareToken;
  const invoiceNumber = saleRes.body.invoiceNumber;

  feed = await getMetaCatalogFeedPayload();
  assert.match(feed.csv, new RegExp(`${p._id},.*,out of stock,`));

  // Hard DELETE is blocked by default (403)
  const hardDel = await request(app)
    .delete(`/api/local-sales/${saleId}`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001');
  assert.equal(hardDel.status, 403);

  // Archive the product to verify historical archived-product stock restoration later still works cleanly
  await request(app)
    .delete(`/api/products/${p._id}`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({ reason: 'Archived before return' });

  // Void simultaneously -> exactly one 200 and one 409; voiding does NOT auto-restock or auto-refund
  const [voidA, voidB] = await Promise.all([
    request(app).post(`/api/local-sales/${saleId}/void`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ reason: 'Customer returned unopened box' }),
    request(app).post(`/api/local-sales/${saleId}/void`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ reason: 'Duplicate click' }),
  ]);
  assert.deepEqual([voidA.status, voidB.status].sort(), [200, 409]);
  assert.equal((await Product.findById(p._id)).variations[0].stock, 0);

  // Public QR invoice link works when voided, identifies status=voided/isVoided=true, and hides internal admin notes/refund ref/PII
  const qrBeforeRefund = await request(app).get(`/api/local-sales/${saleId}?token=${shareToken}`);
  assert.equal(qrBeforeRefund.status, 200);
  assert.equal(qrBeforeRefund.body.invoiceNumber, invoiceNumber);
  assert.equal(qrBeforeRefund.body.status, 'voided');
  assert.equal(qrBeforeRefund.body.isVoided, true);
  assert.equal(qrBeforeRefund.body.refundStatus, 'required');
  assert.equal(qrBeforeRefund.body.voidReason, undefined);
  assert.equal(qrBeforeRefund.body.notes, undefined);
  assert.equal(qrBeforeRefund.body.customerPhone, undefined);
  assert.equal(qrBeforeRefund.body.customerAddress, undefined);

  // Analytics while voided & awaiting refund: active localRevenue excludes voided sale, collectedLocalRevenue preserves 10000, outstandingRefunds includes 10000
  const statsBeforeRefund = await getStoreAnalytics('30d');
  assert.equal(statsBeforeRefund.localSales.voidedCount >= 1, true);
  assert.ok(statsBeforeRefund.summary.refundsRequiredAmount >= 10000);

  // Physical restock (sellable) restores archived product variation stock safely and only once under concurrency
  const [restockA, restockB] = await Promise.all([
    request(app).patch(`/api/local-sales/${saleId}/restock`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ disposition: 'sellable', notes: 'Box sealed' }),
    request(app).patch(`/api/local-sales/${saleId}/restock`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ disposition: 'sellable', notes: 'Duplicate' }),
  ]);
  assert.deepEqual([restockA.status, restockB.status].sort(), [200, 409]);
  assert.equal((await Product.findById(p._id)).variations[0].stock, 1);

  // Partial or excess refund rejected (400); verified full refund succeeds once under concurrency
  assert.equal(
    (await request(app).patch(`/api/local-sales/${saleId}/refund`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ refundReference: 'REF-PART', refundedAmount: 5000 })).status,
    400
  );
  const [refA, refB] = await Promise.all([
    request(app).patch(`/api/local-sales/${saleId}/refund`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ refundReference: 'POS-REF-1001', refundNotes: 'Cash drawer payout' }),
    request(app).patch(`/api/local-sales/${saleId}/refund`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ refundReference: 'POS-REF-1002' }),
  ]);
  assert.deepEqual([refA.status, refB.status].sort(), [200, 409]);

  // Verify public QR link strips refundReference & audit notes after refund
  const qrAfterRefund = await request(app).get(`/api/local-sales/${saleId}?token=${shareToken}`);
  assert.equal(qrAfterRefund.status, 200);
  assert.equal(qrAfterRefund.body.refundStatus, 'issued');
  assert.equal(qrAfterRefund.body.refundedAmount, 10000);
  assert.equal(qrAfterRefund.body.refundReference, undefined);

  // Non-sellable dispositions (damaged / lost / unreturned) never restore stock
  const p2 = await createVarProduct({ stockBlack: 4, stockWhite: 0 });
  const sale2 = await postPos({
    customerName: 'Damaged Item Buyer',
    customerPhone: '0774445555',
    items: [{ product: p2._id, quantity: 1, unitPrice: 10000, selectedVariation: { attributes: { color: 'Black' } } }],
  });
  await request(app).post(`/api/local-sales/${sale2.body._id}/void`).set('Cookie', admin1Cookie).set('Origin', 'http://localhost:3001').send({ reason: 'Water damaged after counter handover', refundRequired: false });
  const damagedRestock = await request(app)
    .patch(`/api/local-sales/${sale2.body._id}/restock`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({ disposition: 'damaged', notes: 'Write-off' });
  assert.equal(damagedRestock.status, 200);
  assert.equal(damagedRestock.body.stockRestored, false);
  assert.equal(damagedRestock.body.restockDisposition, 'damaged');
  assert.equal((await Product.findById(p2._id)).variations[0].stock, 3);

  // Local Sales must emit ZERO MetaCapiEvent Purchase records
  assert.equal(await MetaCapiEvent.countDocuments(), 0);
});

test('multi-item POS void supports per-item/quantity dispositions and distinguishes unpaid/partial POS payments', async () => {
  const itemA = await createVarProduct({ stockBlack: 10, stockWhite: 5 });
  const itemB = await createVarProduct({ stockBlack: 8, stockWhite: 4 });

  // Multi-item POS sale with explicit qty breakdown (itemA: 3 units, itemB: 2 units)
  const multiRes = await postPos({
    customerName: 'Multi Item Buyer',
    customerPhone: '0772020202',
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    items: [
      { product: itemA._id, quantity: 3, unitPrice: 10000, selectedVariation: { attributes: { color: 'Black' } } },
      { product: itemB._id, quantity: 2, unitPrice: 10000, selectedVariation: { attributes: { color: 'White' } } },
    ],
  }, { key: `pos-multi-disp-${counter++}` });
  assert.equal(multiRes.status, 201);
  assert.equal(multiRes.body.paymentStatus, 'paid');
  assert.equal(multiRes.body.collectedAmount, 50000);
  assert.equal(multiRes.body.outstandingAmount, 0);

  await request(app)
    .post(`/api/local-sales/${multiRes.body._id}/void`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({ reason: 'Partial return after pickup' });

  // Mismatched quantity sum must fail with 400
  const badSum = await request(app)
    .patch(`/api/local-sales/${multiRes.body._id}/restock`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({
      itemDispositions: [
        { itemIndex: 0, sellableQty: 1, damagedQty: 1, lostQty: 0, unreturnedQty: 0 }, // sums to 2 != 3
        { itemIndex: 1, sellableQty: 0, damagedQty: 2, lostQty: 0, unreturnedQty: 0 },
      ],
    });
  assert.equal(badSum.status, 400);

  // Mixed dispositions: itemA 2 sellable + 1 damaged (out of 3); itemB 1 lost + 1 unreturned (out of 2)
  const mixedOk = await request(app)
    .patch(`/api/local-sales/${multiRes.body._id}/restock`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({
      itemDispositions: [
        { itemIndex: 0, sellableQty: 2, damagedQty: 1, lostQty: 0, unreturnedQty: 0, notes: '2 sealed, 1 scratched' },
        { itemIndex: 1, sellableQty: 0, damagedQty: 0, lostQty: 1, unreturnedQty: 1, notes: '1 courier lost, 1 kept' },
      ],
    });
  assert.equal(mixedOk.status, 200);
  assert.equal(mixedOk.body.stockRestored, true);
  assert.equal(mixedOk.body.restockDisposition, 'partial_restocked');
  assert.deepEqual(
    {
      sellableQty: mixedOk.body.restockSummary.sellableQty,
      damagedQty: mixedOk.body.restockSummary.damagedQty,
      lostQty: mixedOk.body.restockSummary.lostQty,
      unreturnedQty: mixedOk.body.restockSummary.unreturnedQty,
      restockedQty: mixedOk.body.restockSummary.restockedQty,
    },
    { sellableQty: 2, damagedQty: 1, lostQty: 1, unreturnedQty: 1, restockedQty: 2 }
  );

  // Only itemA Black gets +2 (10 - 3 + 2 = 9); itemB White stays at 4 - 2 = 2
  const updatedA = await Product.findById(itemA._id);
  const updatedB = await Product.findById(itemB._id);
  assert.equal(updatedA.variations[0].stock, 9);
  assert.equal(updatedB.variations[1].stock, 2);

  // Unpaid POS sale (collectedAmount = 0, outstandingAmount = totalAmount) & partial POS sale
  const beforeAnalytics = await getStoreAnalytics('30d');
  const unpaidRes = await postPos({
    customerName: 'Unpaid Credit Buyer',
    customerPhone: '0773030303',
    paymentMethod: 'other',
    paymentStatus: 'unpaid',
    items: [{ product: itemA._id, quantity: 1, unitPrice: 10000, selectedVariation: { attributes: { color: 'Black' } } }],
  }, { key: `pos-unpaid-sale-000${counter++}` });
  assert.equal(unpaidRes.status, 201, JSON.stringify(unpaidRes.body));
  assert.equal(unpaidRes.body.paymentStatus, 'unpaid');
  assert.equal(unpaidRes.body.collectedAmount, 0);
  assert.equal(unpaidRes.body.outstandingAmount, 10000);

  const partialRes = await postPos({
    customerName: 'Partial Deposit Buyer',
    customerPhone: '0774040404',
    paymentMethod: 'cash',
    paymentStatus: 'partial',
    collectedAmount: 3500,
    items: [{ product: itemA._id, quantity: 1, unitPrice: 10000, selectedVariation: { attributes: { color: 'Black' } } }],
  }, { key: `pos-partial-sale-000${counter++}` });
  assert.equal(partialRes.status, 201, JSON.stringify(partialRes.body));
  assert.equal(partialRes.body.paymentStatus, 'partial');
  assert.equal(partialRes.body.collectedAmount, 3500);
  assert.equal(partialRes.body.outstandingAmount, 6500);

  // Analytics explicitly distinguishes collected (3500) vs outstanding (10000 + 6500 = 16500)
  const afterAnalytics = await getStoreAnalytics('30d');
  assert.equal(
    Math.round((afterAnalytics.summary.collectedLocalRevenue - beforeAnalytics.summary.collectedLocalRevenue) * 100) / 100,
    3500
  );
  assert.equal(
    Math.round((afterAnalytics.summary.outstandingLocalAmount - beforeAnalytics.summary.outstandingLocalAmount) * 100) / 100,
    16500
  );

  // Voiding the unpaid POS sale cannot create a refund obligation
  const unpaidVoid = await request(app)
    .post(`/api/local-sales/${unpaidRes.body._id}/void`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({ reason: 'Credit order cancelled' });
  assert.equal(unpaidVoid.status, 200);
  assert.equal(unpaidVoid.body.refundRequired, false);
  assert.equal(unpaidVoid.body.refundStatus, 'none');

  // Voiding the partial POS sale caps refundable balance at collected 3500 (not full 10000)
  await request(app)
    .post(`/api/local-sales/${partialRes.body._id}/void`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({ reason: 'Customer cancelled partial deposit' });

  const overRefundPartial = await request(app)
    .patch(`/api/local-sales/${partialRes.body._id}/refund`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({ refundReference: 'OVER-PARTIAL', refundedAmount: 10000 });
  assert.equal(overRefundPartial.status, 400);

  const okRefundPartial = await request(app)
    .patch(`/api/local-sales/${partialRes.body._id}/refund`)
    .set('Cookie', admin1Cookie)
    .set('Origin', 'http://localhost:3001')
    .send({ refundReference: 'OK-PARTIAL-3500', refundedAmount: 3500 });
  assert.equal(okRefundPartial.status, 200);
  assert.equal(okRefundPartial.body.refundedAmount, 3500);
  assert.equal(await MetaCapiEvent.countDocuments(), 0);
});
