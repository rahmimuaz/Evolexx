import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.DISABLE_EMAIL = 'true';
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:3001';
process.env.META_CAPI_ENABLED = 'false';

const { default: app } = await import('../app.js');
const { default: User } = await import('../models/userModel.js');
const { default: Admin } = await import('../models/Admin.js');
const { default: Product } = await import('../models/Product.js');
const { default: Order } = await import('../models/Order.js');
const { default: ToBeShipped } = await import('../models/ToBeShipped.js');
const { default: PaymentProof } = await import('../models/PaymentProof.js');
const { default: OrderIdempotency } = await import('../models/OrderIdempotency.js');
const { default: RateBucket } = await import('../models/RateBucket.js');
const { issueSession } = await import('../services/sessions.js');
const { resetIdempotencyIndexVerification } = await import('../utils/orderIdempotency.js');

let repl;
let userA;
let userB;
let admin;
let cookieA;
let cookieB;
let adminCookie;

const address = {
  fullName: 'Idem Shopper',
  email: 'idem-a@example.com',
  address: '100 Main Street',
  city: 'Colombo',
  postalCode: '00100',
  phone: '0771234567',
};

const makeCookie = async (actor, kind) => {
  let value;
  await issueSession(
    { cookie(name, token) { value = `${name}=${token}`; } },
    actor,
    kind
  );
  return value;
};

const makeProduct = (stock = 10) =>
  Product.create({
    name: `IdemProduct-${new mongoose.Types.ObjectId()}`,
    category: 'Other',
    price: 2500,
    stock,
    description: 'Idempotency fixture',
    details: { brand: 'Anker' },
  });

const postOrder = (body, { cookie = cookieA, key } = {}) => {
  const req = request(app)
    .post('/api/orders')
    .set('Origin', 'http://localhost:3000')
    .set('Cookie', cookie);
  if (key !== undefined) req.set('Idempotency-Key', key);
  return req.send(body);
};

beforeEach(async () => {
  await RateBucket.deleteMany({});
});

before(async () => {
  repl = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: '8.0.17' },
  });
  await mongoose.connect(repl.getUri());
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  userA = await User.create({
    name: 'Shopper A',
    email: 'idem-a@example.com',
    password: 'test-password-long',
    emailVerified: true,
  });
  userB = await User.create({
    name: 'Shopper B',
    email: 'idem-b@example.com',
    password: 'test-password-long',
    emailVerified: true,
  });
  admin = await Admin.create({
    username: 'idemadmin',
    email: 'idem-admin@example.com',
    password: 'test-password-long',
    role: 'super_admin',
  });
  cookieA = await makeCookie(userA, 'user');
  cookieB = await makeCookie(userB, 'user');
  adminCookie = await makeCookie(admin, 'admin');
}, { timeout: 600000 });

after(async () => {
  await mongoose.disconnect();
  if (repl) await repl.stop();
});

test('retries reuse committed order as 200 X-Idempotent-Replayed without duplicate orders or stock changes', async () => {
  const p = await makeProduct(10);
  const key = `cod-retry-${new mongoose.Types.ObjectId()}`;
  const body = {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 2 }],
  };

  const first = await postOrder(body, { key });
  assert.equal(first.status, 201);
  assert.equal(first.headers['x-idempotent-replayed'], undefined);
  assert.equal((await Product.findById(p._id)).stock, 8);

  const replay = await postOrder(body, { key });
  assert.equal(replay.status, 200);
  assert.equal(replay.headers['x-idempotent-replayed'], 'true');
  assert.equal(replay.body._id, first.body._id);
  assert.equal(replay.body.orderNumber, first.body.orderNumber);
  assert.equal((await Product.findById(p._id)).stock, 8);
  assert.equal(await Order.countDocuments({ orderNumber: first.body.orderNumber }), 1);

  await Order.deleteOne({ _id: first.body._id });
});

test('concurrent identical checkout submissions allow one 201 and conflict-lock the other', async () => {
  const p = await makeProduct(10);
  const key = `concurrent-${new mongoose.Types.ObjectId()}`;
  const body = {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 3 }],
  };

  const responses = await Promise.all([
    postOrder(body, { key }),
    postOrder(body, { key }),
  ]);

  const statuses = responses.map(r => r.status).sort();
  assert.deepEqual(statuses, [201, 409]);
  const created = responses.find(r => r.status === 201);
  assert.equal((await Product.findById(p._id)).stock, 7);
  assert.equal(await Order.countDocuments({ user: userA._id, orderNumber: created.body.orderNumber }), 1);

  await Order.deleteOne({ _id: created.body._id });
});

test('different customers can safely use the exact same Idempotency-Key', async () => {
  const p = await makeProduct(10);
  const sharedKey = `shared-key-${new mongoose.Types.ObjectId()}`;

  const [resA, resB] = await Promise.all([
    postOrder({ shippingAddress: address, paymentMethod: 'cod', orderItems: [{ product: p.id, quantity: 1 }] }, { cookie: cookieA, key: sharedKey }),
    postOrder({ shippingAddress: { ...address, email: 'idem-b@example.com' }, paymentMethod: 'cod', orderItems: [{ product: p.id, quantity: 2 }] }, { cookie: cookieB, key: sharedKey }),
  ]);

  assert.equal(resA.status, 201);
  assert.equal(resB.status, 201);
  assert.notEqual(resA.body._id, resB.body._id);
  assert.equal((await Product.findById(p._id)).stock, 7);

  await Order.deleteMany({ _id: { $in: [resA.body._id, resB.body._id] } });
});

test('different checkout payloads or mutated server cart with same key return 409 Conflict', async () => {
  const p1 = await makeProduct(10);
  const p2 = await makeProduct(10);
  const key = `payload-diff-${new mongoose.Types.ObjectId()}`;
  const body = {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p1.id, quantity: 1 }],
  };

  const first = await postOrder(body, { key });
  assert.equal(first.status, 201);

  const modifiedQty = await postOrder(
    { ...body, orderItems: [{ product: p1.id, quantity: 2 }] },
    { key }
  );
  assert.equal(modifiedQty.status, 409);

  const modifiedAddr = await postOrder(
    { ...body, shippingAddress: { ...address, city: 'Kandy' } },
    { key }
  );
  assert.equal(modifiedAddr.status, 409);
  assert.equal((await Product.findById(p1._id)).stock, 9);

  // Verify cart-omitted intent checks actual user.cart items instead of an ambiguous flag.
  const cartKey = `cart-intent-${new mongoose.Types.ObjectId()}`;
  await User.updateOne({ _id: userA._id }, { $set: { cart: [{ product: p1._id, quantity: 1 }] } });
  const cartFirst = await postOrder({ shippingAddress: address, paymentMethod: 'cod' }, { key: cartKey });
  assert.equal(cartFirst.status, 201);

  // Replay with empty cart & identical shipping/payment returns original order
  const cartEmptyReplay = await postOrder({ shippingAddress: address, paymentMethod: 'cod' }, { key: cartKey });
  assert.equal(cartEmptyReplay.status, 200);
  assert.equal(cartEmptyReplay.body._id, cartFirst.body._id);

  // Replay after adding different item to cart rejects with 409
  await User.updateOne({ _id: userA._id }, { $set: { cart: [{ product: p2._id, quantity: 1 }] } });
  const cartMutated = await postOrder({ shippingAddress: address, paymentMethod: 'cod' }, { key: cartKey });
  assert.equal(cartMutated.status, 409);

  await User.updateOne({ _id: userA._id }, { $set: { cart: [] } });
  await Order.deleteMany({ _id: { $in: [first.body._id, cartFirst.body._id] } });
});

test('idempotency replay succeeds after admin accepts Order into ToBeShipped', async () => {
  const p = await makeProduct(8);
  const key = `accepted-${new mongoose.Types.ObjectId()}`;
  const body = {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 2 }],
  };

  const created = await postOrder(body, { key });
  assert.equal(created.status, 201);

  const acceptRes = await request(app)
    .patch(`/api/orders/${created.body._id}/status`)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session')
    .send({ status: 'accepted' });
  assert.equal(acceptRes.status, 200);
  assert.equal(await Order.countDocuments({ _id: created.body._id }), 0);
  assert.equal(await ToBeShipped.countDocuments({ orderId: created.body._id }), 1);

  const replay = await postOrder(body, { key });
  assert.equal(replay.status, 200);
  assert.equal(replay.headers['x-idempotent-replayed'], 'true');
  assert.equal(replay.body._id, created.body._id);
  assert.equal(replay.body.orderNumber, created.body.orderNumber);
  assert.equal(replay.body.status, 'accepted');
  assert.equal((await Product.findById(p._id)).stock, 6);

  await ToBeShipped.deleteOne({ orderId: created.body._id });
});

test('bank transfer proof reuses committed order on replay and remains usable after 400 rollback', async () => {
  const p = await makeProduct(1);
  const proof1 = await PaymentProof.create({
    owner: userA._id,
    publicId: `proof-1-${new mongoose.Types.ObjectId()}`,
    resourceType: 'image',
    format: 'png',
  });

  // First submission fails due to insufficient stock (quantity 2 > stock 1)
  const keyFailed = `bank-rollback-${new mongoose.Types.ObjectId()}`;
  const failed = await postOrder(
    {
      shippingAddress: address,
      paymentMethod: 'bank_transfer',
      bankTransferProof: proof1.id,
      orderItems: [{ product: p.id, quantity: 2 }],
    },
    { key: keyFailed }
  );
  assert.equal(failed.status, 400);
  assert.equal(await OrderIdempotency.countDocuments({ user: userA._id, key: keyFailed }), 0);
  assert.equal((await PaymentProof.findById(proof1._id)).usedByOrder, undefined);

  // Fixing quantity to 1 reuses the same proof successfully; retry with same key replays 200
  const keyOk = `bank-success-${new mongoose.Types.ObjectId()}`;
  const okBody = {
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    bankTransferProof: proof1.id,
    orderItems: [{ product: p.id, quantity: 1 }],
  };
  const created = await postOrder(okBody, { key: keyOk });
  assert.equal(created.status, 201);
  assert.equal((await Product.findById(p._id)).stock, 0);

  const replay = await postOrder(okBody, { key: keyOk });
  assert.equal(replay.status, 200);
  assert.equal(replay.headers['x-idempotent-replayed'], 'true');
  assert.equal(replay.body._id, created.body._id);

  await Order.deleteOne({ _id: created.body._id });
  await PaymentProof.deleteOne({ _id: proof1._id });
});

test('slow original request is fenced when a stale lock is reclaimed and does not delete or duplicate', async t => {
  const p = await makeProduct(10);
  const key = `stale-fenced-${new mongoose.Types.ObjectId()}`;
  const body = {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 2 }],
  };

  let slowPaused;
  const pausedSignal = new Promise(resolve => { slowPaused = resolve; });
  let releaseSlow;
  const slowGate = new Promise(resolve => { releaseSlow = resolve; });

  const originalStartSession = mongoose.startSession.bind(mongoose);
  let intercepted = false;
  t.mock.method(mongoose, 'startSession', async (...args) => {
    const session = await originalStartSession(...args);
    if (!intercepted) {
      intercepted = true;
      const origWithTx = session.withTransaction.bind(session);
      session.withTransaction = (work, opts) =>
        origWithTx(async () => {
          slowPaused();
          await slowGate;
          return work();
        }, opts);
    }
    return session;
  });

  const slowPromise = postOrder(body, { key }).then(res => res);
  await pausedSignal;

  // Backdate the in-progress lock past 60s to simulate stale-lock reclamation
  await OrderIdempotency.updateOne(
    { user: userA._id, key },
    { $set: { lockedAt: new Date(Date.now() - 120_000) } }
  );

  const reclaimerRes = await postOrder(body, { key });
  assert.equal(reclaimerRes.status, 201);
  assert.equal((await Product.findById(p._id)).stock, 8);

  // Release the slow original request — fencing check aborts its transaction cleanly
  releaseSlow();
  const slowRes = await slowPromise;
  assert.equal(slowRes.status, 409);

  // Verify only reclaimer's single order and single stock deduction remain
  assert.equal(await Order.countDocuments({ user: userA._id, orderNumber: reclaimerRes.body.orderNumber }), 1);
  assert.equal((await Product.findById(p._id)).stock, 8);
  const record = await OrderIdempotency.findOne({ user: userA._id, key }).lean();
  assert.equal(record?.status, 'completed');
  assert.equal(String(record?.orderId), reclaimerRes.body._id);

  // Subsequent retry still replays the committed order
  const replay = await postOrder(body, { key });
  assert.equal(replay.status, 200);
  assert.equal(replay.body._id, reclaimerRes.body._id);

  await Order.deleteOne({ _id: reclaimerRes.body._id });
});

test('missing unique index returns 503 safely without creating orders or mutating stock', async t => {
  const p = await makeProduct(5);
  const key = `no-index-${new mongoose.Types.ObjectId()}`;

  await OrderIdempotency.collection.dropIndex('user_1_key_1');
  resetIdempotencyIndexVerification();
  t.mock.method(OrderIdempotency, 'syncIndexes', async () => ({}));

  const blocked = await postOrder(
    {
      shippingAddress: address,
      paymentMethod: 'cod',
      orderItems: [{ product: p.id, quantity: 1 }],
    },
    { key }
  );
  assert.equal(blocked.status, 503);
  assert.equal((await Product.findById(p._id)).stock, 5);
  assert.equal(await Order.countDocuments({ 'orderItems.product': p._id }), 0);

  // Restore index cleanly for any subsequent tests
  t.mock.restoreAll();
  resetIdempotencyIndexVerification();
  await OrderIdempotency.syncIndexes();
});

test('GET /api/orders/idempotency/:key recovers committed order even after cart is cleared or changed, and enforces user scoping', async () => {
  const p = await makeProduct(6);
  const key = `lookup-recover-${new mongoose.Types.ObjectId()}`;
  const body = {
    shippingAddress: address,
    paymentMethod: 'cod',
    orderItems: [{ product: p.id, quantity: 2 }],
  };

  // Unknown & malformed keys
  const badKeyRes = await request(app)
    .get('/api/orders/idempotency/short')
    .set('Cookie', cookieA);
  assert.equal(badKeyRes.status, 400);

  const missingRes = await request(app)
    .get(`/api/orders/idempotency/${key}`)
    .set('Cookie', cookieA);
  assert.equal(missingRes.status, 404);

  // Place cart-based order so server clears userA's cart upon commit
  await User.updateOne({ _id: userA._id }, { $set: { cart: [{ product: p._id, quantity: 2 }] } });
  const created = await postOrder({ shippingAddress: address, paymentMethod: 'cod' }, { key });
  assert.equal(created.status, 201);
  assert.equal((await User.findById(userA._id)).cart.length, 0);
  assert.equal((await Product.findById(p._id)).stock, 4);

  // User B cannot access User A's idempotency record
  const forbiddenOtherUser = await request(app)
    .get(`/api/orders/idempotency/${key}`)
    .set('Cookie', cookieB);
  assert.equal(forbiddenOtherUser.status, 404);

  // User A recovers original committed order even with empty cart or changed cart
  await User.updateOne({ _id: userA._id }, { $set: { cart: [{ product: p._id, quantity: 1 }] } });
  const recovered = await request(app)
    .get(`/api/orders/idempotency/${key}`)
    .set('Cookie', cookieA);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers['x-idempotent-replayed'], 'true');
  assert.equal(recovered.body.status, 'completed');
  assert.equal(recovered.body.order._id, created.body._id);
  assert.equal((await Product.findById(p._id)).stock, 4);
  assert.equal(await Order.countDocuments({ user: userA._id, orderNumber: created.body.orderNumber }), 1);

  // Recovery still works after admin accepts Order into ToBeShipped
  const acceptRes = await request(app)
    .patch(`/api/orders/${created.body._id}/status`)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session')
    .send({ status: 'accepted' });
  assert.equal(acceptRes.status, 200);

  const recoveredShipment = await request(app)
    .get(`/api/orders/idempotency/${key}`)
    .set('Cookie', cookieA);
  assert.equal(recoveredShipment.status, 200);
  assert.equal(recoveredShipment.body.status, 'completed');
  assert.equal(recoveredShipment.body.order._id, created.body._id);
  assert.equal(recoveredShipment.body.order.status, 'accepted');

  // Active in_progress claim returns 202
  const inProgressKey = `in-progress-lookup-${new mongoose.Types.ObjectId()}`;
  await OrderIdempotency.create({
    user: userA._id,
    key: inProgressKey,
    requestHash: 'a'.repeat(64),
    requestBaseHash: 'b'.repeat(64),
    status: 'in_progress',
    claimToken: 'c'.repeat(32),
    lockedAt: new Date(),
    expiresAt: new Date(Date.now() + 60000),
  });
  const pendingRes = await request(app)
    .get(`/api/orders/idempotency/${inProgressKey}`)
    .set('Cookie', cookieA);
  assert.equal(pendingRes.status, 202);
  assert.equal(pendingRes.body.status, 'in_progress');

  await User.updateOne({ _id: userA._id }, { $set: { cart: [] } });
  await ToBeShipped.deleteOne({ orderId: created.body._id });
});
