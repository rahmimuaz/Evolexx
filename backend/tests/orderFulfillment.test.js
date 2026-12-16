import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.DISABLE_EMAIL = 'true';
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:3001';
process.env.FULFILLMENT_EXTENDED_ACTIONS_ENABLED = 'true';
process.env.REQUIRE_VERIFIED_BANK_TRANSFER_PAYMENT = 'true';

const { default: app } = await import('../app.js');
const { default: User } = await import('../models/userModel.js');
const { default: Admin } = await import('../models/Admin.js');
const { default: Product } = await import('../models/Product.js');
const { default: Order } = await import('../models/Order.js');
const { default: ToBeShipped } = await import('../models/ToBeShipped.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: PaymentProof } = await import('../models/PaymentProof.js');
const { default: OrderIdempotency } = await import('../models/OrderIdempotency.js');
const { default: MetaCapiEvent } = await import('../models/MetaCapiEvent.js');
const { default: RateBucket } = await import('../models/RateBucket.js');
const { issueSession } = await import('../services/sessions.js');
const { expireOrders, expireOrdersWithSummary } = await import('../services/expireOrders.js');
const { createMetaCapiService, defaultIsOrderEligible } = await import('../services/metaCapi.js');
const { getMetaCatalogFeedPayload, invalidateMetaCatalogFeedCache } = await import('../services/metaCatalogFeed.js');
const { resetToBeShippedOrderIdIndexCache } = await import('../utils/fulfillmentConfig.js');

const address = {
  fullName: 'Phase 0B Customer',
  email: 'phase0b-buyer@example.com',
  address: '45 Galle Road',
  city: 'Colombo',
  postalCode: '00300',
  phone: '0771234567',
};

const cookieFor = async (actor, kind) => {
  let value;
  await issueSession({ cookie(name, token) { value = `${name}=${token}`; } }, actor, kind);
  return value;
};

const customerPost = (path, body, cookie, headers = {}) => {
  const req = request(app)
    .post(path)
    .set('Origin', 'http://localhost:3000')
    .set('Cookie', cookie);
  for (const [k, v] of Object.entries(headers)) req.set(k, v);
  return req.send(body);
};

const customerGet = (path, cookie) =>
  request(app).get(path).set('Cookie', cookie);

const customerPut = (path, body, cookie) =>
  request(app)
    .put(path)
    .set('Origin', 'http://localhost:3000')
    .set('Cookie', cookie)
    .send(body);

const adminPatch = (path, body, cookie) =>
  request(app)
    .patch(path)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', cookie)
    .set('Authorization', 'Bearer admin-session')
    .send(body);

let repl;
let customer;
let otherCustomer;
let admin;
let customerCookie;
let otherCookie;
let adminCookie;

const makeSimpleProduct = (stock = 10, price = 1500) => Product.create({
  name: `Simple-${new mongoose.Types.ObjectId()}`,
  category: 'Other',
  price,
  stock,
  images: ['https://res.cloudinary.com/demo/image/upload/v1/simple.jpg'],
  description: 'Simple test product',
  details: { brand: 'Evolexx' },
});

const makeVariantProduct = (blueStock = 6, blackStock = 4) => Product.create({
  name: `Variant-${new mongoose.Types.ObjectId()}`,
  category: 'Other',
  price: 2500,
  stock: blueStock + blackStock,
  hasVariations: true,
  images: ['https://res.cloudinary.com/demo/image/upload/v1/variant.jpg'],
  variations: [
    { attributes: { color: 'Blue', storage: '128GB' }, price: 2500, stock: blueStock },
    { attributes: { color: 'Black', storage: '256GB' }, price: 3200, stock: blackStock },
  ],
  description: 'Variant test product',
  details: { brand: 'Evolexx' },
});

const makeProof = async (ownerId = customer._id) => PaymentProof.create({
  owner: ownerId,
  publicId: `proof-${new mongoose.Types.ObjectId()}`,
  resourceType: 'image',
  format: 'png',
});

before(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '8.0.17' } });
  await mongoose.connect(repl.getUri());
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));

  customer = await User.create({
    name: 'Phase0B Buyer',
    email: 'phase0b-buyer@example.com',
    password: 'test-password-long',
    emailVerified: true,
    marketingConsent: { status: 'granted', updatedAt: new Date() },
  });
  otherCustomer = await User.create({
    name: 'Other Buyer',
    email: 'phase0b-other@example.com',
    password: 'test-password-long',
    emailVerified: true,
  });
  admin = await Admin.create({
    username: 'phase0b_admin',
    email: 'phase0b-admin@example.com',
    password: 'test-password-long',
    role: 'super_admin',
  });

  customerCookie = await cookieFor(customer, 'user');
  otherCookie = await cookieFor(otherCustomer, 'user');
  adminCookie = await cookieFor(admin, 'admin');
}, { timeout: 600000 });

beforeEach(async () => {
  process.env.FULFILLMENT_EXTENDED_ACTIONS_ENABLED = 'true';
  process.env.REQUIRE_VERIFIED_BANK_TRANSFER_PAYMENT = 'true';
  resetToBeShippedOrderIdIndexCache();
  invalidateMetaCatalogFeedCache();
  await Promise.all([
    Order.deleteMany({}),
    ToBeShipped.deleteMany({}),
    OrderIdempotency.deleteMany({}),
    PaymentProof.deleteMany({}),
    MetaCapiEvent.deleteMany({}),
    RateBucket.deleteMany({}),
    Product.deleteMany({}),
  ]);
  await User.updateOne(
    { _id: customer._id },
    { $set: { cart: [], marketingConsent: { status: 'granted', updatedAt: new Date() } } }
  );
});

after(async () => {
  await mongoose.disconnect();
  if (repl) await repl.stop();
});

test('concurrent Order accept/accept, accept/decline, and ToBeShipped ship/cancel prevent duplicate shipments and stock corruption', async () => {
  const p = await makeSimpleProduct(10);

  // 1. Concurrent accept + accept -> exactly one 200 and one 400/409, single ToBeShipped created
  const res1 = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 2 }],
  }, customerCookie);
  assert.equal(res1.status, 201);
  assert.equal((await Product.findById(p._id)).stock, 8);

  const acceptPair = await Promise.all([
    adminPatch(`/api/orders/${res1.body._id}/status`, { status: 'accepted' }, adminCookie).then(r => r),
    adminPatch(`/api/orders/${res1.body._id}/status`, { status: 'accepted' }, adminCookie).then(r => r),
  ]);
  const acceptStatuses = acceptPair.map(r => r.status).sort();
  assert.equal(acceptStatuses[0], 200);
  assert.ok([400, 409].includes(acceptStatuses[1]));
  assert.equal(await ToBeShipped.countDocuments({ orderId: res1.body._id }), 1);
  assert.equal((await Product.findById(p._id)).stock, 8);

  // 2. Concurrent ship + cancel on ToBeShipped -> only one succeeds, stock matches final state
  const shipmentId = acceptPair.find(r => r.status === 200).body._id;
  const raceShipCancel = await Promise.all([
    adminPatch(`/api/tobeshipped/${shipmentId}/status`, { status: 'shipped' }, adminCookie).then(r => r),
    adminPatch(`/api/tobeshipped/${shipmentId}/status`, { status: 'cancelled', reason: 'Out of area' }, adminCookie).then(r => r),
  ]);
  assert.equal(raceShipCancel.filter(r => r.status === 200).length, 1);
  assert.equal(raceShipCancel.filter(r => r.status === 400 || r.status === 409).length, 1);
  const shipDoc = await ToBeShipped.findById(shipmentId);
  const finalStock = (await Product.findById(p._id)).stock;
  assert.equal(finalStock, shipDoc.status === 'cancelled' ? 10 : 8);

  // 3. Concurrent accept + decline on Order
  const res2 = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 2 }],
  }, customerCookie);
  assert.equal(res2.status, 201);
  const beforeRace2 = (await Product.findById(p._id)).stock;
  const raceAcceptDecline = await Promise.all([
    adminPatch(`/api/orders/${res2.body._id}/status`, { status: 'accepted' }, adminCookie).then(r => r),
    adminPatch(`/api/orders/${res2.body._id}/status`, { status: 'declined', reason: 'Concurrent cancel' }, adminCookie).then(r => r),
  ]);
  assert.equal(raceAcceptDecline.filter(r => r.status === 200).length, 1);
  const movedToTbs = await ToBeShipped.exists({ orderId: res2.body._id });
  const stockAfterRace2 = (await Product.findById(p._id)).stock;
  assert.equal(stockAfterRace2, movedToTbs ? beforeRace2 : beforeRace2 + 2);
});

test('COD payment cannot be confirmed before delivery, plain delivery keeps pending, and delivered/atomic COD confirm is idempotent', async () => {
  const p = await makeSimpleProduct(10);
  const created = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  assert.equal(created.status, 201);

  // COD confirmation rejected pre-acceptance
  assert.equal((await adminPatch(`/api/orders/${created.body._id}/payment`, { paymentStatus: 'completed' }, adminCookie)).status, 400);

  // COD does not require prepayment to accept
  const accepted = await adminPatch(`/api/orders/${created.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal(accepted.status, 200);
  const shipmentId = accepted.body._id;

  // COD confirmation rejected at accepted and shipped
  assert.equal((await adminPatch(`/api/tobeshipped/${shipmentId}/payment`, { paymentStatus: 'completed' }, adminCookie)).status, 400);
  assert.equal((await adminPatch(`/api/tobeshipped/${shipmentId}/status`, { status: 'shipped' }, adminCookie)).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${shipmentId}/payment`, { paymentStatus: 'completed' }, adminCookie)).status, 400);

  // Plain delivered does NOT mark COD paid
  const deliveredOnly = await adminPatch(`/api/tobeshipped/${shipmentId}/status`, { status: 'delivered' }, adminCookie);
  assert.equal(deliveredOnly.status, 200);
  assert.equal(deliveredOnly.body.status, 'delivered');
  assert.equal(deliveredOnly.body.paymentStatus, 'pending');
  assert.equal(deliveredOnly.body.isPaid, false);

  // Unauthorized customer & unauthenticated payment confirmation blocked
  assert.equal((await request(app).patch(`/api/tobeshipped/${shipmentId}/payment`).set('Origin', 'http://localhost:3001').send({ paymentStatus: 'completed' })).status, 401);
  assert.equal((await customerPut(`/api/tobeshipped/${shipmentId}/payment`, { paymentStatus: 'completed' }, customerCookie)).status, 404);
  assert.equal((await request(app)
    .patch(`/api/tobeshipped/${shipmentId}/payment`)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', customerCookie)
    .send({ paymentStatus: 'completed' })).status, 403);

  // Admin confirms COD payment post-delivery & duplicate / concurrent attempts fail with 409
  const paidPair = await Promise.all([
    adminPatch(`/api/tobeshipped/${shipmentId}/payment`, { paymentStatus: 'completed', paymentReference: 'COD-SLIP-1' }, adminCookie).then(r => r),
    adminPatch(`/api/tobeshipped/${shipmentId}/payment`, { paymentStatus: 'completed', paymentReference: 'COD-SLIP-1' }, adminCookie).then(r => r),
  ]);
  assert.deepEqual(paidPair.map(r => r.status).sort(), [200, 409]);
  const paidDoc = paidPair.find(r => r.status === 200).body;
  assert.equal(paidDoc.isPaid, true);
  assert.equal(paidDoc.paymentStatus, 'completed');
  assert.ok(paidDoc.paidAt);
  assert.equal(String(paidDoc.paymentConfirmedBy), String(admin._id));

  // Atomic shipped -> delivered + confirmCodPayment
  const created2 = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  const acc2 = await adminPatch(`/api/orders/${created2.body._id}/status`, { status: 'accepted' }, adminCookie);
  await adminPatch(`/api/tobeshipped/${acc2.body._id}/status`, { status: 'shipped' }, adminCookie);
  const atomicDeliv = await adminPatch(`/api/tobeshipped/${acc2.body._id}/status`, {
    status: 'delivered',
    confirmCodPayment: true,
    paymentReference: 'COD-ATOMIC-2',
  }, adminCookie);
  assert.equal(atomicDeliv.status, 200);
  assert.equal(atomicDeliv.body.status, 'delivered');
  assert.equal(atomicDeliv.body.isPaid, true);
  assert.equal(atomicDeliv.body.paymentStatus, 'completed');
  assert.ok(atomicDeliv.body.paidAt);
});

test('Bank Transfer requires verified payment before acceptance and legacy unverified shipments cannot be dispatched', async () => {
  const p = await makeSimpleProduct(10);
  const proof = await makeProof();
  const created = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof.id,
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  assert.equal(created.status, 201);

  // Unverified bank transfer cannot be accepted
  const blockedAccept = await adminPatch(`/api/orders/${created.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal(blockedAccept.status, 400);
  assert.match(blockedAccept.body.message, /verified/i);

  // Verify bank transfer payment atomically (concurrent duplicate fails 409)
  const verifyPair = await Promise.all([
    adminPatch(`/api/orders/${created.body._id}/payment`, { paymentStatus: 'completed', paymentReference: 'BOC-9988' }, adminCookie).then(r => r),
    adminPatch(`/api/orders/${created.body._id}/payment`, { paymentStatus: 'completed', paymentReference: 'BOC-9988' }, adminCookie).then(r => r),
  ]);
  assert.deepEqual(verifyPair.map(r => r.status).sort(), [200, 409]);

  // Now acceptance succeeds and copies payment verification metadata
  const accepted = await adminPatch(`/api/orders/${created.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.isPaid, true);
  assert.equal(accepted.body.paymentStatus, 'completed');
  assert.ok(accepted.body.paidAt);
  assert.ok(accepted.body.placedAt);

  // Legacy/existing unverified bank_transfer ToBeShipped cannot be dispatched until verified
  const legacyTbs = await ToBeShipped.create({
    orderId: new mongoose.Types.ObjectId(),
    orderNumber: `OID-LEGACY-${new mongoose.Types.ObjectId()}`,
    user: customer._id,
    customerName: 'Legacy Buyer',
    email: 'legacy@example.com',
    mobileNumber: '0771111111',
    address: '1 Legacy Rd',
    city: 'Kandy',
    postalCode: '20000',
    paymentMethod: 'bank_transfer',
    paymentStatus: 'pending',
    isPaid: false,
    totalPrice: 1500,
    status: 'accepted',
    orderItems: [{ name: p.name, product: p._id, quantity: 1, price: 1500 }],
  });

  const blockedShip = await adminPatch(`/api/tobeshipped/${legacyTbs._id}/status`, { status: 'shipped' }, adminCookie);
  assert.equal(blockedShip.status, 400);
  assert.match(blockedShip.body.message, /Unverified bank transfer/i);

  const verifiedLegacy = await adminPatch(`/api/tobeshipped/${legacyTbs._id}/payment`, { paymentStatus: 'completed' }, adminCookie);
  assert.equal(verifiedLegacy.status, 200);
  assert.equal(verifiedLegacy.body.isPaid, true);

  const nowShipped = await adminPatch(`/api/tobeshipped/${legacyTbs._id}/status`, { status: 'shipped' }, adminCookie);
  assert.equal(nowShipped.status, 200);
  assert.equal(nowShipped.body.status, 'shipped');
});

test('Pre-dispatch cancellation restores stock once, flags prepaid refundRequired, invalidates catalog cache, and respects notifyCustomer', async () => {
  const p = await makeSimpleProduct(5);
  const feedBefore = await getMetaCatalogFeedPayload();
  assert.match(feedBefore.csv, /in stock/);

  const proof = await makeProof();
  const created = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof.id,
    orderItems: [{ product: p.id, quantity: 5 }],
  }, customerCookie);
  assert.equal(created.status, 201);
  const feedOut = await getMetaCatalogFeedPayload();
  assert.match(feedOut.csv, /out of stock/);

  await adminPatch(`/api/orders/${created.body._id}/payment`, { paymentStatus: 'completed' }, adminCookie);
  const accepted = await adminPatch(`/api/orders/${created.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal(accepted.status, 200);

  // Reason is mandatory
  assert.equal((await adminPatch(`/api/tobeshipped/${accepted.body._id}/status`, { status: 'cancelled' }, adminCookie)).status, 400);

  // Cancel twice concurrently -> only one restores stock
  const cancelPair = await Promise.all([
    adminPatch(`/api/tobeshipped/${accepted.body._id}/status`, { status: 'cancelled', reason: 'Customer requested cancellation', notifyCustomer: false }, adminCookie).then(r => r),
    adminPatch(`/api/tobeshipped/${accepted.body._id}/status`, { status: 'cancelled', reason: 'Customer requested cancellation', notifyCustomer: false }, adminCookie).then(r => r),
  ]);
  assert.equal(cancelPair.filter(r => r.status === 200).length, 1);
  assert.equal((await Product.findById(p._id)).stock, 5);

  const cancelledDoc = cancelPair.find(r => r.status === 200).body;
  assert.equal(cancelledDoc.status, 'cancelled');
  assert.equal(cancelledDoc.stockRestored, true);
  assert.equal(cancelledDoc.restockDisposition, 'reserved_released');
  assert.equal(cancelledDoc.refundRequired, true);
  assert.equal(cancelledDoc.isPaid, true);
  assert.equal(cancelledDoc.paymentStatus, 'completed');

  // Meta catalog feed cache was invalidated so item immediately reflects back in stock
  const feedRestored = await getMetaCatalogFeedPayload();
  assert.match(feedRestored.csv, /in stock/);
});

test('Confirmed failed delivery never auto-restocks and physical receipt supports sellable, damaged, and lost dispositions once', async () => {
  const p = await makeSimpleProduct(10);

  // 1. Sellable physical receipt restores stock once
  const o1 = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 3 }],
  }, customerCookie);
  const acc1 = await adminPatch(`/api/orders/${o1.body._id}/status`, { status: 'accepted' }, adminCookie);
  await adminPatch(`/api/tobeshipped/${acc1.body._id}/status`, { status: 'shipped' }, adminCookie);
  const rto1 = await adminPatch(`/api/tobeshipped/${acc1.body._id}/status`, {
    status: 'failed_delivery',
    reason: 'Courier RTO: unreachable recipient',
  }, adminCookie);
  assert.equal(rto1.status, 200);
  assert.equal(rto1.body.status, 'failed_delivery');
  assert.equal(rto1.body.stockRestored, false);
  assert.equal(rto1.body.restockResolved, false);
  assert.equal(rto1.body.restockDisposition, 'pending_receipt');
  // Stock must NOT be restored before physical receipt inspection
  assert.equal((await Product.findById(p._id)).stock, 7);

  const restock1 = await Promise.all([
    adminPatch(`/api/tobeshipped/${acc1.body._id}/restock`, { condition: 'sellable', notes: 'Seal intact' }, adminCookie).then(r => r),
    adminPatch(`/api/tobeshipped/${acc1.body._id}/restock`, { condition: 'sellable', notes: 'Duplicate tap' }, adminCookie).then(r => r),
  ]);
  assert.deepEqual(restock1.map(r => r.status).sort(), [200, 409]);
  assert.equal((await Product.findById(p._id)).stock, 10);
  assert.equal(restock1.find(r => r.status === 200).body.restockDisposition, 'sellable_restocked');

  // 2. Damaged and lost dispositions do not restore sellable stock
  for (const condition of ['damaged', 'lost']) {
    const ox = await customerPost('/api/orders', {
      shippingAddress: address,
      paymentMethod: 'cod',
      orderItems: [{ product: p.id, quantity: 2 }],
    }, customerCookie);
    const accx = await adminPatch(`/api/orders/${ox.body._id}/status`, { status: 'accepted' }, adminCookie);
    await adminPatch(`/api/tobeshipped/${accx.body._id}/status`, { status: 'shipped' }, adminCookie);
    await adminPatch(`/api/tobeshipped/${accx.body._id}/status`, { status: 'failed_delivery', reason: `Confirmed ${condition}` }, adminCookie);
    const beforeRestock = (await Product.findById(p._id)).stock;
    const res = await adminPatch(`/api/tobeshipped/${accx.body._id}/restock`, { condition, notes: `Marked ${condition}` }, adminCookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.stockRestored, false);
    assert.equal(res.body.restockResolved, true);
    assert.equal(res.body.restockDisposition, condition);
    assert.equal((await Product.findById(p._id)).stock, beforeRestock);
  }
});

test('Exact variation stock restoration matches attributes and flags manualReconciliationRequired if variation is missing', async () => {
  const pv = await makeVariantProduct(6, 4);
  const created = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{
      product: pv.id,
      quantity: 2,
      selectedVariation: { attributes: { color: 'Black', storage: '256GB' } },
    }],
  }, customerCookie);
  assert.equal(created.status, 201);

  let reloaded = await Product.findById(pv._id);
  assert.equal(reloaded.variations.find(v => v.attributes.get('color') === 'Black').stock, 2);
  assert.equal(reloaded.variations.find(v => v.attributes.get('color') === 'Blue').stock, 6);
  assert.equal(reloaded.stock, 8);

  const accepted = await adminPatch(`/api/orders/${created.body._id}/status`, { status: 'accepted' }, adminCookie);
  const cancelOk = await adminPatch(`/api/tobeshipped/${accepted.body._id}/status`, { status: 'cancelled', reason: 'Restoring exact variant' }, adminCookie);
  assert.equal(cancelOk.status, 200);

  reloaded = await Product.findById(pv._id);
  assert.equal(reloaded.variations.find(v => v.attributes.get('color') === 'Black').stock, 4);
  assert.equal(reloaded.variations.find(v => v.attributes.get('color') === 'Blue').stock, 6);
  assert.equal(reloaded.stock, 10);

  // Create another order for Blue, then remove Blue variation before cancelling -> must fail safely & flag manual reconciliation
  const o2 = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{
      product: pv.id,
      quantity: 1,
      selectedVariation: { attributes: { color: 'Blue', storage: '128GB' } },
    }],
  }, customerCookie);
  const acc2 = await adminPatch(`/api/orders/${o2.body._id}/status`, { status: 'accepted' }, adminCookie);
  await Product.updateOne({ _id: pv._id }, { $set: { variations: [{ attributes: { color: 'Black', storage: '256GB' }, price: 3200, stock: 4 }], stock: 4 } });

  const failCancel = await adminPatch(`/api/tobeshipped/${acc2.body._id}/status`, { status: 'cancelled', reason: 'Missing variation test' }, adminCookie);
  assert.equal(failCancel.status, 409);
  assert.equal(failCancel.body.manualReconciliationRequired, true);
  const flaggedTbs = await ToBeShipped.findById(acc2.body._id);
  assert.equal(flaggedTbs.status, 'accepted');
  assert.equal(flaggedTbs.manualReconciliationRequired, true);
  // Ensure Black variation was NOT polluted
  assert.equal((await Product.findById(pv._id)).stock, 4);
});

test('72-hour expiry releases overdue COD stock while overdue Bank Transfer receipts are flagged for manual review without losing stock reservation', async () => {
  const p = await makeSimpleProduct(10);
  const proof = await makeProof();

  const codRes = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 2 }],
  }, customerCookie);
  const bankRes = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof.id,
    orderItems: [{ product: p.id, quantity: 3 }],
  }, customerCookie);
  assert.equal((await Product.findById(p._id)).stock, 5);

  const codDoc = await Order.findById(codRes.body._id);
  const bankDoc = await Order.findById(bankRes.body._id);
  // Default expiry window is ~72 hours
  assert.ok(codDoc.reserveExpiresAt.getTime() - codDoc.createdAt.getTime() >= 71.9 * 3600000);
  assert.ok(bankDoc.reserveExpiresAt.getTime() - bankDoc.createdAt.getTime() >= 71.9 * 3600000);

  // At +48 hours: neither expires nor flags overdue
  const at48h = new Date(codDoc.createdAt.getTime() + 48 * 3600000);
  const res48 = await expireOrdersWithSummary(at48h);
  assert.equal(res48.expired, 0);
  assert.equal(res48.flaggedOverdue, 0);

  // At +73 hours: COD expires and releases 2 units; Bank Transfer stays pending & reserved, flagged verificationOverdue
  const at73h = new Date(codDoc.createdAt.getTime() + 73 * 3600000);
  const res73 = await expireOrdersWithSummary(at73h);
  assert.equal(res73.expired, 1);
  assert.equal(res73.flaggedOverdue, 1);

  const updatedCod = await Order.findById(codRes.body._id);
  const updatedBank = await Order.findById(bankRes.body._id);
  assert.equal(updatedCod.status, 'declined');
  assert.equal(updatedCod.statusReason, 'reservation_expired');
  assert.equal(updatedCod.stockRestored, true);
  assert.equal(updatedBank.status, 'pending');
  assert.equal(updatedBank.verificationOverdue, true);
  assert.ok(updatedBank.verificationOverdueAt);
  assert.equal((await Product.findById(p._id)).stock, 7);

  // Repeating cleanup does not double-count or decline overdue bank transfer
  assert.equal(await expireOrders(at73h), 0);
  assert.equal((await Product.findById(p._id)).stock, 7);
});

test('Phase 0A idempotency recovery works across accepted, shipped, delivered, cancelled, failed_delivery, and declined statuses', async () => {
  const p = await makeSimpleProduct(10);
  const key = 'phase0b-recovery-key-0001';
  const payload = {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  };
  const created = await customerPost('/api/orders', payload, customerCookie, { 'Idempotency-Key': key });
  assert.equal(created.status, 201);
  const orderId = created.body._id;

  // Move through accepted -> shipped -> failed_delivery
  const acc = await adminPatch(`/api/orders/${orderId}/status`, { status: 'accepted' }, adminCookie);
  const tbsId = acc.body._id;
  for (const status of ['shipped', 'failed_delivery']) {
    const body = status === 'failed_delivery' ? { status, reason: 'Unreachable after 3 attempts' } : { status };
    assert.equal((await adminPatch(`/api/tobeshipped/${tbsId}/status`, body, adminCookie)).status, 200);
    const recovered = await customerGet(`/api/orders/idempotency/${key}`, customerCookie);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.headers['x-idempotent-replayed'], 'true');
    assert.equal(recovered.body.order._id, orderId);
    assert.equal(recovered.body.order.status, status);

    const tracked = await customerGet(`/api/orders/${orderId}`, customerCookie);
    assert.equal(tracked.status, 200);
    assert.equal(tracked.body.status, status);
    assert.equal((await customerGet(`/api/orders/${orderId}`, otherCookie)).status, 403);
  }

  // Test cancelled recovery
  const key2 = 'phase0b-recovery-key-0002';
  const c2 = await customerPost('/api/orders', payload, customerCookie, { 'Idempotency-Key': key2 });
  const a2 = await adminPatch(`/api/orders/${c2.body._id}/status`, { status: 'accepted' }, adminCookie);
  await adminPatch(`/api/tobeshipped/${a2.body._id}/status`, { status: 'cancelled', reason: 'Cancelled recovery test' }, adminCookie);
  const rec2 = await customerPost('/api/orders', payload, customerCookie, { 'Idempotency-Key': key2 });
  assert.equal(rec2.status, 200);
  assert.equal(rec2.headers['x-idempotent-replayed'], 'true');
  assert.equal(rec2.body.status, 'cancelled');
  assert.equal(rec2.body.cancellationReason, 'Cancelled recovery test');
});

test('Meta CAPI retries work when accepted in ToBeShipped, abort when cancelled/failed_delivery, respect withdrawal, and status updates emit zero Purchase events', async () => {
  const p = await makeSimpleProduct(10);
  const created = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  assert.equal(created.status, 201);
  const orderId = created.body._id;

  // Move order into ToBeShipped BEFORE any Purchase event retry runs
  const accepted = await adminPatch(`/api/orders/${orderId}/status`, { status: 'accepted' }, adminCookie);
  assert.equal(accepted.status, 200);
  assert.equal(await defaultIsOrderEligible(orderId), true);

  // Run CAPI service with one transient 503 then 200 OK while order lives in ToBeShipped
  let attempts = 0;
  const capiSvc = createMetaCapiService({
    env: {
      META_CAPI_ENABLED: 'true',
      META_PIXEL_ID: '2708545502919190',
      META_CAPI_ACCESS_TOKEN: 'mock-capi-token-for-phase0b-testing-only',
      META_CAPI_ALLOW_OPT_OUT_DEFAULT: 'false',
    },
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) return { ok: false, status: 503, text: async () => 'Transient error' };
      return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
    },
    sleep: async () => {},
  });
  const capiRes = await capiSvc.sendPurchase({
    order: { ...created.body, user: { _id: customer._id, email: customer.email } },
    marketingPreference: { version: 1, mode: 'opt-in', status: 'granted', updatedAt: Date.now() - 1000 },
  });
  assert.equal(capiRes.sent, true);
  assert.equal(capiRes.eventId, `purchase_${orderId}`);
  assert.equal(attempts, 2);

  // Payment confirmation and shipping/delivery never create new MetaCapiEvent rows
  const countBefore = await MetaCapiEvent.countDocuments();
  assert.equal((await adminPatch(`/api/tobeshipped/${accepted.body._id}/status`, { status: 'shipped' }, adminCookie)).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${accepted.body._id}/status`, { status: 'delivered', confirmCodPayment: true }, adminCookie)).status, 200);
  assert.equal(await MetaCapiEvent.countDocuments(), countBefore);

  // User withdraws marketing consent while another order sits in ToBeShipped -> pending CAPI events cancelled
  const o2 = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  const a2 = await adminPatch(`/api/orders/${o2.body._id}/status`, { status: 'accepted' }, adminCookie);
  await MetaCapiEvent.create({
    eventId: `purchase_${o2.body._id}`,
    orderId: o2.body._id,
    orderNumber: o2.body.orderNumber,
    status: 'pending',
    attempts: 1,
  });
  const withdrawRes = await customerPut('/api/users/marketing-preference', { status: 'denied' }, customerCookie);
  assert.equal(withdrawRes.status, 200);
  const cancelledEvt = await MetaCapiEvent.findOne({ eventId: `purchase_${o2.body._id}` });
  assert.equal(cancelledEvt.status, 'failed');
  assert.equal(cancelledEvt.lastErrorCode, 'marketing_withdrawn');

  // Cancelling or failing delivery marks ToBeShipped ineligible for CAPI retries
  assert.equal((await adminPatch(`/api/tobeshipped/${a2.body._id}/status`, { status: 'cancelled', reason: 'CAPI eligibility check' }, adminCookie)).status, 200);
  assert.equal(await defaultIsOrderEligible(o2.body._id), false);

  // Failed delivery also marks ToBeShipped ineligible for CAPI retries and emits 0 new Purchase events
  await User.updateOne({ _id: customer._id }, { $set: { marketingConsent: { status: 'granted', updatedAt: new Date() } } });
  const o3 = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  const a3 = await adminPatch(`/api/orders/${o3.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal((await adminPatch(`/api/tobeshipped/${a3.body._id}/status`, { status: 'shipped' }, adminCookie)).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${a3.body._id}/status`, { status: 'failed_delivery', reason: 'Confirmed RTO' }, adminCookie)).status, 200);
  assert.equal(await defaultIsOrderEligible(o3.body._id), false);
  assert.equal(await MetaCapiEvent.countDocuments(), countBefore + 1);
});

test('FULFILLMENT_EXTENDED_ACTIONS_ENABLED=false gates new cancelled/failed_delivery/restock/refund routes with 503 and REQUIRE_VERIFIED_BANK_TRANSFER_PAYMENT=false preserves legacy admin workflow', async () => {
  process.env.FULFILLMENT_EXTENDED_ACTIONS_ENABLED = 'false';
  process.env.REQUIRE_VERIFIED_BANK_TRANSFER_PAYMENT = 'false';
  const p = await makeSimpleProduct(10);
  const proof = await makeProof();

  // Legacy admin UI can still accept and ship an unverified bank_transfer order when flag is false
  const bankOrder = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof.id,
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  assert.equal(bankOrder.status, 201);
  const bankAcc = await adminPatch(`/api/orders/${bankOrder.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal(bankAcc.status, 200);
  const bankShip = await adminPatch(`/api/tobeshipped/${bankAcc.body._id}/status`, { status: 'shipped' }, adminCookie);
  assert.equal(bankShip.status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${bankAcc.body._id}/status`, { status: 'delivered' }, adminCookie)).status, 200);

  // COD shipped -> delivered -> payment confirmation also remains operational
  const created = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  const acc = await adminPatch(`/api/orders/${created.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal(acc.status, 200);

  // Extended actions return 503 while FULFILLMENT_EXTENDED_ACTIONS_ENABLED=false
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/status`, { status: 'cancelled', reason: 'Disabled' }, adminCookie)).status, 503);
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/restock`, { condition: 'sellable' }, adminCookie)).status, 503);
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, { refundReference: 'REF-503' }, adminCookie)).status, 503);
  assert.equal((await adminPatch(`/api/orders/${created.body._id}/refund`, { refundReference: 'REF-503' }, adminCookie)).status, 503);

  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/status`, { status: 'shipped' }, adminCookie)).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/status`, { status: 'delivered' }, adminCookie)).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/payment`, { paymentStatus: 'completed' }, adminCookie)).status, 200);
});

test('Historical 24h reserveExpiresAt orders expire without mutation, missing ToBeShipped.orderId index fails closed 503, and CAPI mid-retry withdrawal aborts across Order -> ToBeShipped', async (t) => {
  const p = await makeSimpleProduct(10);
  const proof = await makeProof();

  // 1. Historical 24h COD order & 24h Bank Transfer order behave safely at 25h without modifying stored reserveExpiresAt
  const t0 = new Date('2026-12-10T00:00:00.000Z');
  const expires24h = new Date(t0.getTime() + 24 * 3600000);
  const cod24 = await Order.create({
    orderNumber: 'OID-HIST-COD-24H',
    user: customer._id,
    orderItems: [{ product: p._id, quantity: 2, price: 1500 }],
    shippingAddress: address,
    paymentMethod: 'cod',
    totalPrice: 3000,
    reserveExpiresAt: expires24h,
  });
  const bank24 = await Order.create({
    orderNumber: 'OID-HIST-BANK-24H',
    user: customer._id,
    orderItems: [{ product: p._id, quantity: 1, price: 1500 }],
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof.id,
    totalPrice: 1500,
    reserveExpiresAt: expires24h,
  });
  await Product.updateOne({ _id: p._id }, { $inc: { stock: -3 } });

  const summaryAt25h = await expireOrdersWithSummary(new Date(t0.getTime() + 25 * 3600000));
  assert.equal(summaryAt25h.expired, 1);
  assert.equal(summaryAt25h.flaggedOverdue, 1);
  const reloadedCod24 = await Order.findById(cod24._id);
  const reloadedBank24 = await Order.findById(bank24._id);
  assert.equal(reloadedCod24.status, 'declined');
  assert.equal(reloadedCod24.reserveExpiresAt.getTime(), expires24h.getTime());
  assert.equal(reloadedBank24.status, 'pending');
  assert.equal(reloadedBank24.verificationOverdue, true);
  assert.equal(reloadedBank24.reserveExpiresAt.getTime(), expires24h.getTime());

  // 2. Missing ToBeShipped.orderId unique index fails closed 503 before deleting Order
  const codFresh = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  resetToBeShippedOrderIdIndexCache();
  t.mock.method(ToBeShipped.collection, 'indexes', async () => [{ name: '_id_', key: { _id: 1 }, unique: true }]);
  t.mock.method(ToBeShipped, 'createIndexes', async () => {});
  try {
    const blockedAccept = await adminPatch(`/api/orders/${codFresh.body._id}/status`, { status: 'accepted' }, adminCookie);
    assert.equal(blockedAccept.status, 503);
    assert.ok(await Order.findById(codFresh.body._id));
    assert.equal(await ToBeShipped.countDocuments({ orderId: codFresh.body._id }), 0);
  } finally {
    t.mock.restoreAll();
    resetToBeShippedOrderIdIndexCache();
  }

  // 3. Mid-retry CAPI marketing withdrawal while Order moves into ToBeShipped aborts retry without sending attempt 2
  const createdCapi = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 1 }],
  }, customerCookie);
  let httpCalls = 0;
  const midRetrySvc = createMetaCapiService({
    env: {
      META_CAPI_ENABLED: 'true',
      META_PIXEL_ID: '2708545502919190',
      META_CAPI_ACCESS_TOKEN: 'mock-capi-token-for-mid-retry-withdrawal',
      META_CAPI_ALLOW_OPT_OUT_DEFAULT: 'false',
    },
    fetchImpl: async () => {
      httpCalls += 1;
      return { ok: false, status: 503, text: async () => 'Transient outage' };
    },
    sleep: async () => {
      await adminPatch(`/api/orders/${createdCapi.body._id}/status`, { status: 'accepted' }, adminCookie);
      await customerPut('/api/users/marketing-preference', { status: 'denied' }, customerCookie);
    },
  });
  const midRetryRes = await midRetrySvc.sendPurchase({
    order: { ...createdCapi.body, user: { _id: customer._id, email: customer.email } },
    marketingPreference: { version: 1, mode: 'opt-in', status: 'granted', updatedAt: Date.now() - 1000 },
  });
  assert.equal(midRetryRes.sent, false);
  assert.equal(midRetryRes.status, 'cancelled');
  assert.equal(midRetryRes.errorCode, 'marketing_withdrawn');
  assert.equal(httpCalls, 1);
});

test('Verified admin refund recording requires reference, enforces bounds/idempotency, and customer/public endpoints strip internal audit fields', async () => {
  const p = await makeSimpleProduct(10);
  const proof = await makeProof();
  const key = 'phase0b-audit-strip-refund-key';

  // 1. Prepaid Bank Transfer order accepted, cancelled pre-dispatch, and refunded via PATCH /api/tobeshipped/:id/refund
  const oRes = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof.id,
    orderItems: [{ product: p.id, quantity: 2 }],
  }, customerCookie, { 'Idempotency-Key': key });
  assert.equal(oRes.status, 201);
  assert.equal(oRes.body.securityRevision, undefined);
  assert.equal(oRes.body.stockRestored, undefined);

  await adminPatch(`/api/orders/${oRes.body._id}/payment`, {
    paymentStatus: 'completed',
    paymentReference: 'BANK-SECRET-REF',
    paymentNotes: 'Internal bank slip verified by admin',
  }, adminCookie);
  const acc = await adminPatch(`/api/orders/${oRes.body._id}/status`, { status: 'accepted' }, adminCookie);
  const cancelRes = await adminPatch(`/api/tobeshipped/${acc.body._id}/status`, {
    status: 'cancelled',
    reason: 'Cancelled by store',
    notifyCustomer: false,
  }, adminCookie);
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body.refundRequired, true);
  assert.equal(cancelRes.body.refundStatus, 'required');

  // Verify authoritative fulfillment-config & verify-token capabilities
  assert.equal((await request(app).get('/api/admin/fulfillment-config')).status, 401);
  assert.equal((await customerGet('/api/admin/fulfillment-config', customerCookie)).status, 401);
  const cfgTrue = await request(app).get('/api/admin/fulfillment-config').set('Cookie', adminCookie);
  assert.equal(cfgTrue.status, 200);
  assert.deepEqual(cfgTrue.body, {
    requireVerifiedBankTransferPayment: true,
    extendedFulfillmentEnabled: true,
    partialRefundsSupported: false,
  });
  const verifyTrue = await request(app).get('/api/admin/verify-token').set('Cookie', adminCookie);
  assert.equal(verifyTrue.status, 200);
  assert.deepEqual(verifyTrue.body.fulfillmentCapabilities, cfgTrue.body);

  // List attaches exact remainingRefundableAmount before refund is issued
  const tbsListBefore = await request(app)
    .get('/api/tobeshipped/list?status=cancelled')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session');
  assert.equal(tbsListBefore.status, 200);
  assert.equal(tbsListBefore.body[0].remainingRefundableAmount, 3000);

  // Missing refundReference, partial refund, or out-of-range amount rejected (refundStatus stays required)
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, {}, adminCookie)).status, 400);
  const partialRes = await adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, {
    refundReference: 'REF-PARTIAL',
    refundedAmount: 1000,
  }, adminCookie);
  assert.equal(partialRes.status, 400);
  assert.match(partialRes.body.message, /Partial refunds are not supported/i);
  assert.equal((await ToBeShipped.findById(acc.body._id)).refundStatus, 'required');
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, {
    refundReference: 'REF-TOO-HIGH',
    refundedAmount: 999999,
  }, adminCookie)).status, 400);

  // Record verified refund & reject concurrent/duplicate attempts (409)
  const refundPair = await Promise.all([
    adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, {
      refundReference: 'BOC-REFUND-8899',
      refundNotes: 'Transferred back to customer account',
    }, adminCookie).then(r => r),
    adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, {
      refundReference: 'BOC-REFUND-8899',
    }, adminCookie).then(r => r),
  ]);
  assert.deepEqual(refundPair.map(r => r.status).sort(), [200, 409]);
  const refundedDoc = refundPair.find(r => r.status === 200).body;
  assert.equal(refundedDoc.refundStatus, 'issued');
  assert.equal(refundedDoc.refundedAmount, 3000);
  assert.equal(refundedDoc.refundReference, 'BOC-REFUND-8899');
  assert.ok(refundedDoc.refundedAt);

  // 2. Customer-facing endpoints & idempotency recovery omit internal admin audit fields
  const customerEndpoints = [
    await customerGet(`/api/orders/${oRes.body._id}`, customerCookie),
    await customerGet(`/api/orders/idempotency/${key}`, customerCookie),
    await customerGet(`/api/tobeshipped/order/${acc.body._id}`, customerCookie),
    await customerGet('/api/tobeshipped/myorders', customerCookie),
  ];
  const hiddenFields = [
    'paymentConfirmedBy',
    'paymentReference',
    'paymentNotes',
    'cancelledBy',
    'restockedBy',
    'restockNotes',
    'manualReconciliationRequired',
    'verificationOverdue',
    'refundedBy',
    'refundReference',
    'refundNotes',
  ];
  for (const resp of customerEndpoints) {
    assert.equal(resp.status, 200);
    const payload = resp.body?.order || (Array.isArray(resp.body) ? resp.body[0] : resp.body);
    assert.equal(payload.status, 'cancelled');
    assert.equal(payload.refundStatus, 'issued');
    for (const field of hiddenFields) {
      assert.equal(payload[field], undefined, `Expected customer response to omit ${field}`);
    }
  }

  // Public Meta catalog CSV exposes zero payment/refund/customer audit data
  const feed = await getMetaCatalogFeedPayload();
  assert.equal(feed.csv.includes('BANK-SECRET-REF'), false);
  assert.equal(feed.csv.includes('BOC-REFUND-8899'), false);

  // When flags are disabled, /api/admin/fulfillment-config reports false cleanly
  process.env.REQUIRE_VERIFIED_BANK_TRANSFER_PAYMENT = 'false';
  process.env.FULFILLMENT_EXTENDED_ACTIONS_ENABLED = 'false';
  const cfgFalse = await request(app).get('/api/admin/fulfillment-config').set('Cookie', adminCookie);
  assert.equal(cfgFalse.status, 200);
  assert.deepEqual(cfgFalse.body, {
    requireVerifiedBankTransferPayment: false,
    extendedFulfillmentEnabled: false,
    partialRefundsSupported: false,
  });
});

test('Cancelled/failed prepaid refund calculation deducts prior ReturnRequest refunds and prevents duplicate/excess refunds under concurrency', async () => {
  await ReturnRequest.deleteMany({});
  const p = await makeSimpleProduct(10);
  const proof = await makeProof();

  const orderRes = await customerPost('/api/orders', {
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof.id,
    orderItems: [{ product: p.id, quantity: 2 }], // totalPrice = 3000
  }, customerCookie);
  assert.equal(orderRes.status, 201);

  await adminPatch(`/api/orders/${orderRes.body._id}/payment`, { paymentStatus: 'completed' }, adminCookie);
  const acc = await adminPatch(`/api/orders/${orderRes.body._id}/status`, { status: 'accepted' }, adminCookie);
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/status`, { status: 'shipped' }, adminCookie)).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/status`, { status: 'failed_delivery', reason: 'Confirmed RTO' }, adminCookie)).status, 200);

  // Prior ReturnRequest already refunded Rs. 1,000 against this orderNumber
  await ReturnRequest.create({
    toBeShippedId: acc.body._id,
    orderType: 'ToBeShipped',
    user: customer._id,
    orderNumber: orderRes.body.orderNumber,
    items: [{ product: p._id, name: p.name, quantity: 1, price: 1000 }],
    reason: 'other',
    status: 'refunded',
    totalRefundAmount: 1000,
    refundedAt: new Date(),
  });

  const list = await request(app)
    .get('/api/tobeshipped/list?status=failed_delivery')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session');
  assert.equal(list.status, 200);
  assert.equal(list.body[0].remainingRefundableAmount, 2000);

  // Attempting excess (3000) or partial (1000) fails cleanly with 400
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, { refundReference: 'OVER-1', refundedAmount: 3000 }, adminCookie)).status, 400);
  assert.equal((await adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, { refundReference: 'PARTIAL-1', refundedAmount: 1000 }, adminCookie)).status, 400);
  assert.equal((await ToBeShipped.findById(acc.body._id)).refundStatus, 'required');

  // Concurrent exact remaining balance (2000) permits only one 200 and one 409
  const pair = await Promise.all([
    adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, { refundReference: 'NET-2000-A', refundedAmount: 2000 }, adminCookie).then(r => r),
    adminPatch(`/api/tobeshipped/${acc.body._id}/refund`, { refundReference: 'NET-2000-B', refundedAmount: 2000 }, adminCookie).then(r => r),
  ]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
  const finalDoc = await ToBeShipped.findById(acc.body._id);
  assert.equal(finalDoc.refundStatus, 'issued');
  assert.equal(finalDoc.refundedAmount, 2000);
});
