import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import User from '../models/userModel.js';
import Order from '../models/Order.js';
import { createOrder } from '../controllers/orderController.js';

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
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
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
