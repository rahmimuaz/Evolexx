import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
process.env.DISABLE_EMAIL = 'true';
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:3001';
const { default: app } = await import('../app.js');
const { default: User } = await import('../models/userModel.js');
const { default: Admin } = await import('../models/Admin.js');
const { default: Product } = await import('../models/Product.js');
const { default: Order } = await import('../models/Order.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: LocalSale } = await import('../models/LocalSale.js');
const { default: Session } = await import('../models/Session.js');
const { default: AuthChallenge } = await import('../models/AuthChallenge.js');
const { issueSession, tokenHash } = await import('../services/sessions.js');
const { verifyChallenge } = await import('../services/challenges.js');
const { expireOrders } = await import('../services/expireOrders.js');
let repl, user, other, admin, customerCookie, adminCookie;
const address = { fullName: 'Customer', email: 'shopper@example.com', address: 'Test street', city: 'Test', postalCode: '100', phone: '123456789' };
const cookie = async (actor, kind) => {
  let value;
  await issueSession({ cookie(name, token, options) { assert.equal(options.httpOnly, true); value = `${name}=${token}`; } }, actor, kind);
  return value;
};
const post = (path, body, auth = customerCookie) => request(app).post(path).set('Origin', 'http://localhost:3000').set('Cookie', auth).send(body);
const patch = (path, body) => request(app).patch(path).set('Origin', 'http://localhost:3001').set('Cookie', adminCookie).set('Authorization', 'Bearer admin-session').send(body);
const product = () => Product.create({ name: `Product-${new mongoose.Types.ObjectId()}`, category: 'Other', price: 100, stock: 5, description: 'Test product', details: { test: 'fixture' } });
const order = async (p, status = 'pending') => Order.create({ orderNumber: `TEST-${new mongoose.Types.ObjectId()}`, user: user._id, orderItems: [{ product: p._id, quantity: 2, price: 100 }], shippingAddress: address, paymentMethod: 'cod', totalPrice: 200, status });
before(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '8.0.17' } });
  await mongoose.connect(repl.getUri());
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  user = await User.create({ name: 'Customer', email: 'shopper@example.com', password: 'test-password-long', emailVerified: true });
  other = await User.create({ name: 'Other', email: 'other@example.com', password: 'test-password-long', emailVerified: true });
  admin = await Admin.create({ username: 'owner', email: 'owner@example.com', password: 'test-password-long', role: 'super_admin' });
  customerCookie = await cookie(user, 'user'); adminCookie = await cookie(admin, 'admin');
}, { timeout: 600000 });
after(async () => { await mongoose.disconnect(); if (repl) await repl.stop(); });
test('HTTP headers, CSRF and NoSQL operator protections apply before controllers', async () => {
  const response = await request(app).get('/api/products/search?query=literal');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.ok(response.headers['content-security-policy']);
  assert.equal((await request(app).post('/api/users/login').send({})).status, 403);
  assert.equal((await post('/api/users/login', { email: { $ne: null }, password: 'test-password-long' })).status, 400);
});
test('cookie authentication rejects forged role markers and revokes sessions on logout', async () => {
  assert.equal((await request(app).get('/api/admin/verify-token').set('Cookie', customerCookie).set('Authorization', 'Bearer admin-session')).status, 401);
  const ownCookie = await cookie(other, 'user');
  assert.equal((await request(app).get('/api/users/me').set('Cookie', ownCookie)).status, 200);
  assert.equal((await post('/api/users/logout', {}, ownCookie)).status, 200);
  assert.equal((await request(app).get('/api/users/me').set('Cookie', ownCookie)).status, 401);
  assert.equal(await Session.countDocuments({ tokenHash: tokenHash(ownCookie.split('=')[1]) }), 0);
});
test('email verification codes are single use, actor bound and limited to five guesses', async () => {
  const make = async () => {
    const challenge = new AuthChallenge({ actor: admin._id, kind: 'admin-login', codeHash: 'pending', expiresAt: new Date(Date.now() + 60000) });
    challenge.codeHash = tokenHash(`${challenge._id}:123456`); await challenge.save(); return String(challenge._id);
  };
  let id = await make();
  await assert.rejects(verifyChallenge(id, '123456', user._id, 'admin-login'));
  await verifyChallenge(id, '123456', admin._id, 'admin-login');
  await assert.rejects(verifyChallenge(id, '123456', admin._id, 'admin-login'));
  id = await make();
  for (let i = 0; i < 5; i++) await assert.rejects(verifyChallenge(id, '000000', admin._id, 'admin-login'));
  await assert.rejects(verifyChallenge(id, '123456', admin._id, 'admin-login'));
});
test('concurrent refund claims cannot exceed a purchased quantity', async () => {
  const p = await product(), o = await order(p, 'delivered');
  const body = { orderType: 'Order', orderId: o.id, items: [{ orderItemIndex: 0, quantity: 2 }], reason: 'defective' };
  const responses = await Promise.all([post('/api/returns', body), post('/api/returns', body)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 400]);
  const returns = await ReturnRequest.find({ orderId: o._id }); assert.equal(returns.length, 1); assert.equal(returns[0].totalRefundAmount, 200);
  await ReturnRequest.updateOne({ _id: returns[0]._id }, { status: 'refunded' });
  assert.equal((await post('/api/returns', body)).status, 400);
});
test('decline restores stock once and hard order deletion is disabled by default (403)', async () => {
  const p = await product(), o = await order(p);
  assert.equal((await patch(`/api/orders/${o.id}/status`, { status: 'declined' })).status, 200);
  assert.equal((await Product.findById(p._id)).stock, 7);
  assert.equal((await patch(`/api/orders/${o.id}/status`, { status: 'pending' })).status, 400);
  const blocked = await request(app).delete(`/api/orders/${o.id}`).set('Cookie', adminCookie).set('Authorization', 'Bearer admin-session').set('Origin', 'http://localhost:3001');
  assert.equal(blocked.status, 403);
  assert.equal((await Product.findById(p._id)).stock, 7);
  process.env.ALLOW_ORDER_HARD_DELETE = 'true';
  try {
    const allowed = await request(app).delete(`/api/orders/${o.id}`).set('Cookie', adminCookie).set('Authorization', 'Bearer admin-session').set('Origin', 'http://localhost:3001');
    assert.equal(allowed.status, 200);
    assert.equal((await Product.findById(p._id)).stock, 7);
  } finally {
    delete process.env.ALLOW_ORDER_HARD_DELETE;
  }
});
test('expired stock reservations release inventory once, including overlapping cleanup jobs', async () => {
  const p = await product(), o = await order(p);
  await Order.updateOne({ _id: o._id }, { reserveExpiresAt: new Date(0) });
  await Promise.all([expireOrders(), expireOrders()]);
  assert.equal((await Product.findById(p._id)).stock, 7);
  assert.equal((await Order.findById(o._id)).status, 'declined');
});
test('failed checkout rolls inventory back and concurrent checkout cannot oversell', async () => {
  const p = await product();
  const body = { shippingAddress: address, paymentMethod: 'cod', orderItems: [{ product: p.id, quantity: 3 }] };
  const bad = await post('/api/orders', { ...body, paymentMethod: 'bank_transfer', bankTransferProof: String(new mongoose.Types.ObjectId()) });
  assert.equal(bad.status, 400); assert.equal((await Product.findById(p._id)).stock, 5);
  const results = await Promise.all([post('/api/orders', body), post('/api/orders', body)]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 400]);
  assert.equal((await Product.findById(p._id)).stock, 2);
});
test('local sales compute totals server-side and roll back duplicate-line overselling', async () => {
  const p = await product();
  const base = { customerName: 'Walk in', customerPhone: '123', paymentMethod: 'cash', totalAmount: 1, items: [{ product: p.id, quantity: 3, unitPrice: 100 }] };
  const failed = await post('/api/local-sales', { ...base, items: [...base.items, ...base.items] }, adminCookie);
  assert.equal(failed.status, 400); assert.equal((await Product.findById(p._id)).stock, 5);
  const result = await post('/api/local-sales', base, adminCookie);
  assert.equal(result.status, 201); assert.equal(result.body.totalAmount, 300);
  assert.equal((await request(app).get(`/api/local-sales/${result.body._id}`)).status, 404);
  const shared = await request(app).get(`/api/local-sales/${result.body._id}?token=${result.body.shareToken}`);
  assert.equal(shared.status, 200); assert.equal(shared.body.customerPhone, undefined); assert.equal(shared.body.createdBy, undefined); assert.equal(shared.body.shareToken, undefined);
});
test('admin passwords alone cannot create sessions; email codes are mandatory', async () => {
  const beforeCount = await Session.countDocuments({ actor: admin._id });
  const noCode = await post('/api/admin/login', { email: admin.email, password: 'test-password-long' });
  assert.equal(noCode.status, 503); // Test email transport is intentionally disabled.
  assert.equal(await Session.countDocuments({ actor: admin._id }), beforeCount);
  const challenge = new AuthChallenge({ actor: admin._id, kind: 'admin-login', codeHash: 'pending', expiresAt: new Date(Date.now() + 60000) });
  challenge.codeHash = tokenHash(`${challenge._id}:123456`); await challenge.save();
  const result = await post('/api/admin/login', { email: admin.email, password: 'test-password-long', challengeId: challenge.id, code: '123456' });
  assert.equal(result.status, 200); assert.equal(result.body.token, 'admin-session');
  assert.match(result.headers['set-cookie'][0], /HttpOnly/);
});
test('receipt ownership and single use are enforced transactionally', async () => {
  const { default: PaymentProof } = await import('../models/PaymentProof.js');
  const p = await product();
  const proof = await PaymentProof.create({ owner: other._id, publicId: 'test-fixture', resourceType: 'image', format: 'png' });
  const body = { shippingAddress: address, paymentMethod: 'bank_transfer', bankTransferProof: proof.id, orderItems: [{ product: p.id, quantity: 1 }] };
  assert.equal((await post('/api/orders', body)).status, 400);
  assert.equal((await request(app).get(`/api/upload/bank-transfer-proof/${proof.id}`).set('Cookie', customerCookie)).status, 404);
  await PaymentProof.updateOne({ _id: proof._id }, { owner: user._id });
  assert.equal((await post('/api/orders', body)).status, 201);
  assert.equal((await post('/api/orders', body)).status, 400);
  assert.equal((await Product.findById(p._id)).stock, 4);
});
test('acceptance atomically creates one shipment and prevents further restocking', async () => {
  const { default: ToBeShipped } = await import('../models/ToBeShipped.js');
  const p = await product(), o = await order(p);
  const result = await patch(`/api/orders/${o.id}/status`, { status: 'accepted' });
  assert.equal(result.status, 200);
  assert.equal(await Order.findById(o.id), null);
  assert.equal(await ToBeShipped.countDocuments({ orderId: o.id }), 1);
  assert.equal((await patch(`/api/orders/${o.id}/status`, { status: 'declined' })).status, 400);
  assert.equal((await Product.findById(p.id)).stock, 5);
});
test('original confirmation links remain owner-protected after acceptance, shipping and delivery', async () => {
  const p = await product(), o = await order(p);
  const accepted = await patch(`/api/orders/${o.id}/status`, { status: 'accepted' });
  assert.equal(accepted.status, 200);
  const shipmentId = accepted.body._id;
  for (const status of ['accepted', 'shipped', 'delivered']) {
    if (status !== 'accepted') assert.equal((await patch(`/api/tobeshipped/${shipmentId}/status`, { status })).status, 200);
    const tracked = await request(app).get(`/api/orders/${o.id}`).set('Cookie', customerCookie);
    assert.equal(tracked.status, 200);
    assert.equal(tracked.body.status, status);
    assert.equal(tracked.body.shippingAddress.email, address.email);
    assert.equal(tracked.body.shipmentId, shipmentId);
    const strangerCookie = await cookie(other, 'user');
    assert.equal((await request(app).get(`/api/orders/${o.id}`).set('Cookie', strangerCookie)).status, 403);
  }
});
test('authenticated upload rejects spoofed image contents before contacting storage', async () => {
  const response = await request(app).post('/api/upload/bank-transfer-proof')
    .set('Origin', 'http://localhost:3000').set('Cookie', customerCookie)
    .attach('proof', Buffer.from('<html>not an image</html>'), { filename: 'receipt.png', contentType: 'image/png' });
  assert.equal(response.status, 400);
  assert.match(response.body.message, /Unsupported file contents/);
});
