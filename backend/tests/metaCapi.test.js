import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import MetaCapiEvent from '../models/MetaCapiEvent.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import Product from '../models/Product.js';
import User from '../models/userModel.js';
import { createOrder } from '../controllers/orderController.js';
import { getMe, updateMarketingPreference } from '../controllers/userController.js';
import {
  SUPPORTED_API_VERSIONS,
  buildPurchaseEvent,
  createMetaCapiService,
  defaultIsOrderEligible,
  getCapiConfig,
  isAllowedTestOrder,
  normalizeEmail,
  normalizePhone,
  sha256Hex,
  validateMarketingPreference,
} from '../services/metaCapi.js';
import { createMetaPixel } from '../../client/src/analytics/metaPixel.mjs';

const MOCK_TOKEN = 'mock-meta-capi-token-for-unit-tests-only-1234567890';
const ORDER_ID = '6975ca688bfcea629f5f52f5';
const USER_ID = '6975ca688bfcea629f5f52f1';
const PROD_ID = '6975ca688bfcea629f5f52f4';

const baseEnv = (overrides = {}) => ({
  META_CAPI_ENABLED: 'true',
  META_PIXEL_ID: '2708545502919190',
  META_CAPI_ACCESS_TOKEN: MOCK_TOKEN,
  META_CAPI_API_VERSION: 'v26.0',
  SITE_URL: 'https://www.evolexx.lk',
  ...overrides,
});

const baseOrder = (overrides = {}) => ({
  _id: ORDER_ID,
  user: USER_ID,
  orderNumber: 'OID-TEST-01',
  paymentMethod: 'cod',
  paymentStatus: 'pending',
  status: 'pending',
  totalPrice: 3000,
  createdAt: new Date('2026-12-15T00:00:00.000Z'),
  orderItems: [
    {
      product: { _id: PROD_ID, name: 'Test Phone', category: 'Electronics', details: { brand: 'Apple' }, price: 1500 },
      quantity: 2,
      price: 1500,
    },
  ],
  shippingAddress: {
    fullName: 'Sensitive Buyer Name',
    email: '  Buyer.Name@Example.COM ',
    phone: '077-123 4567',
    address: '99 Secret Street',
    city: 'Colombo',
    postalCode: '00100',
  },
  ...overrides,
});

const grantedPref = (overrides = {}) => ({
  version: 1,
  mode: 'opt-in',
  status: 'granted',
  updatedAt: Date.now() - 1000,
  ...overrides,
});

function createMemoryStore() {
  const records = new Map();
  return {
    records,
    async ensureUniqueIndex() {
      return true;
    },
    async claim({ eventId, orderId }) {
      if (records.has(eventId)) return { claimed: false, duplicate: true };
      records.set(eventId, { eventId, orderId, status: 'pending', attempts: 0 });
      return { claimed: true, duplicate: false };
    },
    async markAttempt({ eventId, attempts }) {
      const r = records.get(eventId);
      if (r) r.attempts = attempts;
    },
    async markSent({ eventId, attempts }) {
      const r = records.get(eventId);
      if (r) {
        r.status = 'sent';
        r.attempts = attempts;
        delete r.lastErrorCode;
      }
    },
    async markFailed({ eventId, attempts, errorCode }) {
      const r = records.get(eventId);
      if (r) {
        r.status = 'failed';
        r.attempts = attempts;
        r.lastErrorCode = errorCode;
      }
    },
  };
}

function createMemoryLogger() {
  const entries = [];
  const push = level => line => entries.push({ level, line });
  return { entries, info: push('info'), warn: push('warn'), error: push('error') };
}

test('disabled feature flag and invalid configuration produce zero outbound CAPI requests and zero leaked tokens', async () => {
  let fetchCalls = 0;
  const store = createMemoryStore();
  const logger = createMemoryLogger();

  for (const env of [
    baseEnv({ META_CAPI_ENABLED: 'false' }),
    baseEnv({ META_CAPI_ENABLED: undefined }),
    baseEnv({ META_PIXEL_ID: '' }),
    baseEnv({ META_CAPI_ACCESS_TOKEN: 'short' }),
    baseEnv({ META_CAPI_API_VERSION: 'v20.0' }),
  ]) {
    const svc = createMetaCapiService({
      env,
      store,
      logger,
      fetchImpl: async () => { fetchCalls += 1; return { ok: true, status: 200, json: async () => ({ events_received: 1 }) }; },
      sleep: async () => {},
      isOrderEligible: async () => true,
      getUserMarketingConsent: async () => null,
    });
    const res = await svc.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
    assert.equal(res.sent, false);
    assert.ok(['disabled', 'misconfigured'].includes(res.status));
  }
  assert.equal(fetchCalls, 0);
  assert.equal(store.records.size, 0);
  assert.ok(!JSON.stringify(logger.entries).includes(MOCK_TOKEN));
  assert.equal(getCapiConfig({ META_CAPI_ACCESS_TOKEN: 'x'.repeat(25), META_PIXEL_ID: '2708545502919190' }).apiVersion, 'v26.0');
});

test('eligible COD and bank transfer orders dispatch sanitized CAPI Purchase events without exposing sensitive data', async () => {
  for (const paymentMethod of ['cod', 'bank_transfer']) {
    const requests = [];
    const store = createMemoryStore();
    const logger = createMemoryLogger();
    const svc = createMetaCapiService({
      env: baseEnv(),
      store,
      logger,
      fetchImpl: async (url, init) => {
        requests.push({ url, method: init.method, body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
      },
      sleep: async () => {},
      isOrderEligible: async () => true,
      getUserMarketingConsent: async () => null,
    });

    const req = {
      verifiedClientIp: '203.0.113.10',
      headers: {
        'x-forwarded-for': '198.51.100.77',
        'user-agent': 'Mozilla/5.0 UnitTestAgent',
      },
      cookies: {
        _fbp: 'fb.1.1700000000000.1234567890',
        _fbc: 'fb.1.1700000000000.IwAR1234567890abcd',
      },
    };
    const order = baseOrder({
      paymentMethod,
      ...(paymentMethod === 'bank_transfer' ? { bankTransferProof: '6975ca688bfcea629f5f52f9' } : {}),
    });

    const res = await svc.sendPurchase({ order, req, marketingPreference: grantedPref() });
    assert.equal(res.sent, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://graph.facebook.com/v26.0/2708545502919190/events');
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].body.access_token, MOCK_TOKEN);

    const ev = requests[0].body.data[0];
    assert.equal(ev.event_name, 'Purchase');
    assert.equal(ev.event_id, `purchase_${ORDER_ID}`);
    assert.equal(ev.action_source, 'website');
    assert.equal(ev.event_source_url, 'https://www.evolexx.lk/checkout');
    assert.equal(ev.event_time, Math.floor(new Date('2026-12-15T00:00:00.000Z').getTime() / 1000));
    assert.deepEqual(ev.custom_data, {
      currency: 'LKR',
      value: 3000,
      content_ids: [PROD_ID],
      contents: [{ id: PROD_ID, quantity: 2, item_price: 1500 }],
      content_type: 'product',
      num_items: 2,
      order_stage: 'placed',
      payment_method: paymentMethod,
      payment_status: 'pending',
    });

    assert.deepEqual(ev.user_data.em, [sha256Hex('buyer.name@example.com')]);
    assert.equal(ev.user_data.ph, undefined);
    assert.deepEqual(ev.user_data.external_id, [sha256Hex(USER_ID)]);
    assert.equal(ev.user_data.country, undefined);
    assert.equal(ev.user_data.fbp, 'fb.1.1700000000000.1234567890');
    assert.equal(ev.user_data.fbc, 'fb.1.1700000000000.IwAR1234567890abcd');
    assert.equal(ev.user_data.client_ip_address, '203.0.113.10');
    assert.equal(ev.user_data.client_user_agent, 'Mozilla/5.0 UnitTestAgent');

    const serializedEvent = JSON.stringify(ev);
    const serializedLogs = JSON.stringify(logger.entries);
    for (const forbidden of [
      'Sensitive Buyer Name',
      'buyer.name@example.com',
      '077-123 4567',
      '94771234567',
      '99 Secret Street',
      '00100',
      '198.51.100.77',
      '6975ca688bfcea629f5f52f9',
      `/order/${ORDER_ID}`,
      MOCK_TOKEN,
    ]) {
      assert.ok(!serializedEvent.includes(forbidden), `Payload leaked forbidden string: ${forbidden}`);
      assert.ok(!serializedLogs.includes(forbidden), `Logs leaked forbidden string: ${forbidden}`);
    }
    assert.ok(!serializedLogs.includes('203.0.113.10'));
  }
});

test('failed or invalid orders and disallowed marketing preferences never emit CAPI events', async () => {
  let fetchCalls = 0;
  const svc = createMetaCapiService({
    env: baseEnv({ META_CAPI_ALLOW_OPT_OUT_DEFAULT: 'true' }),
    store: createMemoryStore(),
    logger: createMemoryLogger(),
    fetchImpl: async () => { fetchCalls += 1; return { ok: true, status: 200, json: async () => ({ events_received: 1 }) }; },
    sleep: async () => {},
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });

  for (const invalidOrder of [
    baseOrder({ status: 'declined' }),
    baseOrder({ status: 'denied' }),
    baseOrder({ paymentMethod: 'card' }),
    baseOrder({ totalPrice: -5 }),
    baseOrder({ orderItems: [] }),
    baseOrder({ _id: 'not-an-object-id' }),
  ]) {
    const res = await svc.sendPurchase({ order: invalidOrder, marketingPreference: grantedPref() });
    assert.equal(res.sent, false);
  }

  for (const badPref of [
    undefined,
    null,
    'granted',
    { version: 2, mode: 'opt-in', status: 'granted', updatedAt: Date.now() },
    { version: 1, mode: 'opt-in', status: 'denied', updatedAt: Date.now() },
    // Prior marketing decline must NEVER be overridden even when META_CAPI_ALLOW_OPT_OUT_DEFAULT=true.
    { version: 1, mode: 'opt-out', status: 'denied', updatedAt: Date.now() },
    { version: 1, mode: 'opt-in', status: 'unset', updatedAt: null },
    { version: 1, mode: 'opt-in', status: 'granted', updatedAt: Date.now() - 181 * 86400000 },
    { version: 1, mode: 'opt-in', status: 'granted', updatedAt: Date.now() + 120_000 },
  ]) {
    const res = await svc.sendPurchase({ order: baseOrder(), marketingPreference: badPref });
    assert.equal(res.sent, false);
  }

  // Unset opt-out mode stays blocked unless META_CAPI_ALLOW_OPT_OUT_DEFAULT=true is explicitly approved.
  assert.equal(
    validateMarketingPreference({ version: 1, mode: 'opt-out', status: 'unset', updatedAt: null }, { allowOptOutDefault: false }).allowed,
    false,
  );
  assert.equal(
    validateMarketingPreference({ version: 1, mode: 'opt-out', status: 'unset', updatedAt: null }, { allowOptOutDefault: true }).allowed,
    true,
  );
  assert.equal(fetchCalls, 0);
});

test('browser Meta Pixel and server CAPI Purchase events share exact event_name, event_id, LKR total, and items', () => {
  const store = new Map();
  const dispatched = [];
  const win = {
    location: { hostname: 'www.evolexx.lk', protocol: 'https:', pathname: '/checkout', search: '', hash: '', href: 'https://www.evolexx.lk/checkout', origin: 'https://www.evolexx.lk', reload: () => {} },
    navigator: { webdriver: false },
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v) },
    document: {
      cookie: '', referrer: '', querySelector: () => null,
      getElementById: () => null,
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild: (s) => { win.fbq.callMethod = (...a) => dispatched.push(Array.from(a)); s.onload?.(); } },
    },
  };
  const pixel = createMetaPixel({ win, pixelId: '2708545502919190', production: true, deployment: 'production', enabled: true });
  pixel.consent('granted');
  const order = baseOrder();
  assert.equal(pixel.purchase(order, 201), true);

  const browserPurchase = dispatched.find(c => c[0] === 'track' && c[1] === 'Purchase');
  const serverPurchase = buildPurchaseEvent({ order });
  assert.ok(browserPurchase);
  assert.ok(serverPurchase);
  assert.equal(browserPurchase[1], serverPurchase.event_name);
  assert.equal(browserPurchase[3].eventID, serverPurchase.event_id);
  assert.equal(serverPurchase.event_id, `purchase_${ORDER_ID}`);
  assert.equal(browserPurchase[2].currency, serverPurchase.custom_data.currency);
  assert.equal(browserPurchase[2].value, serverPurchase.custom_data.value);
  assert.equal(browserPurchase[2].num_items, serverPurchase.custom_data.num_items);
  assert.deepEqual(browserPurchase[2].content_ids, serverPurchase.custom_data.content_ids);
});

test('duplicate events are dropped and bounded retries handle transient errors, permanent errors, timeouts, and retry cancellation', async () => {
  // Duplicate prevention + transient recovery (503 -> 429 -> 200)
  let attempts = 0;
  const store1 = createMemoryStore();
  const svc1 = createMetaCapiService({
    env: baseEnv(),
    store: store1,
    logger: createMemoryLogger(),
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) return { ok: false, status: 503 };
      if (attempts === 2) return { ok: false, status: 429 };
      return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
    },
    sleep: async () => {},
    retryDelaysMs: [1, 1],
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });

  const first = await svc1.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
  assert.equal(first.sent, true);
  assert.equal(first.attempts, 3);
  assert.equal(store1.records.get(`purchase_${ORDER_ID}`).status, 'sent');

  const second = await svc1.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
  assert.equal(second.status, 'duplicate');
  assert.equal(attempts, 3);

  // Permanent 400 stops after 1 attempt without retrying.
  let permCalls = 0;
  const svc2 = createMetaCapiService({
    env: baseEnv(),
    store: createMemoryStore(),
    logger: createMemoryLogger(),
    fetchImpl: async () => { permCalls += 1; return { ok: false, status: 400 }; },
    sleep: async () => {},
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });
  const permRes = await svc2.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
  assert.equal(permRes.status, 'failed');
  assert.equal(permRes.errorCode, 'http_400');
  assert.equal(permCalls, 1);

  // Timeouts cap at maxAttempts and never throw.
  let timeoutCalls = 0;
  const svc3 = createMetaCapiService({
    env: baseEnv(),
    store: createMemoryStore(),
    logger: createMemoryLogger(),
    fetchImpl: async () => {
      timeoutCalls += 1;
      const err = new Error('Timed out');
      err.name = 'TimeoutError';
      throw err;
    },
    sleep: async () => {},
    retryDelaysMs: [1, 1],
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });
  const timeoutRes = await svc3.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
  assert.equal(timeoutRes.status, 'failed');
  assert.equal(timeoutRes.errorCode, 'timeout');
  assert.equal(timeoutCalls, 3);

  // Withdrawal or declined order before retry cancels safely before attempt 2.
  let cancelCalls = 0;
  const dynamicPref = grantedPref();
  const svc4 = createMetaCapiService({
    env: baseEnv(),
    store: createMemoryStore(),
    logger: createMemoryLogger(),
    fetchImpl: async () => {
      cancelCalls += 1;
      dynamicPref.status = 'denied';
      return { ok: false, status: 503 };
    },
    sleep: async () => {},
    retryDelaysMs: [1, 1],
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });
  const cancelRes = await svc4.sendPurchase({ order: baseOrder(), marketingPreference: dynamicPref });
  assert.equal(cancelRes.status, 'cancelled');
  assert.equal(cancelCalls, 1);
});

test('createOrder sends server-verified totals to CAPI and remains HTTP 201 even when Meta times out', async (t) => {
  const prevEnv = {
    DISABLE_EMAIL: process.env.DISABLE_EMAIL,
    META_CAPI_ENABLED: process.env.META_CAPI_ENABLED,
    META_PIXEL_ID: process.env.META_PIXEL_ID,
    META_CAPI_ACCESS_TOKEN: process.env.META_CAPI_ACCESS_TOKEN,
    META_CAPI_TIMEOUT_MS: process.env.META_CAPI_TIMEOUT_MS,
    META_CAPI_MAX_ATTEMPTS: process.env.META_CAPI_MAX_ATTEMPTS,
  };
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    globalThis.fetch = originalFetch;
  });

  process.env.DISABLE_EMAIL = 'true';
  process.env.META_CAPI_ENABLED = 'true';
  process.env.META_PIXEL_ID = '2708545502919190';
  process.env.META_CAPI_ACCESS_TOKEN = MOCK_TOKEN;
  process.env.META_CAPI_TIMEOUT_MS = '1000';
  process.env.META_CAPI_MAX_ATTEMPTS = '1';

  const session = { withTransaction: async work => work(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  const product = { _id: PROD_ID, name: 'Phone', price: 150, stock: 5, variations: [], save: async () => {} };
  t.mock.method(User, 'findById', () => ({
    session: async () => ({ _id: USER_ID, cart: [], save: async () => {} }),
    select: () => ({ lean: async () => ({ marketingConsent: null }) }),
  }));
  t.mock.method(Product, 'findById', () => ({ session: async () => product }));
  t.mock.method(Order, 'countDocuments', () => ({ session: async () => 0 }));
  t.mock.method(Order, 'generateOrderNumber', async () => 'OID-CAPI-1');
  t.mock.method(Order, 'exists', async () => ({ _id: ORDER_ID }));

  let created;
  t.mock.method(Order, 'create', async ([data]) => {
    created = { ...data, _id: ORDER_ID, createdAt: new Date() };
    return [created];
  });
  t.mock.method(Order, 'findById', () => ({ populate() { return this; }, lean: async () => created }));
  let capiSettled;
  const waitCapi = new Promise(resolve => { capiSettled = resolve; });
  t.mock.method(MetaCapiEvent.collection, 'indexes', async () => [{ key: { eventId: 1 }, unique: true }]);
  t.mock.method(MetaCapiEvent, 'create', async () => ({ eventId: `purchase_${ORDER_ID}` }));
  t.mock.method(MetaCapiEvent, 'updateOne', async (_filter, update) => {
    if (update?.$set?.status === 'failed' || update?.$set?.status === 'sent') capiSettled();
    return { acknowledged: true };
  });

  const capturedBodies = [];
  globalThis.fetch = async (url, init) => {
    capturedBodies.push({ url, body: JSON.parse(init.body) });
    const err = new Error('Simulated timeout');
    err.name = 'TimeoutError';
    throw err;
  };

  const req = {
    user: { _id: USER_ID },
    verifiedClientIp: '203.0.113.55',
    headers: { 'user-agent': 'UnitTestCheckout' },
    cookies: { _fbp: 'fb.1.1700000000000.987654321' },
    body: {
      shippingAddress: { fullName: 'Test Buyer', email: 'buyer@example.com', phone: '0771234567', address: '123 Road', city: 'Colombo', postalCode: '00100' },
      paymentMethod: 'cod',
      totalPrice: 1, // Untrusted tampered frontend total must be ignored.
      orderItems: [{ product: PROD_ID, quantity: 2, price: 1 }],
      marketingPreference: grantedPref(),
    },
  };
  let err;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; } };
  await createOrder(req, res, e => { err = e; });
  assert.ifError(err);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.totalPrice, 300);

  await waitCapi;
  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].body.data[0].custom_data.value, 300);
  assert.equal(capturedBodies[0].body.data[0].custom_data.contents[0].item_price, 150);
  assert.equal(capturedBodies[0].body.data[0].event_id, `purchase_${ORDER_ID}`);
});

test('normalization handles email casing and Sri Lanka phone numbers accurately', () => {
  assert.equal(normalizeEmail('  ADMIN@Evolexx.LK '), 'admin@evolexx.lk');
  assert.equal(normalizeEmail('invalid-email'), undefined);
  assert.equal(normalizePhone('+94 77 123 4567'), '94771234567');
  assert.equal(normalizePhone('0771234567'), '94771234567');
  assert.equal(normalizePhone('0094771234567'), '94771234567');
  assert.equal(normalizePhone('123'), undefined);
});

test('Graph API version validation accepts explicitly supported versions and rejects unsupported versions', () => {
  assert.deepEqual(SUPPORTED_API_VERSIONS, ['v24.0', 'v25.0', 'v26.0', 'v27.0']);
  for (const version of SUPPORTED_API_VERSIONS) {
    assert.equal(getCapiConfig(baseEnv({ META_CAPI_API_VERSION: version })).valid, true);
  }
  for (const unsupported of ['v23.0', 'v28.0', 'v99.0', 'latest', '26.0']) {
    const cfg = getCapiConfig(baseEnv({ META_CAPI_API_VERSION: unsupported }));
    assert.equal(cfg.apiVersion, '');
    assert.equal(cfg.valid, false);
  }
});

test('backend marketing policy enforces opt-out rules independently and honors live server withdrawal during retries', async () => {
  assert.equal(
    validateMarketingPreference({ version: 1, mode: 'opt-out', status: 'unset', updatedAt: null }, { allowOptOutDefault: false }).reason,
    'opt_out_default_not_enabled',
  );
  assert.equal(
    validateMarketingPreference({ version: 1, mode: 'opt-in', status: 'unset', updatedAt: null }, { allowOptOutDefault: true }).reason,
    'no_explicit_consent',
  );
  assert.equal(
    validateMarketingPreference(
      { version: 1, mode: 'opt-out', status: 'unset', updatedAt: null },
      { allowOptOutDefault: true, serverConsent: { status: 'denied', updatedAt: new Date(Date.now() - 1000) } },
    ).reason,
    'marketing_withdrawn_on_account',
  );

  let accountFetchCalls = 0;
  const snapTime = Date.now() - 5000;
  const blockedSvc = createMetaCapiService({
    env: baseEnv(),
    store: createMemoryStore(),
    logger: createMemoryLogger(),
    fetchImpl: async () => { accountFetchCalls += 1; return { ok: true, status: 200, json: async () => ({ events_received: 1 }) }; },
    sleep: async () => {},
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => ({ status: 'denied', updatedAt: new Date(snapTime + 1000) }),
  });
  const blockedRes = await blockedSvc.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref({ updatedAt: snapTime }) });
  assert.equal(blockedRes.sent, false);
  assert.equal(blockedRes.reason, 'marketing_withdrawn_on_account');
  assert.equal(accountFetchCalls, 0);

  let retryCalls = 0;
  let serverConsent = { status: 'granted', updatedAt: new Date(snapTime) };
  const store = createMemoryStore();
  const retrySvc = createMetaCapiService({
    env: baseEnv(),
    store,
    logger: createMemoryLogger(),
    fetchImpl: async () => {
      retryCalls += 1;
      serverConsent = { status: 'denied', updatedAt: new Date(Date.now()) };
      return { ok: false, status: 503 };
    },
    sleep: async () => {},
    retryDelaysMs: [1, 1],
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => serverConsent,
  });
  const retryRes = await retrySvc.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref({ updatedAt: snapTime }) });
  assert.equal(retryRes.status, 'cancelled');
  assert.equal(retryRes.errorCode, 'marketing_withdrawn');
  assert.equal(retryCalls, 1);
  assert.equal(store.records.get(`purchase_${ORDER_ID}`).lastErrorCode, 'marketing_withdrawn');
});

test('updateMarketingPreference persists User withdrawal and cancels pending MetaCapiEvent records', async (t) => {
  const invalidReq = { user: { _id: USER_ID }, body: { status: 'unset' } };
  const invalidRes = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; } };
  let validationErr;
  await updateMarketingPreference(invalidReq, invalidRes, e => { validationErr = e; });
  assert.equal(validationErr?.statusCode, 400);

  let updatedConsent;
  let cancelledFilter;
  let cancelledUpdate;
  t.mock.method(User, 'findByIdAndUpdate', async (_id, update) => {
    updatedConsent = update.$set.marketingConsent;
    return { _id: USER_ID, marketingConsent: updatedConsent };
  });
  t.mock.method(Order, 'find', () => ({ select: () => ({ lean: async () => [{ _id: ORDER_ID }] }) }));
  t.mock.method(ToBeShipped, 'find', () => ({ select: () => ({ lean: async () => [{ orderId: '6975ca688bfcea629f5f52f9' }] }) }));
  t.mock.method(MetaCapiEvent, 'updateMany', async (filter, update) => {
    cancelledFilter = filter;
    cancelledUpdate = update;
    return { modifiedCount: 2 };
  });

  const req = { user: { _id: USER_ID }, body: { status: 'denied' } };
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; } };
  let err;
  await updateMarketingPreference(req, res, e => { err = e; });
  assert.ifError(err);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'denied');
  assert.equal(updatedConsent.status, 'denied');
  assert.equal(cancelledFilter.status, 'pending');
  assert.deepEqual(cancelledFilter.orderId.$in, [ORDER_ID, '6975ca688bfcea629f5f52f9']);
  assert.equal(cancelledUpdate.$set.lastErrorCode, 'marketing_withdrawn');
});

test('missing dedup unique index fails closed and HTTP 200 without events_received >= 1 is marked failed', async () => {
  let noIndexFetch = 0;
  const noIndexStore = {
    ...createMemoryStore(),
    async ensureUniqueIndex() { return false; },
  };
  const noIndexSvc = createMetaCapiService({
    env: baseEnv(),
    store: noIndexStore,
    logger: createMemoryLogger(),
    fetchImpl: async () => { noIndexFetch += 1; return { ok: true, status: 200, json: async () => ({ events_received: 1 }) }; },
    sleep: async () => {},
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });
  const noIndexRes = await noIndexSvc.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
  assert.equal(noIndexRes.sent, false);
  assert.equal(noIndexRes.status, 'misconfigured');
  assert.equal(noIndexRes.reason, 'dedup_index_missing');
  assert.equal(noIndexFetch, 0);

  for (const responseFactory of [
    () => ({ ok: true, status: 200, json: async () => ({ events_received: 0 }) }),
    () => ({ ok: true, status: 200, json: async () => { throw new Error('invalid json'); } }),
  ]) {
    const store = createMemoryStore();
    const svc = createMetaCapiService({
      env: baseEnv(),
      store,
      logger: createMemoryLogger(),
      fetchImpl: async () => responseFactory(),
      sleep: async () => {},
      isOrderEligible: async () => true,
      getUserMarketingConsent: async () => null,
    });
    const res = await svc.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
    assert.equal(res.sent, false);
    assert.equal(res.status, 'failed');
    assert.equal(res.errorCode, 'unexpected_meta_response');
    assert.equal(store.records.get(`purchase_${ORDER_ID}`).status, 'failed');
  }
});

test('META_CAPI_TEST_EVENT_CODE never transmits ordinary customer orders and restricts delivery to allowlisted test accounts', async () => {
  const sentPayloads = [];
  const store = createMemoryStore();
  const svcNoAllowlist = createMetaCapiService({
    env: baseEnv({ META_CAPI_TEST_EVENT_CODE: 'TEST12345' }),
    store,
    logger: createMemoryLogger(),
    fetchImpl: async (_url, init) => {
      sentPayloads.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
    },
    sleep: async () => {},
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });
  const blockedNoAllowlist = await svcNoAllowlist.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
  assert.equal(blockedNoAllowlist.sent, false);
  assert.equal(blockedNoAllowlist.reason, 'test_mode_non_test_user');
  assert.equal(sentPayloads.length, 0);

  const testEnv = baseEnv({
    META_CAPI_TEST_EVENT_CODE: 'TEST12345',
    META_CAPI_TEST_ALLOWED_EMAILS: 'qa-test@evolexx.lk',
  });
  const svcAllowlist = createMetaCapiService({
    env: testEnv,
    store: createMemoryStore(),
    logger: createMemoryLogger(),
    fetchImpl: async (_url, init) => {
      sentPayloads.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
    },
    sleep: async () => {},
    isOrderEligible: async () => true,
    getUserMarketingConsent: async () => null,
  });
  const ordinaryCustomerRes = await svcAllowlist.sendPurchase({ order: baseOrder(), marketingPreference: grantedPref() });
  assert.equal(ordinaryCustomerRes.sent, false);
  assert.equal(ordinaryCustomerRes.reason, 'test_mode_non_test_user');
  assert.equal(sentPayloads.length, 0);

  const testOrder = baseOrder({
    shippingAddress: { ...baseOrder().shippingAddress, email: 'qa-test@evolexx.lk' },
  });
  assert.equal(isAllowedTestOrder(testOrder, getCapiConfig(testEnv)), true);
  const testCustomerRes = await svcAllowlist.sendPurchase({ order: testOrder, marketingPreference: grantedPref() });
  assert.equal(testCustomerRes.sent, true);
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].test_event_code, 'TEST12345');
});

test('getMe exposes persisted marketingConsent and updateMarketingPreference scopes strictly to req.user._id', async (t) => {
  const deniedAt = new Date('2026-12-15T00:00:00.000Z');
  const meWithConsent = { statusCode: 200, json(b) { this.body = b; } };
  getMe({ user: { _id: USER_ID, name: 'Buyer', email: 'buyer@example.com', marketingConsent: { status: 'denied', updatedAt: deniedAt } } }, meWithConsent);
  assert.deepEqual(meWithConsent.body.marketingConsent, { status: 'denied', updatedAt: deniedAt });

  const meWithoutConsent = { statusCode: 200, json(b) { this.body = b; } };
  getMe({ user: { _id: USER_ID, name: 'Buyer', email: 'buyer@example.com' } }, meWithoutConsent);
  assert.equal('marketingConsent' in meWithoutConsent.body, false);

  let queriedUserId;
  let orderQueryUserId;
  t.mock.method(User, 'findByIdAndUpdate', async (id, update) => {
    queriedUserId = id;
    return { _id: id, marketingConsent: update.$set.marketingConsent };
  });
  t.mock.method(Order, 'find', (filter) => {
    orderQueryUserId = filter.user;
    return { select: () => ({ lean: async () => [] }) };
  });
  let shipmentQueryUserId;
  t.mock.method(ToBeShipped, 'find', (filter) => {
    shipmentQueryUserId = filter.user;
    return { select: () => ({ lean: async () => [] }) };
  });

  const OTHER_USER_ID = '6975ca688bfcea629f5f52ff';
  const req = { user: { _id: USER_ID }, body: { status: 'denied', userId: OTHER_USER_ID } };
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; } };
  let err;
  await updateMarketingPreference(req, res, e => { err = e; });
  assert.ifError(err);
  assert.equal(queriedUserId, USER_ID);
  assert.equal(orderQueryUserId, USER_ID);
  assert.equal(shipmentQueryUserId, USER_ID);
});

test('defaultIsOrderEligible checks both Order and ToBeShipped collections', async (t) => {
  t.mock.method(Order, 'exists', async (q) => (q._id === ORDER_ID ? null : { _id: q._id }));
  t.mock.method(ToBeShipped, 'exists', async (q) => (q.status?.$nin?.includes('cancelled') ? { _id: 'tbs-1' } : null));
  assert.equal(await defaultIsOrderEligible(ORDER_ID), true);

  t.mock.method(Order, 'exists', async () => null);
  t.mock.method(ToBeShipped, 'exists', async () => null);
  assert.equal(await defaultIsOrderEligible(ORDER_ID), false);
});
