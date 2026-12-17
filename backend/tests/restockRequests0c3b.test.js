import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || '0c3b_test_jwt_secret_value_long';
process.env.ORDER_PROXY_SECRET = process.env.ORDER_PROXY_SECRET || '0c3b_test_proxy_secret_value_long';
process.env.RESTOCK_NOTIFICATIONS_ENABLED = 'false';

import app from '../app.js';
import Product from '../models/Product.js';
import RestockRequest from '../models/RestockRequest.js';
import Admin from '../models/Admin.js';
import User from '../models/userModel.js';
import RateBucket from '../models/RateBucket.js';
import Session from '../models/Session.js';
import { tokenHash } from '../services/sessions.js';
import {
  processPendingRestockRetries,
  triggerRestockNotificationsForProduct,
} from '../services/restockNotifications.js';

let replSet;
let adminCookie;
let userCookie;
let otherUserCookie;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await RestockRequest.createIndexes();

  const admin = await Admin.create({
    username: 'restockadmin',
    email: 'restockadmin@evolexx.lk',
    password: 'hashed_password_placeholder',
    role: 'super_admin',
    isActive: true,
  });

  const rawToken = crypto.randomBytes(32).toString('hex');
  await Session.create({
    tokenHash: tokenHash(rawToken),
    kind: 'admin',
    actor: admin._id,
    expiresAt: new Date(Date.now() + 3600_000),
  });
  adminCookie = `evolexx_admin=${rawToken}`;

  const owner = await User.create({
    name: 'Verified Owner',
    email: 'owner@example.com',
    password: 'hashed_password_placeholder',
    isEmailVerified: true,
  });
  const ownerTok = crypto.randomBytes(32).toString('hex');
  await Session.create({
    tokenHash: tokenHash(ownerTok),
    kind: 'user',
    actor: owner._id,
    expiresAt: new Date(Date.now() + 3600_000),
  });
  userCookie = `evolexx_user=${ownerTok}`;

  const other = await User.create({
    name: 'Other User',
    email: 'other@example.com',
    password: 'hashed_password_placeholder',
    isEmailVerified: true,
  });
  const otherTok = crypto.randomBytes(32).toString('hex');
  await Session.create({
    tokenHash: tokenHash(otherTok),
    kind: 'user',
    actor: other._id,
    expiresAt: new Date(Date.now() + 3600_000),
  });
  otherUserCookie = `evolexx_user=${otherTok}`;
});

after(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

test('Restock requests validate availability, prevent duplicates, require admin auth, and support cancellation', async () => {
  const oosProduct = await Product.create({
    name: 'OOS Power Bank',
    category: 'Electronics',
    description: 'OOS Power Bank',
    details: { brand: 'EVOLEXX' },
    price: 9500,
    stock: 0,
    isActive: true,
    status: 'active',
    productCode: 'EVX-CH-001',
    variations: [],
  });

  const inStockProduct = await Product.create({
    name: 'In Stock Cable',
    category: 'Electronics',
    description: 'In Stock Cable',
    details: { brand: 'EVOLEXX' },
    price: 2500,
    stock: 5,
    isActive: true,
    status: 'active',
    productCode: 'EVX-CH-002',
    variations: [],
  });

  const inactiveProduct = await Product.create({
    name: 'Archived Case',
    category: 'Electronics',
    description: 'Archived Case',
    details: { brand: 'EVOLEXX' },
    price: 3000,
    stock: 0,
    isActive: false,
    status: 'archived',
    productCode: 'EVX-CA-001',
    variations: [],
  });

  // Invalid email rejected
  const badEmail = await request(app)
    .post('/api/restock-requests')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(oosProduct._id), email: 'not-an-email' });
  assert.equal(badEmail.status, 400);

  // In-stock product rejected
  const alreadyInStock = await request(app)
    .post('/api/restock-requests')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(inStockProduct._id), email: 'shopper@example.com' });
  assert.equal(alreadyInStock.status, 400);

  // Inactive/archived product rejected
  const archivedRes = await request(app)
    .post('/api/restock-requests')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(inactiveProduct._id), email: 'shopper@example.com' });
  assert.equal(archivedRes.status, 400);

  // Guest submits valid restock request -> 200, no requestId or cancelToken exposed
  const okRes = await request(app)
    .post('/api/restock-requests')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(oosProduct._id), email: 'Shopper@Example.com' });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.status, 'pending');
  assert.equal(okRes.body.requestId, undefined);
  assert.equal(okRes.body.cancelToken, undefined);

  // Duplicate active request is completely indistinguishable (same status & body)
  const dupRes = await request(app)
    .post('/api/restock-requests')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(oosProduct._id), email: 'shopper@example.com' });
  assert.equal(dupRes.status, okRes.status);
  assert.deepEqual(dupRes.body, okRes.body);
  assert.equal(await RestockRequest.countDocuments({ product: oosProduct._id, email: 'shopper@example.com' }), 1);

  // Unauthenticated cancellation without token is rejected; wrong token is 404
  const unauthCancel = await request(app)
    .post('/api/restock-requests/cancel')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(oosProduct._id) });
  assert.equal(unauthCancel.status, 401);

  const badCancel = await request(app)
    .post('/api/restock-requests/cancel')
    .set('Origin', 'http://localhost:3000')
    .send({ token: '0'.repeat(64) });
  assert.equal(badCancel.status, 404);

  // Authenticated owner creates and cancels their own request; another user cannot cancel it
  const ownerSub = await request(app)
    .post('/api/restock-requests')
    .set('Cookie', userCookie)
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(oosProduct._id), email: 'owner@example.com' });
  assert.equal(ownerSub.status, 200);

  const otherCancel = await request(app)
    .post('/api/restock-requests/cancel')
    .set('Cookie', otherUserCookie)
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(oosProduct._id) });
  assert.equal(otherCancel.status, 404);

  const ownerCancel = await request(app)
    .post('/api/restock-requests/cancel')
    .set('Cookie', userCookie)
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(oosProduct._id) });
  assert.equal(ownerCancel.status, 200);
  assert.equal(ownerCancel.body.status, 'cancelled');

  // Unauthenticated admin access rejected
  const unauthAdmin = await request(app).get('/api/restock-requests/admin');
  assert.equal(unauthAdmin.status, 401);

  // Admin can list and cancel pending request
  const listRes = await request(app)
    .get('/api/restock-requests/admin?status=pending')
    .set('Cookie', adminCookie);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.items.length, 1);
  assert.equal(listRes.body.items[0].email, 'shopper@example.com');
  assert.equal(listRes.body.emailNotificationsEnabled, false);

  const cancelRes = await request(app)
    .patch(`/api/restock-requests/admin/${listRes.body.items[0]._id}/cancel`)
    .set('Cookie', adminCookie)
    .set('Origin', 'http://localhost:3001')
    .send({});
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body.request.status, 'cancelled');
});

test('Variation-specific restock notifications respect feature flag, retry on failure, and deduplicate sends', async () => {
  await RateBucket.deleteMany({});
  const varProduct = await Product.create({
    name: 'Pro Phone Case',
    category: 'Electronics',
    description: 'Pro Phone Case',
    details: { brand: 'EVOLEXX' },
    price: 4500,
    stock: 2,
    hasVariations: true,
    isActive: true,
    status: 'active',
    productCode: 'EVX-CA-010',
    variations: [
      { sku: 'CASE-BLK', attributes: { color: 'Black' }, stock: 2, isActive: true },
      { sku: 'CASE-RED', attributes: { color: 'Red' }, stock: 0, isActive: true },
    ],
  });

  const blkVar = varProduct.variations[0];
  const redVar = varProduct.variations[1];

  // Available variation rejected
  const blkReq = await request(app)
    .post('/api/restock-requests')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(varProduct._id), variationId: String(blkVar._id), email: 'var@example.com' });
  assert.equal(blkReq.status, 400);

  // OOS variation accepted
  const redReq = await request(app)
    .post('/api/restock-requests')
    .set('Origin', 'http://localhost:3000')
    .send({ productId: String(varProduct._id), variationId: String(redVar._id), email: 'var@example.com' });
  assert.equal(redReq.status, 200);
  const redDoc = await RestockRequest.findOne({ product: varProduct._id, email: 'var@example.com' }).lean();
  assert.ok(redDoc);

  // Flag disabled by default -> no emails sent
  let sentCalls = [];
  const disabledDispatch = await triggerRestockNotificationsForProduct(varProduct._id, {
    sendEmailFn: async (to, subject) => { sentCalls.push({ to, subject }); },
  });
  assert.equal(disabledDispatch.skipped, true);
  assert.equal(sentCalls.length, 0);

  // Restock Black only -> Red request must NOT be notified even when enabled
  await triggerRestockNotificationsForProduct(varProduct._id, {
    forceEnable: true,
    sendEmailFn: async (to, subject) => { sentCalls.push({ to, subject }); },
  });
  assert.equal(sentCalls.length, 0);

  // Now restock Red variation -> first send fails -> marked failed with nextRetryAt
  await Product.updateOne(
    { _id: varProduct._id, 'variations._id': redVar._id },
    { $set: { 'variations.$.stock': 4 } }
  );

  const failDispatch = await triggerRestockNotificationsForProduct(varProduct._id, {
    forceEnable: true,
    sendEmailFn: async () => { throw new Error('SMTP temporary error'); },
  });
  assert.equal(failDispatch.failed, 1);

  const afterFail = await RestockRequest.findById(redDoc._id).lean();
  assert.equal(afterFail.status, 'failed');
  assert.equal(afterFail.attempts, 1);
  assert.ok(afterFail.nextRetryAt);

  // Simulate retry window due -> succeeds on retry and never duplicates on subsequent triggers
  await RestockRequest.updateOne(
    { _id: redDoc._id },
    { $set: { nextRetryAt: new Date(Date.now() - 1000) } }
  );

  const retryDispatch = await processPendingRestockRetries({
    forceEnable: true,
    sendEmailFn: async (to, subject) => { sentCalls.push({ to, subject }); },
  });
  assert.equal(retryDispatch.sent, 1);
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0].to, 'var@example.com');

  // Re-triggering must NOT send a duplicate email
  const secondTrigger = await triggerRestockNotificationsForProduct(varProduct._id, {
    forceEnable: true,
    sendEmailFn: async (to, subject) => { sentCalls.push({ to, subject }); },
  });
  assert.equal(secondTrigger.sent, 0);
  assert.equal(sentCalls.length, 1);
});
