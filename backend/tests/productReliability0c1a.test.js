import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || '0c1a_test_jwt_secret_value_long';
process.env.ORDER_PROXY_SECRET = process.env.ORDER_PROXY_SECRET || '0c1a_test_proxy_secret_value_long';

import app from '../app.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import LocalSale from '../models/LocalSale.js';
import Admin from '../models/Admin.js';
import User from '../models/userModel.js';
import Session from '../models/Session.js';
import cloudinary from '../config/cloudinary.js';
import { tokenHash } from '../services/sessions.js';
import { runProductSkuBackfill } from '../services/skuBackfill.js';
import { getMetaCatalogFeedPayload, invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';
import { expireOrders } from '../services/expireOrders.js';
import { normalizeBrandCode, buildCanonicalVariationKey, buildUniqueVariationSku } from '../utils/productCodes.js';

let replSet;
let admin;
let customer;
let adminCookie;
let customerCookie;
let counter = 1;

const adminPost = (url, body) => request(app).post(url).set('Cookie', adminCookie).set('Origin', 'http://localhost:3001').send(body);
const adminPut = (url, body) => request(app).put(url).set('Cookie', adminCookie).set('Origin', 'http://localhost:3001').send(body);
const adminPatch = (url, body) => request(app).patch(url).set('Cookie', adminCookie).set('Origin', 'http://localhost:3001').send(body);
const adminDelete = (url, body) => request(app).delete(url).set('Cookie', adminCookie).set('Origin', 'http://localhost:3001').send(body || {});
const adminGet = (url) => request(app).get(url).set('Cookie', adminCookie);
const userPost = (url, body) => request(app).post(url).set('Cookie', customerCookie).set('Origin', 'http://localhost:3000').send(body);

const makeOrderPayload = (productId, variation = undefined, quantity = 1) => ({
  orderItems: [{ product: String(productId), quantity, ...(variation ? { selectedVariation: { attributes: variation } } : {}) }],
  shippingAddress: {
    fullName: 'Nadia Buyer',
    email: 'nadia-0c1a@example.com',
    phone: '0771234567',
    address: '12 Lake Road',
    city: 'Colombo',
    postalCode: '00300',
  },
  paymentMethod: 'cod',
});

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '8.0.17' } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([Product.createIndexes(), Order.createIndexes(), ToBeShipped.createIndexes()]);

  admin = await Admin.create({ username: 'admin0c1a', email: 'admin-0c1a@example.com', password: 'StrongPassword123!', role: 'super_admin', isActive: true });
  customer = await User.create({ name: 'Nadia Buyer', email: 'nadia-0c1a@example.com', password: 'StrongPassword123!', isVerified: true });

  const adminToken = 'a'.repeat(64);
  const userToken = 'b'.repeat(64);
  await Session.create([
    { tokenHash: tokenHash(adminToken), kind: 'admin', actor: admin._id, expiresAt: new Date(Date.now() + 86400000) },
    { tokenHash: tokenHash(userToken), kind: 'user', actor: customer._id, expiresAt: new Date(Date.now() + 86400000) },
  ]);
  adminCookie = [`evolexx_admin=${adminToken}`];
  customerCookie = [`evolexx_user=${userToken}`];
}, { timeout: 60000 });

after(async () => {
  await mongoose.disconnect();
  await replSet?.stop();
});

test('stable productCode and variation SKU generation with collision handling', async () => {
  assert.equal(normalizeBrandCode({ details: { brand: 'Apple Inc.' } }), 'APPLEINC');
  assert.equal(normalizeBrandCode({ details: { brand: '' } }), 'GEN');
  assert.equal(buildCanonicalVariationKey({ Color: ' Titanium Black ', Storage: '256GB ' }), 'color=titanium black|storage=256gb');

  const used = new Set();
  assert.equal(buildUniqueVariationSku('EVX-ANKER-0001', { color: 'Black', wattage: '30W' }, used), 'EVX-ANKER-0001-BLACK-30W');
  assert.equal(buildUniqueVariationSku('EVX-ANKER-0001', { color: 'Black', wattage: '30W' }, used), 'EVX-ANKER-0001-BLACK-30W-V2');

  const res1 = await adminPost('/api/products', {
    name: `Anker Cable ${counter++}`,
    category: 'Cables',
    price: 3500,
    discountPrice: 2990,
    description: 'Braided USB-C fast charging cable 100W.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/cable1.jpg'],
    hasVariations: true,
    barcode: '0194644181239',
    gtin: '0194644181239',
    mpn: 'A8050',
    modelNumber: 'A8050-011',
    requiresSerialTracking: true,
    details: { brand: 'Anker', type: 'USB-C', length: '2m', compatibility: 'USB-C', color: 'Black', material: 'Nylon' },
    variations: [
      { attributes: { length: '1m', color: 'Black' }, stock: 5, price: 3200, discountPrice: 2800 },
      { attributes: { length: '2m', color: 'White' }, stock: 3 },
    ],
  });
  assert.equal(res1.status, 201);
  assert.match(res1.body.productCode, /^EVX-ANKER-0001$/);
  assert.match(res1.body.productId, /^PID-/);
  assert.equal(res1.body.gtin, '0194644181239');
  assert.equal(res1.body.requiresSerialTracking, true);
  assert.equal(res1.body.stock, 8);
  assert.equal(res1.body.variations[0].sku, 'EVX-ANKER-0001-BLACK-1M');
  assert.equal(res1.body.variations[1].sku, 'EVX-ANKER-0001-WHITE-2M');

  const res2 = await adminPost('/api/products', {
    name: `Anker Plug ${counter++}`,
    category: 'Chargers',
    price: 4500,
    stock: 4,
    description: 'Compact Anker 30W charger.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/charger1.jpg'],
    details: { brand: 'Anker', type: 'GaN', wattage: '30W', compatibility: 'USB-C', color: 'Black', cableLength: 'N/A', material: 'PC' },
  });
  assert.equal(res2.status, 201);
  assert.equal(res2.body.productCode, 'EVX-ANKER-0002');
});

test('partial unique indexes allow multiple legacy empty variation SKUs, and backfill dry-run/apply is idempotent', async () => {
  // Simulate multiple legacy products inserted without productCode and with empty variation SKUs
  const insertRes = await Product.collection.insertMany([
    {
      productId: `PID-LEG-${counter++}`,
      name: 'Legacy Sony Case A',
      slug: `legacy-sony-a-${counter++}`,
      category: 'Electronics',
      price: 1500,
      description: 'Legacy product with empty variation sku.',
      images: ['https://res.cloudinary.com/demo/image/upload/v1/products/legA.jpg'],
      hasVariations: true,
      stock: 4,
      details: { brand: 'Sony', camera: '12MP' },
      variations: [{ _id: new mongoose.Types.ObjectId(), attributes: { color: 'Black' }, stock: 4, sku: '' }],
      createdAt: new Date('2026-02-01'),
    },
    {
      productId: `PID-LEG-${counter++}`,
      name: 'Legacy Sony Case B',
      slug: `legacy-sony-b-${counter++}`,
      category: 'Electronics',
      price: 1800,
      description: 'Second legacy product with null variation sku.',
      images: ['https://res.cloudinary.com/demo/image/upload/v1/products/legB.jpg'],
      hasVariations: true,
      stock: 6,
      details: { brand: 'Sony', camera: '12MP' },
      variations: [{ _id: new mongoose.Types.ObjectId(), attributes: { color: 'Blue' }, stock: 6, sku: null }],
      createdAt: new Date('2026-02-02'),
    },
  ]);
  const legacyAId = insertRes.insertedIds[0];
  const legacyBId = insertRes.insertedIds[1];

  const dry = await runProductSkuBackfill({ dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.ok(dry.plannedCount >= 2);
  assert.equal(dry.updatedCount, 0);
  assert.equal(dry.indexReadiness.safeForPartialUniqueIndex, true);
  assert.ok(dry.indexReadiness.requiresPartialUniqueIndex);
  // Confirm zero DB writes on dry-run
  assert.equal((await Product.findById(legacyAId)).productCode, undefined);

  const applied = await runProductSkuBackfill({ dryRun: false });
  assert.equal(applied.dryRun, false);
  assert.equal(applied.updatedCount, applied.plannedCount);

  const updatedA = await Product.findById(legacyAId);
  const updatedB = await Product.findById(legacyBId);
  assert.equal(updatedA.productCode, 'EVX-SONY-0001');
  assert.equal(updatedA.variations[0].sku, 'EVX-SONY-0001-BLACK');
  assert.equal(updatedA.variations[0].variationKey, 'color=black');
  assert.equal(updatedA.stock, 4); // Stock preserved
  assert.equal(updatedA.slug.startsWith('legacy-sony-a-'), true); // Slug preserved
  assert.equal(updatedB.productCode, 'EVX-SONY-0002');
  assert.equal(updatedB.variations[0].sku, 'EVX-SONY-0002-BLUE');

  // Re-running backfill must be completely idempotent
  const rerun = await runProductSkuBackfill({ dryRun: false });
  assert.equal(rerun.plannedCount, 0);
  assert.equal(rerun.updatedCount, 0);
});

test('server-side validation rejects invalid prices, negative/float stock, duplicate variations, duplicate SKUs, and bad barcodes', async () => {
  const baseValid = {
    name: `Validation Phone ${counter++}`,
    category: 'Electronics',
    price: 50000,
    stock: 2,
    description: 'Validation check item.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/val1.jpg'],
    details: { brand: 'Apple' },
  };

  // discountPrice >= price rejected
  assert.equal((await adminPost('/api/products', { ...baseValid, discountPrice: 50000 })).status, 400);
  assert.equal((await adminPost('/api/products', { ...baseValid, discountPrice: 55000 })).status, 400);
  // negative or fractional stock rejected
  assert.equal((await adminPost('/api/products', { ...baseValid, stock: -1 })).status, 400);
  assert.equal((await adminPost('/api/products', { ...baseValid, stock: 1.5 })).status, 400);
  // bad GTIN rejected
  assert.equal((await adminPost('/api/products', { ...baseValid, gtin: '12345' })).status, 400);
  // duplicate normalized variations rejected (color: Black / storage: 128GB vs Storage: 128GB / Color: Black)
  const dupVarRes = await adminPost('/api/products', {
    ...baseValid,
    hasVariations: true,
    variations: [
      { attributes: { color: 'Black', storage: '128GB' }, stock: 2 },
      { attributes: { Storage: '128GB', Color: 'black ' }, stock: 3 },
    ],
  });
  assert.equal(dupVarRes.status, 409);

  // Duplicate SKU across products rejected cleanly with 409
  const customSku = `CUSTOM-UNIQ-${counter++}`;
  const firstSku = await adminPost('/api/products', {
    ...baseValid,
    hasVariations: true,
    variations: [{ attributes: { color: 'Black' }, stock: 2, sku: customSku }],
  });
  assert.equal(firstSku.status, 201);
  const dupSku = await adminPost('/api/products', {
    ...baseValid,
    name: `Dup SKU ${counter++}`,
    hasVariations: true,
    variations: [{ attributes: { color: 'Silver' }, stock: 1, sku: customSku }],
  });
  assert.equal(dupSku.status, 409);
});

test('visibility states gate public catalog/search/sitemap/Meta feed/checkout/POS while keeping OOS visible and admin search functional', async () => {
  const slugOos = `oos-public-item-${counter++}`;
  const slugInactive = `inactive-hidden-item-${counter++}`;
  const oosRes = await adminPost('/api/products', {
    name: `Visible OOS Earbuds ${counter++}`,
    category: 'Electronics',
    price: 9500,
    stock: 0,
    barcode: '8806090000111',
    description: 'Out of stock but visibly browsable product.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/oos.jpg'],
    details: { brand: 'Samsung' },
  });
  assert.equal(oosRes.status, 201);
  const oosId = oosRes.body._id;
  await Product.updateOne({ _id: oosId }, { $set: { slug: slugOos } });

  const hideRes = await adminPost('/api/products', {
    name: `Inactive Watch ${counter++}`,
    category: 'Electronics',
    price: 19500,
    stock: 5,
    barcode: '8806090000222',
    description: 'Product that will be set inactive then archived.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/hide.jpg'],
    details: { brand: 'Samsung' },
  });
  assert.equal(hideRes.status, 201);
  const hideId = hideRes.body._id;
  const hideCode = hideRes.body.productCode;
  await Product.updateOne({ _id: hideId }, { $set: { slug: slugInactive } });

  // OOS product stays publicly visible, in sitemap, and in Meta catalog feed (availability=out of stock), but cannot be bought
  assert.equal((await request(app).get(`/api/products/${oosId}`)).status, 200);
  const cartOos = await userPost('/api/users/cart', { productId: oosId, quantity: 1 });
  assert.equal(cartOos.status, 400);
  const checkoutOos = await userPost('/api/orders', makeOrderPayload(oosId));
  assert.equal(checkoutOos.status, 400);

  invalidateMetaCatalogFeedCache();
  let feed = await getMetaCatalogFeedPayload();
  assert.match(feed.csv, new RegExp(`${oosId},.*,out of stock,`));
  assert.match(feed.csv, new RegExp(`${hideId},.*,in stock,`));

  // Transition second product to inactive -> excluded from public endpoints, sitemap, Meta feed, cart, checkout, and POS
  const patchInactive = await adminPatch(`/api/products/${hideId}/status`, { status: 'inactive' });
  assert.equal(patchInactive.status, 200);
  assert.equal(patchInactive.body.status, 'inactive');
  assert.equal(patchInactive.body.isActive, false);

  assert.equal((await request(app).get(`/api/products/${hideId}`)).status, 404);
  assert.equal((await request(app).get(`/api/products/p/${slugInactive}`)).status, 404);
  assert.equal((await request(app).get(`/api/products/search?query=Inactive%20Watch`)).body.length, 0);
  const sitemapRes = await request(app).get('/api/products/sitemap.xml');
  assert.equal(sitemapRes.status, 200);
  assert.match(sitemapRes.text, new RegExp(slugOos));
  assert.doesNotMatch(sitemapRes.text, new RegExp(slugInactive));

  feed = await getMetaCatalogFeedPayload();
  assert.doesNotMatch(feed.csv, new RegExp(hideId));

  // Admin list/search by productCode or barcode still locates inactive/archived products
  const adminSearch = await adminGet(`/api/products/admin/list?status=inactive&search=${encodeURIComponent(hideCode)}`);
  assert.equal(adminSearch.status, 200);
  assert.equal(adminSearch.body.length, 1);
  assert.equal(adminSearch.body[0]._id, hideId);

  // Blocked on cart, checkout, and local sale
  assert.equal((await userPost('/api/users/cart', { productId: hideId, quantity: 1 })).status, 400);
  assert.equal((await userPost('/api/orders', makeOrderPayload(hideId))).status, 400);
  const posBlocked = await adminPost('/api/local-sales', {
    customerName: 'Walk In',
    customerPhone: '0771234567',
    items: [{ product: hideId, quantity: 1, unitPrice: 19500 }],
  });
  assert.equal(posBlocked.status, 400);
});

test('quick price edit preserves historical order snapshots, stock, and stockRevision while updating Meta feed', async () => {
  const created = await adminPost('/api/products', {
    name: `Price Snap Charger ${counter++}`,
    category: 'Electronics',
    price: 5000,
    discountPrice: 4200,
    stock: 10,
    description: 'Price snapshot charger.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/price1.jpg'],
    details: { brand: 'Baseus' },
  });
  assert.equal(created.status, 201);
  const pid = created.body._id;

  const placed = await userPost('/api/orders', makeOrderPayload(pid, undefined, 2));
  assert.equal(placed.status, 201);
  assert.equal(placed.body.orderItems[0].price, 4200);
  assert.equal((await Product.findById(pid)).stockRevision, 1);

  // Invalid quick price rejected
  assert.equal((await adminPatch(`/api/products/${pid}/price`, { price: 4000, discountPrice: 4500 })).status, 400);

  // Clear discountPrice and raise regular price -> stock & stockRevision unchanged; prior order keeps 4200
  const updatedPrice = await adminPatch(`/api/products/${pid}/price`, { price: 5500, discountPrice: null });
  assert.equal(updatedPrice.status, 200);
  assert.equal(updatedPrice.body.price, 5500);
  assert.equal(updatedPrice.body.discountPrice, undefined);
  assert.equal(updatedPrice.body.stock, 8);
  assert.equal(updatedPrice.body.stockRevision, 1);

  const historicOrder = await Order.findById(placed.body._id).lean();
  assert.equal(historicOrder.orderItems[0].price, 4200);

  const feed = await getMetaCatalogFeedPayload();
  assert.match(feed.csv, new RegExp(`${pid},.*,5500\\.00 LKR,,`));
});

test('explicit stock adjustment and PUT metadata edit prevent checkout/POS stock races and protect referenced variations', async () => {
  const created = await adminPost('/api/products', {
    name: `Race Guard Phone ${counter++}`,
    category: 'Electronics',
    price: 120000,
    description: 'Stock concurrency and variation safety phone.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/race1.jpg'],
    hasVariations: true,
    details: { brand: 'Apple' },
    variations: [
      { attributes: { storage: '128GB', color: 'Black' }, stock: 5, sku: `RACE-128-${counter}` },
      { attributes: { storage: '256GB', color: 'Silver' }, stock: 3, sku: `RACE-256-${counter}` },
    ],
  });
  assert.equal(created.status, 201);
  const pid = created.body._id;
  const var128 = created.body.variations[0];
  const var256 = created.body.variations[1];

  // Checkout orders 1 unit of 128GB -> stock becomes 4 + 3 = 7, stockRevision becomes 1
  const orderRes = await userPost('/api/orders', makeOrderPayload(pid, { storage: '128GB', color: 'Black' }, 1));
  assert.equal(orderRes.status, 201);

  // Local Sale sells 2 units of 256GB -> stock becomes 4 + 1 = 5, stockRevision becomes 2
  const posRes = await adminPost('/api/local-sales', {
    customerName: 'Store Buyer',
    customerPhone: '0775551234',
    items: [{ product: pid, quantity: 2, unitPrice: 120000, selectedVariation: { attributes: { storage: '256GB', color: 'Silver' } } }],
  });
  assert.equal(posRes.status, 201);
  const afterPos = await Product.findById(pid);
  assert.equal(afterPos.stock, 5);
  assert.equal(afterPos.stockRevision, 2);

  // Simulated stale/older admin client sends PUT with outdated stock: 99 and expectedStockRevision: 0 -> rejected 409
  const stalePut = await adminPut(`/api/products/${pid}`, {
    name: created.body.name,
    category: 'Electronics',
    price: 125000,
    description: 'Updated description',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/race1.jpg'],
    hasVariations: true,
    stock: 99,
    expectedStockRevision: 0,
    details: { brand: 'Apple' },
    variations: [
      { _id: var128._id, attributes: { storage: '128GB', color: 'Black' }, stock: 50 },
      { _id: var256._id, attributes: { storage: '256GB', color: 'Silver' }, stock: 50 },
    ],
  });
  assert.equal(stalePut.status, 409);

  // Even without expectedStockRevision (older admin UI compatibility), PUT MUST NOT overwrite live stock with stale stock=50
  const unguardedOldClientPut = await adminPut(`/api/products/${pid}`, {
    name: `${created.body.name} Updated`,
    category: 'Electronics',
    price: 125000,
    description: 'Updated description without revision header',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/race1.jpg'],
    hasVariations: true,
    stock: 100,
    details: { brand: 'Apple' },
    variations: [
      { _id: var128._id, attributes: { storage: '128GB', color: 'Black' }, stock: 50 },
      { _id: var256._id, attributes: { storage: '256GB', color: 'Silver' }, stock: 50 },
    ],
  });
  assert.equal(unguardedOldClientPut.status, 200);
  assert.equal(unguardedOldClientPut.body.stockProtected, true);
  assert.equal(unguardedOldClientPut.body.stock, 5); // Live stock 4 + 1 preserved!
  assert.equal(unguardedOldClientPut.body.variations[0].stock, 4);
  assert.equal(unguardedOldClientPut.body.variations[1].stock, 1);
  assert.equal(unguardedOldClientPut.body.slug, created.body.slug); // URL slug preserved

  // Deleting a variation referenced by Order/POS must fail 409, while deactivating (isActive: false) succeeds & preserves restoreStock!
  const dropVarRes = await adminPut(`/api/products/${pid}`, {
    name: `${created.body.name} Updated`,
    category: 'Electronics',
    price: 125000,
    description: 'Attempt to drop ordered variation',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/race1.jpg'],
    hasVariations: true,
    details: { brand: 'Apple' },
    variations: [{ _id: var256._id, attributes: { storage: '256GB', color: 'Silver' }, stock: 1 }],
  });
  assert.equal(dropVarRes.status, 409);

  // Explicit stock adjustment: missing reason -> 400; negative result -> 400; valid delta -> 200 & increments stockRevision
  assert.equal((await adminPatch(`/api/products/${pid}/stock`, { delta: 2, variationId: var128._id })).status, 400);
  assert.equal((await adminPatch(`/api/products/${pid}/stock`, { delta: -9, reason: 'correction', variationId: var128._id })).status, 400);
  const adjRes = await adminPatch(`/api/products/${pid}/stock`, {
    delta: 3,
    reason: 'restock',
    notes: 'Supplier batch',
    expectedStockRevision: 2,
    variationId: var128._id,
  });
  assert.equal(adjRes.status, 200);
  assert.equal(adjRes.body.stockRevision, 3);
  assert.equal(adjRes.body.stock, 8);
  assert.equal(adjRes.body.lastStockAdjustment.reason, 'restock');
  assert.equal(adjRes.body.lastStockAdjustment.delta, 3);

  // Order expiry releases reserved unit and increments stockRevision cleanly
  await Order.updateOne({ _id: orderRes.body._id }, { $set: { reserveExpiresAt: new Date(Date.now() - 1000) } });
  await expireOrders();
  const afterExpire = await Product.findById(pid);
  assert.equal(afterExpire.stock, 9);
  assert.equal(afterExpire.stockRevision, 4);
});

test('image cleanup waits for DB commit, protects historical order images, and DELETE archives without destroying records/images', async (t) => {
  const destroyed = [];
  t.mock.method(cloudinary.uploader, 'destroy', async (publicId) => {
    destroyed.push(publicId);
    return { result: 'ok' };
  });

  const sharedUrl = 'https://res.cloudinary.com/demo/image/upload/v123/products/used-in-order.jpg';
  const unusedUrl = 'https://res.cloudinary.com/demo/image/upload/v123/products/unused-old.jpg';
  const replacementUrl = 'https://res.cloudinary.com/demo/image/upload/v123/products/new-image.jpg';

  const created = await adminPost('/api/products', {
    name: `Media Safety Case ${counter++}`,
    category: 'Electronics',
    price: 2500,
    stock: 4,
    description: 'Image cleanup & archive check.',
    images: [sharedUrl, unusedUrl],
    details: { brand: 'Spigen' },
  });
  assert.equal(created.status, 201);
  const pid = created.body._id;

  // Create order referencing sharedUrl
  const placed = await userPost('/api/orders', makeOrderPayload(pid, undefined, 1));
  assert.equal(placed.status, 201);

  // Failed PUT validation (discountPrice >= price) must destroy ZERO images
  const badPut = await adminPut(`/api/products/${pid}`, {
    name: created.body.name,
    category: 'Electronics',
    price: 2500,
    discountPrice: 3000,
    description: 'Bad discount edit',
    images: [replacementUrl],
    details: { brand: 'Spigen' },
  });
  assert.equal(badPut.status, 400);
  assert.equal(destroyed.length, 0);

  // Valid PUT removing sharedUrl and unusedUrl destroys ONLY unusedUrl (preserving order asset)
  const goodPut = await adminPut(`/api/products/${pid}`, {
    name: created.body.name,
    category: 'Electronics',
    price: 2600,
    description: 'Replaced images',
    images: [replacementUrl],
    details: { brand: 'Spigen' },
  });
  assert.equal(goodPut.status, 200);
  assert.deepEqual(destroyed, ['products/unused-old']);

  // DELETE /api/products/:id archives product and preserves images & historical lookup
  const archived = await adminDelete(`/api/products/${pid}`, { reason: 'End of life model' });
  assert.equal(archived.status, 200);
  assert.equal(archived.body.archived, true);
  assert.equal(archived.body.product.status, 'archived');
  assert.equal(archived.body.product.isActive, false);
  assert.equal(destroyed.length, 1); // No image destroyed on archive

  const stillInDb = await Product.findById(pid).lean();
  assert.ok(stillInDb);
  assert.equal(stillInDb.status, 'archived');

  // Hard order delete guard: default disabled (403); even with ALLOW_ORDER_HARD_DELETE=true, paid order returns 409
  const defaultBlocked = await request(app)
    .delete(`/api/orders/${placed.body._id}`)
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session')
    .set('Origin', 'http://localhost:3001');
  assert.equal(defaultBlocked.status, 403);

  await Order.updateOne({ _id: placed.body._id }, { $set: { isPaid: true, paymentStatus: 'completed', status: 'declined' } });
  process.env.ALLOW_ORDER_HARD_DELETE = 'true';
  try {
    const blockedPaidDelete = await request(app)
      .delete(`/api/orders/${placed.body._id}`)
      .set('Cookie', adminCookie)
      .set('Authorization', 'Bearer admin-session')
      .set('Origin', 'http://localhost:3001');
    assert.equal(blockedPaidDelete.status, 409);
  } finally {
    delete process.env.ALLOW_ORDER_HARD_DELETE;
  }
});


test('concurrent product creation collision retry, mixed empty/non-empty variation SKUs, concurrent quick-price revision, simultaneous legacy PUT vs checkout/POS, and inactive variation filtering', async () => {
  // 1. Concurrent POST /api/products for same brand retries E11000 safely and assigns distinct EVX codes
  const makeBrandPayload = (suffix) => ({
    name: `Belkin Hub ${suffix} ${counter++}`,
    category: 'Electronics',
    price: 8500,
    stock: 4,
    description: 'Concurrent brand code assignment check.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/belkin.jpg'],
    details: { brand: 'Belkin' },
  });
  const concurrentCreates = await Promise.all([
    adminPost('/api/products', makeBrandPayload('A')),
    adminPost('/api/products', makeBrandPayload('B')),
    adminPost('/api/products', makeBrandPayload('C')),
  ]);
  assert.deepEqual(concurrentCreates.map(r => r.status).sort(), [201, 201, 201]);
  const assignedCodes = concurrentCreates.map(r => r.body.productCode).sort();
  assert.deepEqual(assignedCodes, ['EVX-BELKIN-0001', 'EVX-BELKIN-0002', 'EVX-BELKIN-0003']);

  // 2. Partial unique multikey index with mixed omitted/empty and non-empty SKUs within & across products
  await Product.collection.insertOne({
    productId: `PID-MIX-${counter++}`,
    name: 'Legacy Mixed SKU Item',
    slug: `legacy-mixed-sku-${counter++}`,
    category: 'Electronics',
    price: 5000,
    description: 'Contains two variations where one has empty SKU (omitted by partial filter) and one has explicit SKU.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/mix.jpg'],
    hasVariations: true,
    stock: 4,
    details: { brand: 'Belkin' },
    variations: [
      { _id: new mongoose.Types.ObjectId(), attributes: { color: 'Red' }, stock: 2, sku: '' },
      { _id: new mongoose.Types.ObjectId(), attributes: { color: 'Green' }, stock: 2, sku: 'MIX-NONEMPTY-01' },
    ],
  });
  // In-product duplicate custom SKU rejected
  const dupInProduct = await adminPost('/api/products', {
    name: `Dup In Product ${counter++}`,
    category: 'Electronics',
    price: 5000,
    description: 'Duplicate SKU inside same product.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/dup1.jpg'],
    hasVariations: true,
    details: { brand: 'Belkin' },
    variations: [
      { attributes: { color: 'Black' }, stock: 1, sku: 'SAME-SKU-99' },
      { attributes: { color: 'White' }, stock: 1, sku: 'same-sku-99' },
    ],
  });
  assert.equal(dupInProduct.status, 409);
  // Cross-product duplicate custom SKU rejected
  const dupCrossProduct = await adminPost('/api/products', {
    name: `Dup Cross Product ${counter++}`,
    category: 'Electronics',
    price: 5000,
    description: 'Duplicate SKU across products.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/dup2.jpg'],
    hasVariations: true,
    details: { brand: 'Belkin' },
    variations: [{ attributes: { color: 'Blue' }, stock: 1, sku: 'MIX-NONEMPTY-01' }],
  });
  assert.equal(dupCrossProduct.status, 409);

  // 3. Concurrent quick-price edits with expectedPriceRevision stale-write guard
  const target = concurrentCreates[0].body;
  const concurrentPrices = await Promise.all([
    adminPatch(`/api/products/${target._id}/price`, { price: 8900, expectedPriceRevision: 0 }),
    adminPatch(`/api/products/${target._id}/price`, { price: 9100, expectedPriceRevision: 0 }),
  ]);
  const priceStatuses = concurrentPrices.map(r => r.status).sort();
  assert.deepEqual(priceStatuses, [200, 409]);
  const afterQuickPrice = await Product.findById(target._id);
  assert.equal(afterQuickPrice.priceRevision, 1);

  // 4. Simultaneous legacy-client PUT metadata edit + online checkout + POS sale preserves exact stock
  const raceProdRes = await adminPost('/api/products', {
    name: `Simultaneous Race Item ${counter++}`,
    category: 'Electronics',
    price: 15000,
    stock: 10,
    description: 'Race test.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/sim.jpg'],
    details: { brand: 'Belkin' },
  });
  assert.equal(raceProdRes.status, 201);
  const simId = raceProdRes.body._id;

  const [putRes, chkRes, posRes] = await Promise.all([
    adminPut(`/api/products/${simId}`, {
      name: `${raceProdRes.body.name} Renamed`,
      category: 'Electronics',
      price: 15000,
      stock: 999, // Stale legacy stock field
      description: 'Concurrent metadata save',
      images: ['https://res.cloudinary.com/demo/image/upload/v1/products/sim.jpg'],
      details: { brand: 'Belkin' },
    }),
    userPost('/api/orders', makeOrderPayload(simId, undefined, 2)),
    adminPost('/api/local-sales', {
      customerName: 'POS Buyer',
      customerPhone: '0771112222',
      items: [{ product: simId, quantity: 3, unitPrice: 15000 }],
    }),
  ]);
  assert.equal(chkRes.status, 201);
  assert.equal(posRes.status, 201);
  assert.ok([200, 409].includes(putRes.status));
  const simAfter = await Product.findById(simId);
  assert.equal(simAfter.stock, 5); // 10 - 2 - 3 = 5 preserved under concurrency!

  // 5. Active product with inactive variation: public catalog + Meta catalogue feed use eligible active variations only
  const mixedActiveRes = await adminPost('/api/products', {
    name: `Mixed Active Variants ${counter++}`,
    category: 'Electronics',
    price: 25000,
    description: 'One cheap inactive variation and one pricier active variation.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/vars.jpg'],
    hasVariations: true,
    details: { brand: 'Belkin' },
    variations: [
      { attributes: { edition: 'Disabled Cheap' }, stock: 10, price: 10000, isActive: false },
      { attributes: { edition: 'Active Standard' }, stock: 2, price: 22000, discountPrice: 19900, isActive: true },
    ],
  });
  assert.equal(mixedActiveRes.status, 201);
  const mixedId = mixedActiveRes.body._id;
  // Admin view retains both variations, aggregate stock reflects active variations only (2)
  assert.equal(mixedActiveRes.body.stock, 2);
  const adminView = await adminGet(`/api/products/admin/${mixedId}`);
  assert.equal(adminView.body.variations.length, 2);

  // Public API exposes ONLY active variation & stock
  const publicView = await request(app).get(`/api/products/${mixedId}`);
  assert.equal(publicView.status, 200);
  assert.equal(publicView.body.variations.length, 1);
  assert.equal(publicView.body.variations[0].attributes.edition, 'Active Standard');
  assert.equal(publicView.body.stock, 2);

  // Buying inactive variation blocked in checkout & POS
  assert.equal((await userPost('/api/orders', makeOrderPayload(mixedId, { edition: 'Disabled Cheap' }, 1))).status, 400);

  // Meta catalogue feed uses eligible active offer (22000 / 19900, ignoring 10000 inactive variation)
  invalidateMetaCatalogFeedCache();
  const feed = await getMetaCatalogFeedPayload();
  assert.match(feed.csv, new RegExp(`${mixedId},.*,in stock,.*,22000\\.00 LKR,19900\\.00 LKR,`));
});

test('partial unique multikey variation SKU index allows mixed populated and missing SKUs across products', async () => {
  const indexes = await Product.collection.indexes();
  const skuIdx = indexes.find((idx) => idx.key && idx.key['variations.sku'] === 1);
  assert.ok(skuIdx, 'Expected variations.sku index to exist');
  assert.equal(skuIdx.unique, true);

  const skuA = `MIX-SKU-A-${counter++}`;
  const skuB = `MIX-SKU-B-${counter++}`;

  // Product 1: mix of populated SKU, empty whitespace SKU, and omitted SKU
  const prod1 = await adminPost('/api/products', {
    name: `Mixed SKU Index A ${counter++}`,
    category: 'Electronics',
    price: 10000,
    description: 'Mixed populated and omitted variation SKUs product 1.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/sku-mix-1.jpg'],
    hasVariations: true,
    details: { brand: 'Anker' },
    variations: [
      { attributes: { color: 'Black' }, stock: 2, sku: skuA },
      { attributes: { color: 'White' }, stock: 3, sku: '   ' },
      { attributes: { color: 'Blue' }, stock: 4 },
    ],
  });
  assert.equal(prod1.status, 201);

  // Product 2: also contains omitted/empty variation SKUs AND its own unique populated SKU
  const prod2 = await adminPost('/api/products', {
    name: `Mixed SKU Index B ${counter++}`,
    category: 'Electronics',
    price: 12000,
    description: 'Mixed populated and omitted variation SKUs product 2.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/sku-mix-2.jpg'],
    hasVariations: true,
    details: { brand: 'Anker' },
    variations: [
      { attributes: { color: 'Red' }, stock: 5, sku: '' },
      { attributes: { color: 'Green' }, stock: 6, sku: skuB },
      { attributes: { color: 'Yellow' }, stock: 1 },
    ],
  });
  assert.equal(prod2.status, 201);

  // Reusing skuA across products is rejected cleanly (409)
  const dupAcross = await adminPost('/api/products', {
    name: `Mixed SKU Dup ${counter++}`,
    category: 'Electronics',
    price: 12000,
    description: 'Should reject duplicate populated SKU.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/sku-mix-dup.jpg'],
    hasVariations: true,
    details: { brand: 'Anker' },
    variations: [
      { attributes: { color: 'Black' }, stock: 2, sku: skuA },
    ],
  });
  assert.ok([400, 409].includes(dupAcross.status));
});
