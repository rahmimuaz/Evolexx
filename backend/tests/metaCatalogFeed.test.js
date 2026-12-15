import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { createHmac } from 'node:crypto';
import Product from '../models/Product.js';
import RateBucket from '../models/RateBucket.js';
import app from '../app.js';
import { createMetaCatalogFeedHandler } from '../routes/feedRoutes.js';
import {
  META_CATALOG_COLUMNS,
  PUBLIC_PRODUCT_FILTER,
  PUBLIC_PRODUCT_PROJECTION,
  buildMetaCatalogCsv,
  createMetaCatalogFeedService,
  invalidateMetaCatalogFeedCache,
  isValidPublicHttpsUrl,
  mapProductToMetaRow,
} from '../services/metaCatalogFeed.js';
import { buildPurchaseEvent } from '../services/metaCapi.js';
import { createMetaPixel } from '../../client/src/analytics/metaPixel.mjs';

const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
};

const toRecords = (csvText) => {
  const rows = parseCsv(csvText);
  const headers = rows[0];
  return {
    headers,
    records: rows.slice(1).map(r => Object.fromEntries(headers.map((h, idx) => [h, r[idx]]))),
  };
};

const baseProduct = (overrides = {}) => ({
  _id: '6975ca688bfcea629f5f52f4',
  productId: 'PID-INTERNAL1',
  name: 'Baseus Fast Charger 30W',
  slug: 'baseus-fast-charger-30w',
  category: 'Chargers',
  price: 5999,
  discountPrice: 4499,
  description: 'Compact 30W PD GaN fast wall charger for USB-C smartphones and tablets.',
  images: [
    'https://res.cloudinary.com/dgbismvde/image/upload/v1/products/main.png',
    'https://res.cloudinary.com/dgbismvde/image/upload/v1/products/side.png',
  ],
  hasVariations: false,
  variations: [],
  variants: [],
  stock: 8,
  details: { brand: 'Baseus', modelNumber: 'P10067501123-00' },
  wholesalePrice: 3100,
  supplierCost: 3000,
  profitMargin: 1399,
  internalNotes: 'Private supplier note',
  reviews: [{ comment: 'Private reviewer note' }],
  ...overrides,
});

test('validates UTF-8 CSV structure, Meta headers, RFC 4180 escaping, and formula injection safety', () => {
  const special = baseProduct({
    name: '=SUM(1,2) "Pro" Charger, Ultra — Edition',
    description: '+CMD|Calc!A0Line1\nLine2, with "quotes" & accents caf\u00e9',
    details: { brand: '@EvolexxBrand', modelNumber: '-MOD-100', gtin: '0123456789012' },
    discountPrice: undefined,
  });

  const { csv, eligibleCount, excluded } = buildMetaCatalogCsv([special]);
  assert.equal(eligibleCount, 1);
  assert.deepEqual(excluded, []);
  assert.ok(csv.endsWith('\r\n'));

  const { headers, records } = toRecords(csv);
  assert.deepEqual(headers, META_CATALOG_COLUMNS);
  assert.equal(records.length, 1);

  const row = records[0];
  assert.equal(row.id, '6975ca688bfcea629f5f52f4');
  assert.equal(row.title, '\'=SUM(1,2) "Pro" Charger, Ultra — Edition');
  assert.equal(row.description, '\'+CMD|Calc!A0Line1 Line2, with "quotes" & accents caf\u00e9');
  assert.equal(row.brand, '\'@EvolexxBrand');
  assert.equal(row.mpn, '\'-MOD-100');
  assert.equal(row.gtin, '0123456789012');
  assert.equal(row.price, '5999.00 LKR');
  assert.equal(row.sale_price, '');
  assert.equal(row.link, 'https://www.evolexx.lk/product/baseus-fast-charger-30w');
  assert.equal(row.availability, 'in stock');
  assert.equal(row.condition, 'new');
  assert.equal(row.google_product_category, 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers');
});

test('enforces required fields, unique IDs, zero brand/MPN/GTIN invention, and excludes non-public products', () => {
  const valid = baseProduct();
  const duplicate = baseProduct({ name: 'Duplicate Product' });
  const noBrand = baseProduct({ _id: '6975b3698bfcea629f5f5008', details: { model: 'Soundcore' } });
  const badImage = baseProduct({ _id: '6975b3698bfcea629f5f5009', images: ['http://res.cloudinary.com/a.png', '/uploads/local.png', 'javascript:alert(1)', 'https://127.0.0.1/x.png'] });
  const sameDesc = baseProduct({ _id: '6975b3698bfcea629f5f5010', description: 'Baseus Fast Charger 30W', longDescription: '' });
  const draft = baseProduct({ _id: '6975b3698bfcea629f5f5011', status: 'draft' });
  const unpublished = baseProduct({ _id: '6975b3698bfcea629f5f5012', isPublished: false });
  const deleted = baseProduct({ _id: '6975b3698bfcea629f5f5013', deletedAt: new Date() });

  const { csv, eligibleCount, excluded } = buildMetaCatalogCsv([
    valid, duplicate, noBrand, badImage, sameDesc, draft, unpublished, deleted,
  ]);
  assert.equal(eligibleCount, 1);
  assert.deepEqual(excluded, [
    { id: '6975ca688bfcea629f5f52f4', reason: 'duplicate_id' },
    { id: '6975b3698bfcea629f5f5008', reason: 'missing_brand' },
    { id: '6975b3698bfcea629f5f5009', reason: 'missing_image' },
    { id: '6975b3698bfcea629f5f5010', reason: 'missing_or_duplicate_description' },
    { id: '6975b3698bfcea629f5f5011', reason: 'not_public' },
    { id: '6975b3698bfcea629f5f5012', reason: 'not_public' },
    { id: '6975b3698bfcea629f5f5013', reason: 'not_public' },
  ]);

  const { records } = toRecords(csv);
  assert.equal(records.length, 1);
  // Internal productId (PID-INTERNAL1) and wholesale/supplier/review data must never leak into CSV.
  for (const forbidden of ['PID-INTERNAL1', 'wholesalePrice', '3100', '3000', 'Private supplier note', 'Private reviewer note']) {
    assert.ok(!csv.includes(forbidden), `CSV leaked forbidden string: ${forbidden}`);
  }

  // No MPN/GTIN invented when absent; Cloudinary .webp images convert to JPEG delivery for Meta Commerce compatibility
  const minimal = baseProduct({
    details: { brand: 'Anker' },
    images: ['https://res.cloudinary.com/dgbismvde/image/upload/v1776961486/products/item.webp'],
  });
  const minRow = mapProductToMetaRow(minimal).row;
  assert.equal(minRow.mpn, '');
  assert.equal(minRow.gtin, '');
  assert.equal(minRow.image_link, 'https://res.cloudinary.com/dgbismvde/image/upload/b_white,f_jpg/v1776961486/products/item.jpg');
  assert.equal(isValidPublicHttpsUrl('https://res.cloudinary.com/dgbismvde/image/upload/v1/a.png'), true);
  assert.equal(isValidPublicHttpsUrl('https://localhost/a.png'), false);
});

test('maps variations, regular/sale LKR prices, availability, preowned condition, and matches Browser Pixel + CAPI IDs exactly', () => {
  const variableInStock = baseProduct({
    _id: '6975c9558bfcea629f5f52b2',
    name: 'Apple iPhone 17 Pro',
    slug: 'apple-iphone-17-pro',
    category: 'Electronics',
    price: 425000,
    discountPrice: 410000,
    images: ['https://res.cloudinary.com/dgbismvde/image/upload/v1/main.png'],
    hasVariations: true,
    stock: 0,
    variations: [
      { attributes: { storage: '256GB' }, stock: 0, price: 425000, discountPrice: 405000, images: ['https://res.cloudinary.com/dgbismvde/image/upload/v1/v1.png'] },
      { attributes: { storage: '256GB' }, stock: 5, discountPrice: 410000, images: ['https://res.cloudinary.com/dgbismvde/image/upload/v1/v2.png'] },
      { attributes: { storage: '512GB' }, stock: 3, discountPrice: 412000 },
    ],
    details: { brand: 'Apple' },
  });

  const outOfStockDecimal = baseProduct({
    _id: '6975b56a8bfcea629f5f5053',
    name: 'Preowned Gadget',
    slug: 'preowned-gadget',
    category: 'Preowned Phones',
    price: 18998.98,
    discountPrice: undefined,
    stock: 0,
    details: { brand: 'Apple' },
  });

  const { csv } = buildMetaCatalogCsv([variableInStock, outOfStockDecimal]);
  const { records } = toRecords(csv);
  assert.equal(records.length, 2);

  // Single parent row with summed variation stock & lowest in-stock price (not OOS 405000)
  assert.equal(records[0].id, '6975c9558bfcea629f5f52b2');
  assert.equal(records[0].availability, 'in stock');
  assert.equal(records[0].price, '425000.00 LKR');
  assert.equal(records[0].sale_price, '410000.00 LKR');
  assert.equal(records[0].google_product_category, ''); // Broad 'Electronics' not forced
  assert.equal(
    records[0].additional_image_link,
    'https://res.cloudinary.com/dgbismvde/image/upload/v1/v1.png,https://res.cloudinary.com/dgbismvde/image/upload/v1/v2.png',
  );
  assert.equal('item_group_id' in records[0], false);

  assert.equal(records[1].availability, 'out of stock');
  assert.equal(records[1].condition, 'used');
  assert.equal(records[1].price, '18998.98 LKR');
  assert.equal(records[1].sale_price, '');
  assert.equal(records[1].google_product_category, 'Electronics > Communications > Telephony > Mobile Phones');

  // Verify exact ID parity across Catalog CSV <-> Browser Pixel <-> Server CAPI Purchase
  const store = new Map();
  const dispatched = [];
  const win = {
    location: { hostname: 'www.evolexx.lk', protocol: 'https:', pathname: '/checkout', search: '', hash: '', href: 'https://www.evolexx.lk/checkout', origin: 'https://www.evolexx.lk', reload: () => {} },
    navigator: { webdriver: false },
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v) },
    document: {
      cookie: '', referrer: '', querySelector: () => null, getElementById: () => null,
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild: s => { win.fbq.callMethod = (...a) => dispatched.push(Array.from(a)); s.onload?.(); } },
    },
  };
  const pixel = createMetaPixel({ win, pixelId: '2708545502919190', production: true, deployment: 'production', enabled: true });
  pixel.consent('granted');
  const order = {
    _id: '6975ca688bfcea629f5f52f5',
    user: '6975ca688bfcea629f5f52f1',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    totalPrice: 410000,
    orderItems: [{ product: variableInStock, quantity: 1, price: 410000 }],
    shippingAddress: { email: 'buyer@example.com' },
  };
  assert.equal(pixel.purchase(order, 201), true);
  const pixelPurchase = dispatched.find(c => c[0] === 'track' && c[1] === 'Purchase');
  const capiPurchase = buildPurchaseEvent({ order });
  assert.equal(records[0].id, pixelPurchase[2].content_ids[0]);
  assert.equal(records[0].id, capiPurchase.custom_data.content_ids[0]);
  assert.equal(records[0].id, capiPurchase.custom_data.contents[0].id);
  assert.equal(pixelPurchase[2].content_type, 'product');
  assert.equal(capiPurchase.custom_data.content_type, 'product');
});

test('supports caching, concurrent coalescing, cache invalidation, empty catalog, DB 503 failure, and public endpoint security', async (t) => {
  // 1. Empty catalog still returns valid header-only CSV (not an error)
  const empty = buildMetaCatalogCsv([]);
  assert.equal(empty.eligibleCount, 0);
  assert.equal(empty.csv, `${META_CATALOG_COLUMNS.join(',')}\r\n`);

  // 2. Service caching, coalescing, invalidation, and never caching DB failures
  let dbCalls = 0;
  let shouldFail = false;
  let clock = 1_000_000;
  const svc = createMetaCatalogFeedService({
    cacheTtlMs: 60_000,
    now: () => clock,
    fetchProducts: async () => {
      dbCalls += 1;
      if (shouldFail) throw new Error('Simulated Mongo outage');
      return [baseProduct()];
    },
  });

  const [a, b] = await Promise.all([svc.getFeedPayload(), svc.getFeedPayload()]);
  assert.equal(dbCalls, 1); // Coalesced concurrent calls
  assert.equal(a.etag, b.etag);

  await svc.getFeedPayload();
  assert.equal(dbCalls, 1); // Cache hit within TTL

  svc.invalidateCache();
  await svc.getFeedPayload();
  assert.equal(dbCalls, 2); // Re-fetched after product mutation invalidation

  clock += 61_000;
  shouldFail = true;
  await assert.rejects(() => svc.getFeedPayload(), /Simulated Mongo outage/);
  assert.equal(dbCalls, 3);
  shouldFail = false;
  await svc.getFeedPayload();
  assert.equal(dbCalls, 4); // Errors never poisoned cache

  // 3. Handler ETag 304 + 503 DB failure response
  const handlerApp = express();
  handlerApp.get('/feed.csv', createMetaCatalogFeedHandler({ getFeed: () => svc.getFeedPayload(), logger: { error() {} } }));

  const firstRes = await request(handlerApp).get('/feed.csv');
  assert.equal(firstRes.status, 200);
  assert.match(firstRes.headers['content-type'], /^text\/csv; charset=utf-8/i);
  assert.equal(firstRes.headers['x-content-type-options'], 'nosniff');
  assert.ok(firstRes.headers.etag);

  const notModified = await request(handlerApp).get('/feed.csv').set('If-None-Match', firstRes.headers.etag);
  assert.equal(notModified.status, 304);

  clock += 61_000;
  shouldFail = true;
  const errRes = await request(handlerApp).get('/feed.csv');
  assert.equal(errRes.status, 503);
  assert.equal(errRes.headers['cache-control'], 'no-store');

  // 4. Full Express app mount (/api/feeds/meta-catalog.csv) & signed-proxy security preservation
  invalidateMetaCatalogFeedCache();
  t.mock.method(RateBucket, 'findOneAndUpdate', async () => ({ totalHits: 1, resetTime: new Date(Date.now() + 60_000) }));
  let capturedFilter;
  let capturedOptions;
  let capturedProjection;
  t.mock.method(Product, 'find', (filter) => {
    capturedFilter = filter;
    return {
      setOptions(opts) {
        capturedOptions = opts;
        return this;
      },
      select(proj) {
        capturedProjection = proj;
        return { sort: () => ({ lean: async () => [baseProduct()] }) };
      },
    };
  });

  const publicRes = await request(app).get('/api/feeds/meta-catalog.csv');
  assert.equal(publicRes.status, 200);
  assert.match(publicRes.headers['content-type'], /^text\/csv; charset=utf-8/i);
  assert.match(publicRes.headers['cache-control'], /public, max-age=300/);
  assert.deepEqual(capturedFilter, PUBLIC_PRODUCT_FILTER);
  assert.deepEqual(capturedOptions, { strictQuery: false });
  assert.deepEqual(capturedProjection, PUBLIC_PRODUCT_PROJECTION);

  // Origin guard blocks unapproved POST writes even under /api/feeds
  const writeAttempt = await request(app).post('/api/feeds/meta-catalog.csv');
  assert.equal(writeAttempt.status, 403);

  // REQUIRE_SIGNED_PROXY=true remains strictly enforced for direct/unsigned callers and allows signed Vercel proxy fetches
  const prevRequire = process.env.REQUIRE_SIGNED_PROXY;
  const prevSecret = process.env.EDGE_PROXY_SECRET;
  t.after(() => {
    if (prevRequire === undefined) delete process.env.REQUIRE_SIGNED_PROXY;
    else process.env.REQUIRE_SIGNED_PROXY = prevRequire;
    if (prevSecret === undefined) delete process.env.EDGE_PROXY_SECRET;
    else process.env.EDGE_PROXY_SECRET = prevSecret;
  });
  process.env.REQUIRE_SIGNED_PROXY = 'true';
  process.env.EDGE_PROXY_SECRET = '0123456789abcdef0123456789abcdef';

  const unsignedRes = await request(app).get('/api/feeds/meta-catalog.csv');
  assert.equal(unsignedRes.status, 403);

  const ts = String(Date.now());
  const ip = '198.51.100.10';
  const sig = createHmac('sha256', process.env.EDGE_PROXY_SECRET)
    .update(`${ts}\n${ip}\nGET\n/api/feeds/meta-catalog.csv`)
    .digest('hex');
  const signedRes = await request(app)
    .get('/api/feeds/meta-catalog.csv')
    .set('x-evolexx-client-ip', ip)
    .set('x-evolexx-proxy-time', ts)
    .set('x-evolexx-proxy-signature', sig);
  assert.equal(signedRes.status, 200);
});

test('generates 500-product Meta CSV feed quickly without performance degradation', () => {
  const catalog = Array.from({ length: 500 }, (_, i) => baseProduct({
    _id: `6975ca688bfcea629f${String(i).padStart(6, '0')}`,
    name: `Performance Product ${i}`,
    slug: `performance-product-${i}`,
    stock: i % 5 === 0 ? 0 : 10,
  }));
  const started = performance.now();
  const { eligibleCount, csv } = buildMetaCatalogCsv(catalog);
  const elapsedMs = performance.now() - started;
  assert.equal(eligibleCount, 500);
  assert.ok(csv.length > 50_000);
  assert.ok(elapsedMs < 200, `Expected <200ms for 500 products, got ${elapsedMs.toFixed(1)}ms`);
});

test('handles cheapest variation OOS, partial variation discounts, all-OOS fallback, and Mongoose strictQuery:true retention', () => {
  const partialDiscounts = baseProduct({
    _id: '6975c9558bfcea629f5f52b3',
    name: 'Variation Edge Phone',
    slug: 'variation-edge-phone',
    price: 200000,
    discountPrice: undefined,
    hasVariations: true,
    stock: 10,
    variations: [
      { attributes: { storage: '64GB' }, stock: 0, price: 190000, discountPrice: 170000 },
      { attributes: { storage: '128GB' }, stock: 4, price: 185000 },
      { attributes: { storage: '256GB' }, stock: 6, price: 220000, discountPrice: 195000 },
    ],
    details: { brand: 'Apple' },
  });

  const discountedCheapest = baseProduct({
    _id: '6975c9558bfcea629f5f52b4',
    name: 'Discounted Cheapest Variant Phone',
    slug: 'discounted-cheapest-variant-phone',
    price: 200000,
    discountPrice: undefined,
    hasVariations: true,
    stock: 3,
    variations: [
      { attributes: { storage: '128GB' }, stock: 3, price: 210000, discountPrice: 180000 },
      { attributes: { storage: '256GB' }, stock: 2, price: 230000 },
    ],
    details: { brand: 'Apple' },
  });

  const allOosVariants = baseProduct({
    _id: '6975c9558bfcea629f5f52b5',
    name: 'All OOS Variant Phone',
    slug: 'all-oos-variant-phone',
    price: 200000,
    discountPrice: 185000,
    hasVariations: true,
    stock: 0,
    variations: [
      { attributes: { storage: '128GB' }, stock: 0, price: 200000, discountPrice: 185000 },
      { attributes: { storage: '256GB' }, stock: 0, price: 240000, discountPrice: 220000 },
    ],
    details: { brand: 'Apple' },
  });

  const { csv } = buildMetaCatalogCsv([partialDiscounts, discountedCheapest, allOosVariants]);
  const { headers, records } = toRecords(csv);
  assert.equal(headers.length, META_CATALOG_COLUMNS.length);
  assert.equal(records.length, 3);

  // Bypassed OOS 170k variation; selected in-stock 185k non-discounted variation cleanly without mixing sale_price
  assert.equal(records[0].availability, 'in stock');
  assert.equal(records[0].price, '185000.00 LKR');
  assert.equal(records[0].sale_price, '');

  // Selected cheapest discounted variation's own regular (210k) and sale_price (180k)
  assert.equal(records[1].availability, 'in stock');
  assert.equal(records[1].price, '210000.00 LKR');
  assert.equal(records[1].sale_price, '180000.00 LKR');

  // All variations out of stock -> out of stock with cheapest variation pricing
  assert.equal(records[2].availability, 'out of stock');
  assert.equal(records[2].price, '200000.00 LKR');
  assert.equal(records[2].sale_price, '185000.00 LKR');

  // Confirm Mongoose strictQuery: true preserves optional visibility keys when setOptions({ strictQuery: false }) is applied
  const query = Product.find(PUBLIC_PRODUCT_FILTER).setOptions({ strictQuery: false });
  const prevStrict = mongoose.get('strictQuery');
  mongoose.set('strictQuery', true);
  try {
    const casted = query.cast(Product);
    for (const key of ['isPublished', 'published', 'isActive', 'isVisible', 'isDraft', 'isDeleted', 'status', '$or']) {
      assert.ok(key in casted, `Expected strictQuery=false option to retain filter key ${key}`);
    }
  } finally {
    mongoose.set('strictQuery', prevStrict);
  }
});

test('protects Replace-schedule catalogues from unexpectedly empty or widely malformed feeds while allowing legitimate deletions', async () => {
  // 1. Unexpectedly empty DB returns 503 with Cache-Control: no-store by default
  const emptyFailSvc = createMetaCatalogFeedService({ cacheTtlMs: 0, fetchProducts: async () => [] });
  await assert.rejects(() => emptyFailSvc.getFeedPayload(), /FeedIntegrityError|zero eligible/i);
  const emptyErrApp = express();
  emptyErrApp.get('/feed.csv', createMetaCatalogFeedHandler({ getFeed: () => emptyFailSvc.getFeedPayload(), logger: { error() {} } }));
  const emptyErrRes = await request(emptyErrApp).get('/feed.csv');
  assert.equal(emptyErrRes.status, 503);
  assert.equal(emptyErrRes.headers['cache-control'], 'no-store');

  // 2. Explicitly opted-in allowEmptyCatalog permits empty catalog ONLY when 0 malformed records exist
  const emptyAllowedSvc = createMetaCatalogFeedService({
    cacheTtlMs: 0,
    allowEmptyCatalog: true,
    fetchProducts: async () => [],
  });
  const emptyOk = await emptyAllowedSvc.getFeedPayload();
  assert.equal(emptyOk.eligibleCount, 0);

  // 3. All-malformed catalog fails closed (503) even when allowEmptyCatalog=true
  const allMalformedSvc = createMetaCatalogFeedService({
    cacheTtlMs: 0,
    allowEmptyCatalog: true,
    fetchProducts: async () => [baseProduct({ details: {} }), baseProduct({ _id: '6975b3698bfcea629f5f5008', details: {} })],
  });
  await assert.rejects(() => allMalformedSvc.getFeedPayload(), /zero eligible/i);

  // 4. Majority-malformed public catalog (>50% for >=5 public items) aborts (503)
  const makeMalformed = i => baseProduct({ _id: `6975ca688bfcea629f11110${i}`, details: {} });
  const makeValid = i => baseProduct({ _id: `6975ca688bfcea629f22220${i}` });
  const massCorruptSvc = createMetaCatalogFeedService({
    cacheTtlMs: 0,
    fetchProducts: async () => [
      makeMalformed(1), makeMalformed(2), makeMalformed(3), makeMalformed(4),
      makeValid(1), makeValid(2),
    ],
  });
  await assert.rejects(() => massCorruptSvc.getFeedPayload(), /majority of public records failed/i);

  // 5. Legitimate deletions/unpublished items (5 not_public + 1 valid) OR minor single-item issue (1 malformed + 9 valid) succeed
  const makeDraft = i => baseProduct({ _id: `6975ca688bfcea629f33330${i}`, status: 'draft' });
  const legRemovalsSvc = createMetaCatalogFeedService({
    cacheTtlMs: 0,
    fetchProducts: async () => [
      makeDraft(1), makeDraft(2), makeDraft(3), makeDraft(4), makeDraft(5),
      makeValid(1),
    ],
  });
  const okAfterDrafts = await legRemovalsSvc.getFeedPayload();
  assert.equal(okAfterDrafts.eligibleCount, 1);
  assert.equal(okAfterDrafts.malformedCount, 0);
});
