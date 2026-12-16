import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import User from '../models/userModel.js';
import Order from '../models/Order.js';
import OrderIdempotency from '../models/OrderIdempotency.js';
import { createOrder } from '../controllers/orderController.js';
import {
  computeOrderRequestHash,
  createIdempotencyIndexVerifier,
  hasUniqueUserKeyIndex,
  parseIdempotencyKey,
  resetIdempotencyIndexVerification,
} from '../utils/orderIdempotency.js';

process.env.DISABLE_EMAIL = 'true';
delete process.env.ALERT_EMAIL_USER;
delete process.env.EMAIL_USER;

const request = () => ({ user: { _id: 'customer' }, body: {
  shippingAddress: { fullName: 'Test', email: 'test@example.com', phone: '1234567', address: 'Test', city: 'Test', postalCode: '123' },
  paymentMethod: 'cod', totalPrice: 1,
  orderItems: [{ product: 'phone', quantity: 2, price: 1, selectedVariation: {
    attributes: { color: 'blue' }, price: 1, stock: 999,
  } }],
} });
const invoke = async req => {
  let error;
  const res = {
    statusCode: 200,
    headers: {},
    set(key, val) { this.headers[String(key).toLowerCase()] = val; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; },
  };
  await createOrder(req, res, err => { error = err; });
  return { res, error };
};

const setup = t => {
  const session = { withTransaction: async work => work(), endSession: t.mock.fn(async () => {}) };
  t.mock.method(mongoose, 'startSession', async () => session);
  const product = { _id: 'phone', name: 'Phone', price: 100, stock: 5, hasVariations: true,
    variations: [{ attributes: { color: 'blue' }, price: 160, discountPrice: 150, stock: 5, images: ['catalog.jpg'] }],
    save: t.mock.fn(async options => { assert.equal(options.session, session); }),
  };
  t.mock.method(User, 'findById', () => ({ session: async current => {
    assert.equal(current, session);
    return { _id: 'customer', cart: [], save: async () => {} };
  } }));
  t.mock.method(Product, 'findById', () => ({ session: async current => {
    assert.equal(current, session);
    return product;
  } }));
  t.mock.method(Order, 'countDocuments', () => ({ session: async () => 0 }));
  t.mock.method(Order, 'generateOrderNumber', async () => 'OID-TEST');
  return { session, product };
};

test('checkout ignores supplied totals, reserves the exact variation and writes within the transaction', async t => {
  const { session, product } = setup(t);
  let created;
  t.mock.method(Order, 'create', async ([data], options) => {
    assert.equal(options.session, session);
    created = { ...data, _id: 'new-order', createdAt: new Date() };
    return [created];
  });
  t.mock.method(Order, 'findById', () => ({ populate() { return this; }, lean: async () => created }));
  const { res, error } = await invoke(request());
  assert.ifError(error);
  assert.equal(res.statusCode, 201);
  assert.equal(created.totalPrice, 300);
  assert.equal(created.orderItems[0].price, 150);
  assert.equal(created.orderItems[0].selectedVariation.price, 160);
  assert.equal(product.variations[0].stock, 3);
  assert.equal(product.stock, 3);
  assert.equal(session.endSession.mock.callCount(), 1);
});

test('duplicate lines cannot reserve more than available stock', async t => {
  const { session } = setup(t);
  const create = t.mock.method(Order, 'create', async () => { throw new Error('Should not create an order'); });
  const req = request();
  req.body.orderItems[0].quantity = 3;
  req.body.orderItems.push({ ...req.body.orderItems[0] });
  const { error } = await invoke(req);
  assert.match(error.message, /Insufficient stock/);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(session.endSession.mock.callCount(), 1);
});

test('write failures propagate out of the transaction and always close the session', async t => {
  const { session } = setup(t);
  t.mock.method(Order, 'create', async () => { throw new Error('Database write failed'); });
  const { error } = await invoke(request());
  assert.match(error.message, /Database write failed/);
  assert.equal(session.endSession.mock.callCount(), 1);
});

test('unsupported payments and bank transfers without proof fail before reserving stock', async t => {
  const start = t.mock.method(mongoose, 'startSession', async () => { throw new Error('Should not reserve stock'); });
  for (const paymentMethod of ['card', 'unknown', 'bank_transfer']) {
    const req = request();
    req.body.paymentMethod = paymentMethod;
    const { error } = await invoke(req);
    assert.equal(error.statusCode, 400);
  }
  assert.equal(start.mock.callCount(), 0);
});

test('parseIdempotencyKey allows omitted keys and rejects malformed keys', () => {
  assert.equal(parseIdempotencyKey({ headers: {} }), null);
  assert.equal(
    parseIdempotencyKey({ headers: { 'idempotency-key': '  valid-key_1234567890  ' } }),
    'valid-key_1234567890'
  );
  assert.throws(() => parseIdempotencyKey({ headers: { 'idempotency-key': 'short' } }), /Invalid Idempotency-Key/);
  assert.throws(() => parseIdempotencyKey({ headers: { 'idempotency-key': 'bad key with spaces!' } }), /Invalid Idempotency-Key/);
});

test('computeOrderRequestHash normalizes attribute ordering and ignores volatile fields', () => {
  const base = {
    shippingAddress: {
      fullName: ' Test ',
      email: 'TEST@Example.com',
      phone: '0771234567',
      address: '123 Street',
      city: 'Colombo',
      postalCode: '00100',
    },
    paymentMethod: 'cod',
    items: [
      {
        product: 'prod-1',
        quantity: 2,
        selectedVariation: { attributes: { color: 'Black', storage: '256GB' } },
      },
    ],
  };
  const variant = {
    ...base,
    marketingPreference: { status: 'granted', updatedAt: 999999 },
    items: [
      {
        product: 'prod-1',
        quantity: 2,
        selectedVariation: { attributes: { storage: '256GB', color: 'Black' } },
      },
    ],
  };
  assert.equal(computeOrderRequestHash(base), computeOrderRequestHash(variant));
});

test('createIdempotencyIndexVerifier caches verified index and fails closed when missing', async () => {
  assert.equal(hasUniqueUserKeyIndex([{ unique: true, key: { user: 1, key: 1 } }]), true);
  assert.equal(hasUniqueUserKeyIndex([{ unique: false, key: { user: 1, key: 1 } }]), false);

  let indexCalls = 0;
  let synced = false;
  const mockModel = {
    collection: {
      async indexes() {
        indexCalls += 1;
        return synced ? [{ unique: true, key: { user: 1, key: 1 } }] : [];
      },
    },
    async syncIndexes() {
      synced = false;
    },
  };
  const verify = createIdempotencyIndexVerifier(mockModel);
  assert.equal(await verify(), false);
  synced = true;
  assert.equal(await verify(), true);
  const callsAfterPass = indexCalls;
  assert.equal(await verify(), true);
  assert.equal(indexCalls, callsAfterPass);
});

test('uncertain commit error recovers completed order without deleting claim, and preserves claim on lookup failure', async t => {
  resetIdempotencyIndexVerification();
  t.mock.method(OrderIdempotency.collection, 'indexes', async () => [{ unique: true, key: { user: 1, key: 1 } }]);

  const { product, session } = setup(t);
  let deleted = 0;
  t.mock.method(OrderIdempotency, 'deleteOne', async () => {
    deleted += 1;
    return { deletedCount: 1 };
  });

  const claimDoc = { _id: 'claim-1', status: 'in_progress' };
  t.mock.method(OrderIdempotency, 'create', async () => claimDoc);
  t.mock.method(OrderIdempotency, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(Order, 'create', async ([data]) => [{ ...data, _id: 'committed-order', createdAt: new Date() }]);

  const unknownCommitErr = Object.assign(new Error('Commit result unknown'), {
    errorLabels: ['UnknownTransactionCommitResult'],
  });
  session.withTransaction = async work => {
    await work();
    throw unknownCommitErr;
  };

  const req = request();
  req.headers = { 'idempotency-key': 'idem-key-uncertain-commit-01' };

  const expectedHash = computeOrderRequestHash({
    shippingAddress: { ...req.body.shippingAddress },
    paymentMethod: req.body.paymentMethod,
    items: req.body.orderItems,
  });

  t.mock.method(OrderIdempotency, 'findById', () => ({
    lean: async () => ({ _id: 'claim-1', status: 'completed', requestHash: expectedHash, orderId: 'committed-order' }),
  }));
  const replayedDoc = {
    _id: 'committed-order',
    orderNumber: 'OID-TEST',
    user: { _id: 'customer' },
    orderItems: [{ product, quantity: 2, price: 150 }],
  };
  t.mock.method(Order, 'findById', () => ({
    populate() { return this; },
    lean: async () => replayedDoc,
  }));

  const first = await invoke(req);
  assert.ifError(first.error);
  assert.equal(first.res.statusCode, 200);
  assert.equal(deleted, 0);

  t.mock.method(OrderIdempotency, 'findById', () => ({
    lean: async () => { throw new Error('Primary unreachable'); },
  }));
  const second = await invoke(req);
  assert.equal(second.error?.message, 'Commit result unknown');
  assert.equal(deleted, 0);
  resetIdempotencyIndexVerification();
});
