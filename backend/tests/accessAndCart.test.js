import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import User from '../models/userModel.js';
import Admin from '../models/Admin.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import { adminProtect } from '../middleware/authMiddleware.js';
import { getOrderById } from '../controllers/orderController.js';
import { updateCartItemQuantity, removeFromUserCart } from '../controllers/userController.js';
import productRoutes from '../routes/productRoutes.js';
import adminRoutes from '../routes/adminRoutes.js';
import shipmentRoutes from '../routes/toBeShippedRoutes.js';

const response = () => ({ statusCode: 200, body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});
const invoke = async (handler, req, res = response()) => {
  let error;
  await handler(req, res, err => { error = err; });
  return { res, error };
};
const query = value => ({ populate() { return this; }, lean: async () => value });

test('every product mutation and admin registration requires admin protection before uploads', async () => {
  const routes = productRoutes.stack.filter(layer => layer.route);
  const mutations = routes.filter(layer => ['post', 'put', 'patch', 'delete'].some(method => layer.route.methods[method]) && !layer.route.path.endsWith('/reviews'));
  assert.equal(mutations.length, 6);
  for (const layer of [...mutations, adminRoutes.stack.find(layer => layer.route?.path === '/register')]) {
    assert.equal(layer.route.stack[0].handle, adminProtect);
    const { res, error } = await invoke(layer.route.stack[0].handle, { headers: {} });
    assert.equal(res.statusCode, 401);
    assert.match(error.message, /no token/);
  }
});

test('customer tokens and inactive admins cannot use admin endpoints', async t => {
  const secret = 'test-secret-only';
  process.env.JWT_SECRET = secret;
  let result = await invoke(adminProtect, { headers: { authorization: `Bearer ${jwt.sign({ id: 'customer' }, secret)}` } });
  assert.equal(result.res.statusCode, 401);
  assert.ok(result.error);
  t.mock.method(Admin, 'findById', () => ({ select: async () => ({ isActive: false }) }));
  result = await invoke(adminProtect, { headers: { authorization: `Bearer ${jwt.sign({ id: 'admin', role: 'admin' }, secret)}` } });
  assert.equal(result.res.statusCode, 401);
  assert.ok(result.error);
});

test('orders and shipments are visible only to their owner or an admin', async t => {
  const stored = { user: { _id: 'owner' }, orderItems: [] };
  t.mock.method(Order, 'findById', () => query(stored));
  t.mock.method(ToBeShipped, 'findById', () => query(stored));
  const shipmentHandler = shipmentRoutes.stack.find(layer => layer.route?.path === '/order/:id').route.stack.at(-1).handle;
  for (const handler of [getOrderById, shipmentHandler]) {
    for (const [id, type, status] of [['stranger', 'user', 403], ['owner', 'user', 200], ['staff', 'admin', 200]]) {
      const { res, error } = await invoke(handler, { params: { id: 'order' }, user: { _id: id }, userType: type });
      assert.ifError(error);
      assert.equal(res.statusCode, status);
    }
  }
});

test('updating and removing one variation leaves the other cart line untouched', async t => {
  const productId = '507f1f77bcf86cd799439011';
  const user = new User({ name: 'Shopper', email: 'test@example.com', password: 'unused', cart: [
    { product: productId, quantity: 1, selectedVariation: { attributes: { color: 'blue' } } },
    { product: productId, quantity: 2, selectedVariation: { attributes: { color: 'red' } } },
  ] });
  const blueId = String(user.cart[0]._id);
  const redId = String(user.cart[1]._id);
  t.mock.method(user, 'save', async () => user);
  t.mock.method(User, 'findById', () => Object.assign(Promise.resolve(user), { populate: async () => user }));
  t.mock.method(Product, 'findById', async () => ({ name: 'Phone', hasVariations: true, price: 100, variations: [
    { attributes: { color: 'blue' }, price: 120, stock: 5 },
    { attributes: { color: 'red' }, price: 140, stock: 5 },
  ] }));
  const req = { user: { _id: user._id }, body: { cartItemId: redId, quantity: 3 } };
  assert.ifError((await invoke(updateCartItemQuantity, req)).error);
  assert.equal(user.cart.id(redId).quantity, 3);
  assert.equal(user.cart.id(blueId).quantity, 1);
  assert.equal(user.cart.id(redId).selectedVariation.price, 140);
  const missing = await invoke(updateCartItemQuantity, { ...req, body: { cartItemId: '507f1f77bcf86cd799439012', quantity: 3 } });
  assert.equal(missing.res.statusCode, 404);
  const invalid = await invoke(updateCartItemQuantity, { ...req, body: { cartItemId: redId, quantity: -1 } });
  assert.equal(invalid.error.statusCode, 400);
  assert.ifError((await invoke(removeFromUserCart, { user: req.user, params: { cartItemId: redId } })).error);
  assert.equal(user.cart.length, 1);
  assert.equal(String(user.cart[0]._id), blueId);
});

test('cart saves preserve the password hash and password changes still hash correctly', async t => {
  t.mock.method(User.collection, 'insertOne', async () => ({ acknowledged: true }));
  t.mock.method(User.collection, 'updateOne', async () => ({ acknowledged: true, matchedCount: 1 }));
  const user = new User({ name: 'Shopper', email: 'test@example.com', password: 'initial-password' });
  await user.save();
  const originalHash = user.password;
  assert.ok(await user.matchPassword('initial-password'));
  user.cart.push({ product: '507f1f77bcf86cd799439011', quantity: 1 });
  await user.save();
  assert.equal(user.password, originalHash);
  assert.ok(await user.matchPassword('initial-password'));
  user.password = 'changed-password';
  await user.save();
  assert.notEqual(user.password, originalHash);
  assert.ok(await user.matchPassword('changed-password'));
});
