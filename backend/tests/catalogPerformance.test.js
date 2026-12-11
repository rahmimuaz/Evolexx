import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApiDiagnostics, timeMongo, recordCatalogError } from '../middleware/apiDiagnostics.js';
import { proxyIdentity } from '../middleware/proxyIdentity.js';
import Product from '../models/Product.js';
import { getProductsByCategory, getProducts, searchProducts } from '../controllers/productController.js';
let db;
const app = express();
app.use('/api', createApiDiagnostics({ log() {} }));
app.get('/api/products', getProducts);
app.get('/api/products/search', searchProducts);
app.get('/api/products/category/:category', getProductsByCategory);
before(async () => {
  db = await MongoMemoryServer.create({ binary: { version: '8.0.17' } });
  await mongoose.connect(db.getUri(), { autoIndex: false });
  await Product.collection.insertMany([
    { name: 'legacy phone', category: 'Electronics', details: { camera: '12MP' }, stock: 7, price: 100, variations: [{ attributes: { color: 'blue' }, stock: 2, price: 125 }] },
    { name: 'legacy laptop', category: 'Electronics', details: { graphics: 'GPU' }, stock: 4, price: 200 },
    { name: 'exact phone', category: 'Mobile Phone', details: {}, stock: 3, price: 150, variations: [{ attributes: { color: 'red' }, stock: 1, price: 160 }] },
    { name: 'legacy cover', category: 'Mobile Accessories', details: { material: 'silicone', compatibility: 'phone' }, stock: 6, price: 20 },
    { name: 'legacy charger', category: 'Mobile Accessories', details: { wattage: '20W', compatibility: 'phone' }, stock: 8, price: 30 },
    { name: 'preowned phone', category: 'Pre-owned Devices', details: { batteryHealth: '90%' }, stock: 1, price: 90 }
  ].map((p, i) => ({ ...p, productId: `fixture-${i}`, createdAt: new Date('2026-01-01'), variations: p.variations?.map(v => ({ ...v, _id: new mongoose.Types.ObjectId() })) })));
}, { timeout: 60000 });
after(async () => { await mongoose.disconnect(); await db?.stop(); });
test('category uses one find, exact first, preserving hydrated exact and lean legacy JSON', async () => {
  const exact = await Product.find({ category: 'Mobile Phone' });
  const legacy = await Product.find({ category: 'Electronics' }).lean();
  const expected = [...exact.map(p => p.toObject({ virtuals: true, flattenMaps: true })), ...legacy.filter(p => p.details.camera)];
  let queries = 0;
  mongoose.set('debug', (collection, method) => { if (collection === 'products' && method === 'find') queries++; });
  try {
    const res = await request(app).get('/api/products/category/Mobile%20Phone');
    assert.equal(res.status, 200);
    assert.equal(queries, 1);
    assert.deepEqual(res.body, JSON.parse(JSON.stringify(expected)));
    assert.match(res.headers['server-timing'], /backend;dur=.*mongo;dur=/);
  } finally { mongoose.set('debug', false); }
});
test('legacy categories, parent categories and unknown categories retain matching semantics', async () => {
  for (const [category, names] of [
    ['Laptops', ['legacy laptop']], ['Phone Covers', ['legacy cover']],
    ['Chargers', ['legacy charger']], ['Preowned Phones', ['preowned phone']],
    ['Electronics', ['legacy phone', 'legacy laptop']], ['Unknown', []]
  ]) {
    const res = await request(app).get('/api/products/category/' + encodeURIComponent(category));
    assert.equal(res.status, 200); assert.deepEqual(res.body.map(p => p.name), names);
  }
});
test('catalog and literal search retain results and empty-search behavior', async () => {
  assert.equal((await request(app).get('/api/products')).body.length, 6);
  const search = await request(app).get('/api/products/search?query=phone');
  assert.equal(search.body.length, 3); assert.match(search.headers['server-timing'], /mongo;dur=/);
  assert.deepEqual((await request(app).get('/api/products/search?query=')).body, []);
  assert.deepEqual((await request(app).get('/api/products/search?query=%28.%2A%29')).body, []);
});
test('diagnostics redact all request/error details and throttle errors per process', async () => {
  const logs = []; const isolated = express();
  isolated.use('/api', createApiDiagnostics({ log: x => logs.push(x), now: () => 1000 }));
  isolated.get('/api/products/search', async (req, res) => {
    try { await timeMongo(req, Promise.reject(Object.assign(new Error('private-token@example.com'), { name: 'private-error' }))); }
    catch (e) { recordCatalogError(req, e); res.status(500).json({ message: 'failed' }); }
  });
  for (let i = 0; i < 2; i++) {
    const res = await request(isolated).get('/api/products/search?query=private-customer').set('Authorization', 'Bearer private-token').set('x-evolexx-proxy-time', '1');
    assert.equal(res.status, 500); assert.doesNotMatch(res.headers['server-timing'], /proxy_hop/);
  }
  assert.equal(logs.length, 1); assert.equal(logs[0].error, 'OtherError'); assert.equal(logs[0].queries, 1);
  assert.doesNotMatch(JSON.stringify(logs), /private|Bearer|@/);
});
test('private and mutation routes get no diagnostics', async () => {
  const isolated = express(); isolated.use('/api', createApiDiagnostics({ log() { assert.fail(); } }));
  isolated.all('*', (req, res) => res.sendStatus(200));
  for (const [method, path] of [['get', '/api/orders'], ['post', '/api/products'], ['get', '/api/products/private-id']]) {
    const res = await request(isolated)[method](path);
    assert.equal(res.headers['server-timing'], undefined);
  }
});
test('proxy-hop timing uses verified timestamps only and unsigned access stays blocked', async () => {
  const savedSecret = process.env.EDGE_PROXY_SECRET, savedRequired = process.env.REQUIRE_SIGNED_PROXY;
  const secret = 'diagnostic-test-only-secret'.repeat(3);
  try {
    process.env.EDGE_PROXY_SECRET = secret; process.env.REQUIRE_SIGNED_PROXY = 'true';
    const isolated = express();
    isolated.use('/api', createApiDiagnostics({ log() {} }), proxyIdentity);
    isolated.get('/api/products/search', (req, res) => res.json([]));
    const timestamp = String(Date.now() - 100), ip = '198.51.100.7';
    const signature = createHmac('sha256', secret).update(`${timestamp}\n${ip}\nGET\n/api/products/search`).digest('hex');
    const headers = { 'x-evolexx-client-ip': ip, 'x-evolexx-proxy-time': timestamp, 'x-evolexx-proxy-signature': signature };
    const valid = await request(isolated).get('/api/products/search').set(headers);
    assert.equal(valid.status, 200); assert.match(valid.headers['server-timing'], /proxy_hop;dur=/);
    const invalid = await request(isolated).get('/api/products/search').set({ ...headers, 'x-evolexx-proxy-signature': '0'.repeat(64) });
    assert.equal(invalid.status, 403); assert.doesNotMatch(invalid.headers['server-timing'], /proxy_hop/);
    assert.equal(invalid.headers['cache-control'], 'no-store');
  } finally {
    for (const [key, value] of [['EDGE_PROXY_SECRET', savedSecret], ['REQUIRE_SIGNED_PROXY', savedRequired]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
