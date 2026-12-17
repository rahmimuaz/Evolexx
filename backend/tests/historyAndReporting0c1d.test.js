import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.DISABLE_EMAIL = 'true';
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:3001';
process.env.FULFILLMENT_EXTENDED_ACTIONS_ENABLED = 'true';
process.env.REQUIRE_VERIFIED_BANK_TRANSFER_PAYMENT = 'true';

const { default: app } = await import('../app.js');
const { default: User } = await import('../models/userModel.js');
const { default: Admin } = await import('../models/Admin.js');
const { default: Product } = await import('../models/Product.js');
const { default: Order } = await import('../models/Order.js');
const { default: ToBeShipped } = await import('../models/ToBeShipped.js');
const { default: LocalSale } = await import('../models/LocalSale.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: InventoryMovement } = await import('../models/InventoryMovement.js');
const { default: PriceHistory } = await import('../models/PriceHistory.js');
const { default: MetaCapiEvent } = await import('../models/MetaCapiEvent.js');
const { issueSession } = await import('../services/sessions.js');
const { expireOrders } = await import('../services/expireOrders.js');
const { recordInventoryMovement } = await import('../services/inventoryMovements.js');
const { getStoreAnalytics, getInventoryDashboardCounts } = await import('../services/adminAnalytics.js');

let repl;
let customer;
let admin1;
let customerCookie;
let adminCookie;
let counter = 1;

const address = {
  fullName: 'Audit Tester',
  email: 'audit0c1d@example.com',
  address: '100 Galle Road',
  city: 'Colombo',
  postalCode: '00300',
  phone: '0779876543',
};

const makeCookie = async (actor, kind) => {
  let raw = '';
  await issueSession({ cookie(name, token) { raw = `${name}=${token}`; } }, actor, kind);
  return raw;
};

const userPost = (path, body) =>
  request(app).post(path).set('Origin', 'http://localhost:3000').set('Cookie', customerCookie).send(body);

const adminPost = (path, body) =>
  request(app)
    .post(path)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session')
    .send(body);

const adminPut = (path, body) =>
  request(app)
    .put(path)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session')
    .send(body);

const adminPatch = (path, body) =>
  request(app)
    .patch(path)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session')
    .send(body);

const adminGet = (path) =>
  request(app)
    .get(path)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session');

before(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '8.0.17' } });
  await mongoose.connect(repl.getUri());
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await InventoryMovement.createIndexes();
  await PriceHistory.createIndexes();

  customer = await User.create({
    name: 'Audit Shopper',
    email: 'audit0c1d@example.com',
    password: 'very-long-password-0c1d',
    emailVerified: true,
  });
  admin1 = await Admin.create({
    username: 'auditadmin',
    email: 'auditadmin@example.com',
    password: 'very-long-admin-password',
    role: 'super_admin',
    isActive: true,
  });
  customerCookie = await makeCookie(customer, 'user');
  adminCookie = await makeCookie(admin1, 'admin');
}, { timeout: 600000 });

after(async () => {
  await mongoose.disconnect();
  if (repl) await repl.stop();
});

test('Phase 0C-1C targeted verification: lost-item authorization, zero collected funds guard, and legacy dual Order/ToBeShipped refund cap', async () => {
  const prod = await Product.create({
    name: `Lost Auth Item ${counter++}`,
    productCode: `EVX-LOS-${String(counter).padStart(4, '0')}`,
    category: 'Electronics',
    price: 10000,
    stock: 10,
    description: 'Product for lost-item refund authorization check.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/lost.jpg'],
    details: { brand: 'Anker' },
  });

  // 1. Paid delivered shipment: 1 lost + 1 not_returned WITHOUT authorizeLostItemRefund -> eligibleRefundAmount = 0
  const ship1 = await ToBeShipped.create({
    orderId: new mongoose.Types.ObjectId(),
    orderNumber: `ORD-LOST-${counter++}`,
    user: customer._id,
    orderItems: [{ product: prod._id, name: prod.name, quantity: 2, price: 10000 }],
    customerName: address.fullName,
    email: address.email,
    mobileNumber: address.phone,
    address: address.address,
    city: address.city,
    postalCode: address.postalCode,
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    paidAt: new Date(),
    totalPrice: 20000,
    status: 'delivered',
    placedAt: new Date(),
    deliveredAt: new Date(),
  });
  const ret1 = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: ship1._id,
    items: [{ orderItemIndex: 0, quantity: 2 }],
    reason: 'defective',
  });
  assert.equal(ret1.status, 201);
  await adminPatch(`/api/returns/admin/${ret1.body._id}/status`, { status: 'approved' });
  await adminPatch(`/api/returns/admin/${ret1.body._id}/status`, { status: 'received' });

  const noAuthInspect = await adminPatch(`/api/returns/admin/${ret1.body._id}/inspect`, {
    itemDispositions: [{ itemIndex: 0, sellableQty: 0, damagedQty: 0, lostQty: 1, notReturnedQty: 1 }],
  });
  assert.equal(noAuthInspect.status, 200);
  assert.equal(noAuthInspect.body.eligibleRefundAmount, 0);
  assert.equal(noAuthInspect.body.refundRequired, false);
  assert.equal(noAuthInspect.body.status, 'inspected');
  assert.equal((await adminPatch(`/api/returns/admin/${ret1.body._id}/refund`, { refundReference: 'NO-AUTH' })).status, 400);

  // 2. Payment status 'completed' with collectedAmount: 0 cannot authorize refunds
  const zeroCollectedOrd = await ToBeShipped.create({
    orderId: new mongoose.Types.ObjectId(),
    orderNumber: `ORD-ZERO-COL-${counter++}`,
    user: customer._id,
    orderItems: [{ product: prod._id, name: prod.name, quantity: 1, price: 10000 }],
    customerName: address.fullName,
    email: address.email,
    mobileNumber: address.phone,
    address: address.address,
    city: address.city,
    postalCode: address.postalCode,
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    collectedAmount: 0,
    totalPrice: 10000,
    status: 'cancelled',
    refundRequired: true,
    refundStatus: 'required',
  });
  const zeroColRefund = await adminPatch(`/api/tobeshipped/${zeroCollectedOrd._id}/refund`, {
    refundReference: 'ZERO-COL-ATTEMPT',
  });
  assert.equal(zeroColRefund.status, 400);

  // 3. Legacy dual Order + ToBeShipped sharing the same orderNumber cannot double-refund
  const legacyOrderId = new mongoose.Types.ObjectId();
  const legacyNum = `ORD-DUAL-${counter++}`;
  const legacyOrder = await Order.create({
    _id: legacyOrderId,
    orderNumber: legacyNum,
    user: customer._id,
    orderItems: [{ product: prod._id, name: prod.name, quantity: 1, price: 10000 }],
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    paidAt: new Date(),
    totalPrice: 10000,
    status: 'declined',
    refundRequired: true,
    refundStatus: 'required',
  });
  const legacyShip = await ToBeShipped.create({
    orderId: legacyOrderId,
    orderNumber: legacyNum,
    user: customer._id,
    orderItems: [{ product: prod._id, name: prod.name, quantity: 1, price: 10000 }],
    customerName: address.fullName,
    email: address.email,
    mobileNumber: address.phone,
    address: address.address,
    city: address.city,
    postalCode: address.postalCode,
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    paidAt: new Date(),
    totalPrice: 10000,
    status: 'cancelled',
    refundRequired: true,
    refundStatus: 'required',
  });
  assert.equal((await adminPatch(`/api/orders/${legacyOrder._id}/refund`, { refundReference: 'LEG-1' })).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${legacyShip._id}/refund`, { refundReference: 'LEG-2' })).status, 409);
});

test('inventory movement history covers all stock paths, enforces append-only/idempotency/rollbacks, and records concurrent changes accurately', async () => {
  const n = counter++;
  // Product creation -> initial_stock + product_created price history
  const created = await adminPost('/api/products', {
    name: `Ledger Phone ${n}`,
    category: 'Electronics',
    price: 50000,
    discountPrice: 45000,
    description: 'Product for full inventory movement and price history coverage.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/ledger.jpg'],
    hasVariations: true,
    details: { brand: 'Samsung' },
    variations: [
      { attributes: { color: 'Black' }, stock: 10, price: 50000, discountPrice: 45000, sku: `LED-BLK-${n}` },
      { attributes: { color: 'Blue' }, stock: 4, price: 52000, sku: `LED-BLU-${n}` },
    ],
  });
  assert.equal(created.status, 201);
  const pid = created.body._id;
  const blkVar = created.body.variations[0];
  const bluVar = created.body.variations[1];

  const initMovements = await InventoryMovement.find({ product: pid }).sort({ createdAt: 1 }).lean();
  assert.equal(initMovements.length, 2);
  assert.ok(initMovements.every((m) => m.movementType === 'initial_stock' && m.previousQuantity === 0));

  // Manual stock addition, deduction, and correction
  assert.equal((await adminPatch(`/api/products/${pid}/stock`, {
    variationId: blkVar._id,
    delta: 5,
    reason: 'restock',
    notes: 'Supplier batch',
  })).status, 200);
  assert.equal((await adminPatch(`/api/products/${pid}/stock`, {
    variationId: blkVar._id,
    delta: -2,
    reason: 'damage_writeoff',
    notes: 'Damaged box',
  })).status, 200);
  assert.equal((await adminPatch(`/api/products/${pid}/stock`, {
    variationId: blkVar._id,
    mode: 'set',
    newStock: 12,
    reason: 'physical_count',
    expectedStockRevision: 2,
  })).status, 200);

  // Concurrent stock changes on Black (currently 12) -> 2 simultaneous +3 additions => 18
  const [c1, c2] = await Promise.all([
    adminPatch(`/api/products/${pid}/stock`, { variationId: blkVar._id, delta: 3, reason: 'restock' }),
    adminPatch(`/api/products/${pid}/stock`, { variationId: blkVar._id, delta: 3, reason: 'restock' }),
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);
  assert.equal((await Product.findById(pid)).variations[0].stock, 18);

  // Online order reservation + decline
  const ordDecline = await userPost('/api/orders', {
    orderItems: [{ product: pid, quantity: 2, selectedVariation: { attributes: { color: 'Black' } } }],
    shippingAddress: address,
    paymentMethod: 'cod',
  });
  assert.equal(ordDecline.status, 201);
  assert.equal((await adminPatch(`/api/orders/${ordDecline.body._id}/status`, { status: 'declined', statusReason: 'No answer' })).status, 200);

  // Reservation expiry
  const ordExpire = await userPost('/api/orders', {
    orderItems: [{ product: pid, quantity: 1, selectedVariation: { attributes: { color: 'Black' } } }],
    shippingAddress: address,
    paymentMethod: 'cod',
  });
  assert.equal(ordExpire.status, 201);
  await Order.updateOne({ _id: ordExpire.body._id }, { $set: { reserveExpiresAt: new Date(Date.now() - 60000) } });
  await expireOrders(new Date());

  // Online order reservation -> accept -> cancel (order_cancelled)
  const ordCancel = await userPost('/api/orders', {
    orderItems: [{ product: pid, quantity: 1, selectedVariation: { attributes: { color: 'Black' } } }],
    shippingAddress: address,
    paymentMethod: 'cod',
  });
  assert.equal(ordCancel.status, 201);
  const accCancel = await adminPatch(`/api/orders/${ordCancel.body._id}/status`, { status: 'accepted' });
  assert.equal(accCancel.status, 200);
  const shipCancel = await ToBeShipped.findOne({ orderId: ordCancel.body._id });
  assert.equal((await adminPatch(`/api/tobeshipped/${shipCancel._id}/status`, { status: 'cancelled', reason: 'Customer asked' })).status, 200);

  // Online order -> accept -> shipped -> failed_delivery -> sellable restock (failed_delivery_restock)
  const ordRto = await userPost('/api/orders', {
    orderItems: [{ product: pid, quantity: 1, selectedVariation: { attributes: { color: 'Black' } } }],
    shippingAddress: address,
    paymentMethod: 'cod',
  });
  assert.equal(ordRto.status, 201);
  assert.equal((await adminPatch(`/api/orders/${ordRto.body._id}/status`, { status: 'accepted' })).status, 200);
  const shipRto = await ToBeShipped.findOne({ orderId: ordRto.body._id });
  assert.equal((await adminPatch(`/api/tobeshipped/${shipRto._id}/status`, { status: 'shipped' })).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${shipRto._id}/status`, { status: 'failed_delivery', reason: 'Unreachable' })).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${shipRto._id}/restock`, { condition: 'sellable' })).status, 200);

  // Online order -> delivered -> return_restock
  const ordRet = await userPost('/api/orders', {
    orderItems: [{ product: pid, quantity: 1, selectedVariation: { attributes: { color: 'Blue' } } }],
    shippingAddress: address,
    paymentMethod: 'cod',
  });
  assert.equal(ordRet.status, 201);
  assert.equal((await adminPatch(`/api/orders/${ordRet.body._id}/status`, { status: 'accepted' })).status, 200);
  const shipRet = await ToBeShipped.findOne({ orderId: ordRet.body._id });
  assert.equal((await adminPatch(`/api/tobeshipped/${shipRet._id}/status`, { status: 'shipped' })).status, 200);
  assert.equal((await adminPatch(`/api/tobeshipped/${shipRet._id}/status`, { status: 'delivered' })).status, 200);
  const custRet = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: shipRet._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'changed_mind',
  });
  assert.equal(custRet.status, 201);
  await adminPatch(`/api/returns/admin/${custRet.body._id}/status`, { status: 'approved' });
  await adminPatch(`/api/returns/admin/${custRet.body._id}/status`, { status: 'received' });
  assert.equal((await adminPatch(`/api/returns/admin/${custRet.body._id}/inspect`, {
    itemDispositions: [{ itemIndex: 0, sellableQty: 1, damagedQty: 0, lostQty: 0, notReturnedQty: 0 }],
  })).status, 200);

  // Local Sale + Void + Restock (local_sale, pos_void_restock)
  const posRes = await adminPost('/api/local-sales', {
    customerName: 'POS History Buyer',
    customerPhone: '0770001122',
    paymentMethod: 'cash',
    items: [{ product: pid, quantity: 2, unitPrice: 45000, selectedVariation: { attributes: { color: 'Black' } } }],
  });
  assert.equal(posRes.status, 201);
  assert.equal((await adminPost(`/api/local-sales/${posRes.body._id}/void`, { reason: 'Wrong item' })).status, 200);
  assert.equal((await adminPatch(`/api/local-sales/${posRes.body._id}/restock`, {
    itemDispositions: [{ itemIndex: 0, sellableQty: 2, damagedQty: 0, lostQty: 0, unreturnedQty: 0 }],
  })).status, 200);

  // Verify all expected movement types exist for pid
  const allTypes = new Set(
    (await InventoryMovement.find({ product: pid }).select('movementType').lean()).map((m) => m.movementType)
  );
  for (const expectedType of [
    'initial_stock',
    'manual_addition',
    'manual_deduction',
    'inventory_correction',
    'order_reservation',
    'order_declined',
    'reservation_expired',
    'order_cancelled',
    'failed_delivery_restock',
    'return_restock',
    'local_sale',
    'pos_void_restock',
  ]) {
    assert.ok(allTypes.has(expectedType), `Missing movementType ${expectedType}`);
  }

  // Append-only guards block updates and deletes on InventoryMovement
  const sampleMov = await InventoryMovement.findOne({ product: pid });
  await assert.rejects(InventoryMovement.updateOne({ _id: sampleMov._id }, { $set: { quantityChange: 999 } }));
  await assert.rejects(InventoryMovement.deleteOne({ _id: sampleMov._id }));

  // Duplicate idempotencyKey aborts transaction cleanly without mutating stock
  const stockBeforeDup = (await Product.findById(pid)).variations[0].stock;
  const dupSess = await mongoose.startSession();
  try {
    await assert.rejects(
      dupSess.withTransaction(async () => {
        const pDoc = await Product.findById(pid).session(dupSess);
        pDoc.variations[0].stock -= 1;
        await pDoc.save({ session: dupSess });
        await recordInventoryMovement({
          product: pDoc,
          variation: pDoc.variations[0],
          previousQuantity: stockBeforeDup,
          resultingQuantity: stockBeforeDup - 1,
          movementType: 'manual_deduction',
          idempotencyKey: sampleMov.idempotencyKey,
        }, dupSess);
      }),
      (err) => err?.statusCode === 409
    );
  } finally {
    await dupSess.endSession();
  }
  assert.equal((await Product.findById(pid)).variations[0].stock, stockBeforeDup);

  // Admin History API authorization, filters, pagination, and public product sanitization
  assert.equal((await request(app).get('/api/products/admin/inventory-history')).status, 401);
  assert.equal((await request(app).get('/api/products/admin/inventory-history').set('Cookie', customerCookie)).status, 401);

  const publicProd = await request(app).get(`/api/products/${pid}`);
  assert.equal(publicProd.status, 200);
  assert.equal(publicProd.body.lastStockAdjustment, undefined);

  const varHist = await adminGet(`/api/products/admin/${pid}/variations/${bluVar._id}/inventory-history`);
  assert.equal(varHist.status, 200);
  assert.ok(varHist.body.items.every((m) => String(m.variationId) === String(bluVar._id)));

  const filteredSearch = await adminGet(`/api/products/admin/inventory-history?movementType=return_restock&q=${encodeURIComponent(bluVar.sku)}&page=1&limit=5`);
  assert.equal(filteredSearch.status, 200);
  assert.equal(filteredSearch.body.items.length, 1);
  assert.equal(filteredSearch.body.items[0].movementType, 'return_restock');
});

test('price history tracks creation, product_edit, and quick_price, skips no-ops, preserves historical order prices, and exposes admin API', async () => {
  const n = counter++;
  const prodRes = await adminPost('/api/products', {
    name: `Price Ledger Item ${n}`,
    category: 'Electronics',
    price: 30000,
    discountPrice: 28000,
    description: 'Product for price history tests.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/price.jpg'],
    hasVariations: true,
    details: { brand: 'Anker' },
    variations: [
      { attributes: { color: 'Black' }, stock: 5, price: 30000, discountPrice: 28000, sku: `PRC-BLK-${n}` },
    ],
  });
  assert.equal(prodRes.status, 201);
  const pid = prodRes.body._id;
  const varId = prodRes.body.variations[0]._id;

  // Customer places order at 28000
  const ord = await userPost('/api/orders', {
    orderItems: [{ product: pid, quantity: 1, selectedVariation: { attributes: { color: 'Black' } } }],
    shippingAddress: address,
    paymentMethod: 'cod',
  });
  assert.equal(ord.status, 201);
  assert.equal(ord.body.orderItems[0].price, 28000);

  // No-op PUT with identical prices must NOT add PriceHistory rows
  const countAfterCreate = await PriceHistory.countDocuments({ product: pid });
  assert.equal(countAfterCreate, 2); // base + variation created
  const noopPut = await adminPut(`/api/products/${pid}`, {
    name: `Price Ledger Item ${n} Renamed`,
    category: 'Electronics',
    price: 30000,
    discountPrice: 28000,
    description: 'Product for price history tests.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/price.jpg'],
    hasVariations: true,
    details: { brand: 'Anker' },
    variations: [
      { _id: varId, attributes: { color: 'Black' }, price: 30000, discountPrice: 28000, sku: `PRC-BLK-${n}` },
    ],
  });
  assert.equal(noopPut.status, 200);
  assert.equal(await PriceHistory.countDocuments({ product: pid }), 2);

  // Quick price update on variation (28000 -> 26500) + no-op quick price
  const quickRes = await adminPatch(`/api/products/${pid}/price`, {
    variationId: varId,
    price: 32000,
    discountPrice: 26500,
    reason: 'Weekend promo',
  });
  assert.equal(quickRes.status, 200);
  assert.equal(await PriceHistory.countDocuments({ product: pid }), 3);

  const noopQuick = await adminPatch(`/api/products/${pid}/price`, {
    variationId: varId,
    price: 32000,
    discountPrice: 26500,
  });
  assert.equal(noopQuick.status, 200);
  assert.equal(await PriceHistory.countDocuments({ product: pid }), 3);

  // Historical order price stays 28000
  const savedOrder = await Order.findById(ord.body._id).lean();
  assert.equal(savedOrder.orderItems[0].price, 28000);

  // Admin price history API + append-only guard
  assert.equal((await request(app).get(`/api/products/admin/${pid}/price-history`)).status, 401);
  const priceHistRes = await adminGet(`/api/products/admin/price-history?changeSource=quick_price&q=${encodeURIComponent(prodRes.body.productCode)}`);
  assert.equal(priceHistRes.status, 200);
  assert.equal(priceHistRes.body.items.length, 1);
  assert.equal(priceHistRes.body.items[0].previousEffectivePrice, 28000);
  assert.equal(priceHistRes.body.items[0].newEffectivePrice, 26500);

  await assert.rejects(PriceHistory.deleteMany({ product: pid }));
});

test('inventory dashboard counts and low-stock/out-of-stock endpoints exclude inactive products and inactive variations', async () => {
  await Product.deleteMany({});
  // 1. Active simple product, out of stock (stock = 0)
  await Product.create({
    name: 'Active OOS Simple',
    category: 'Electronics',
    price: 5000,
    stock: 0,
    status: 'active',
    isActive: true,
    description: 'Active OOS',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/a.jpg'],
    details: { brand: 'Anker' },
  });
  // 2. Active variation product: 1 active variation (stock 2 -> low), 1 inactive variation (stock 0 -> ignored!), 1 active variation (stock 0 -> OOS variation)
  const varProd = await Product.create({
    name: 'Active Var Low Stock',
    category: 'Electronics',
    price: 8000,
    hasVariations: true,
    status: 'active',
    isActive: true,
    description: 'Active var',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/b.jpg'],
    details: { brand: 'Anker' },
    variations: [
      { attributes: { color: 'Black' }, stock: 2, isActive: true },
      { attributes: { color: 'White' }, stock: 0, isActive: true },
      { attributes: { color: 'Red' }, stock: 0, isActive: false },
    ],
    stock: 2,
  });
  // 3. Inactive product (stock 0 -> must NOT inflate activeOutOfStockProducts)
  await Product.create({
    name: 'Inactive OOS',
    category: 'Electronics',
    price: 5000,
    stock: 0,
    status: 'inactive',
    isActive: false,
    description: 'Inactive',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/c.jpg'],
    details: { brand: 'Anker' },
  });
  // 4. Archived product (stock 1 -> must NOT inflate lowStockProducts)
  await Product.create({
    name: 'Archived Low Stock',
    category: 'Electronics',
    price: 5000,
    stock: 1,
    status: 'archived',
    isActive: false,
    archivedAt: new Date(),
    description: 'Archived',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/d.jpg'],
    details: { brand: 'Anker' },
  });

  // Also test stale product.stock=10 when active variation total is actually 0 (inactive variation holds 10)
  await Product.create({
    name: 'Stale Aggregate OOS',
    category: 'Electronics',
    price: 9000,
    hasVariations: true,
    status: 'active',
    isActive: true,
    description: 'Inactive variation holds stock 10 while active variation has 0',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/e.jpg'],
    details: { brand: 'Anker' },
    variations: [
      { attributes: { color: 'Black' }, stock: 0, isActive: true },
      { attributes: { color: 'Hidden' }, stock: 10, isActive: false },
    ],
    stock: 10,
  });

  const counts = await getInventoryDashboardCounts();
  assert.equal(counts.totalProducts, 5);
  assert.equal(counts.activeProducts, 3);
  assert.equal(counts.inactiveProducts, 1);
  assert.equal(counts.archivedProducts, 1);
  assert.equal(counts.activeOutOfStockProducts, 2); // Active OOS Simple + Stale Aggregate OOS
  assert.equal(counts.lowStockProducts, 1); // Active Var Low Stock
  assert.equal(counts.activeVariations, 3); // 2 from varProd + 1 active from Stale Aggregate OOS (inactive variations excluded)
  assert.equal(counts.outOfStockVariations, 2);
  assert.equal(counts.lowStockVariations, 1);
  assert.equal(counts.activeVariationsInsufficientStock, 3);

  const lowList = await adminGet('/api/products/admin/low-stock');
  assert.equal(lowList.status, 200);
  assert.equal(lowList.body.length, 1);
  assert.equal(lowList.body[0]._id, String(varProd._id));

  const oosList = await adminGet('/api/products/admin/out-of-stock');
  assert.equal(oosList.status, 200);
  assert.equal(oosList.body.length, 2);
});

test('financial reporting covers Colombo day boundaries, partial/unpaid POS, voided exclusions, out-of-period refunds, and non-profit flags', async () => {
  await Promise.all([
    Order.deleteMany({}),
    ToBeShipped.deleteMany({}),
    LocalSale.deleteMany({}),
    ReturnRequest.deleteMany({}),
  ]);

  // "now" = 2026-12-17T10:00:00+05:30; 7d window starts 2026-12-11T00:00:00+05:30 (2026-12-10T18:30:00.000Z)
  const now = new Date('2026-12-17T10:00:00+05:30');
  const insideColombo = new Date('2026-12-10T19:00:00.000Z'); // 2026-12-11 00:30 +05:30 (inside!)
  const outsideColombo = new Date('2026-12-10T18:00:00.000Z'); // 2026-12-10 23:30 +05:30 (outside!)
  const refundLater = new Date('2026-12-16T12:00:00+05:30');

  const prod = await Product.create({
    name: 'Finance Test Product',
    category: 'Electronics',
    price: 5000,
    stock: 20,
    description: 'Finance product',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/fin.jpg'],
    details: { brand: 'Anker' },
  });

  // 1. Outside Colombo boundary: unpaid COD order (must not enter 7d placement cohort)
  await Order.create({
    orderNumber: 'ORD-OUT-BOUND',
    user: customer._id,
    orderItems: [{ product: prod._id, quantity: 1, price: 5000 }],
    shippingAddress: address,
    paymentMethod: 'cod',
    totalPrice: 5000,
    status: 'pending',
    createdAt: outsideColombo,
  });

  // 2. Inside Colombo boundary: unverified Bank Transfer pending (8000)
  await Order.create({
    orderNumber: 'ORD-UNVER-BT',
    user: customer._id,
    orderItems: [{ product: prod._id, quantity: 1, price: 8000 }],
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    paymentStatus: 'pending',
    isPaid: false,
    totalPrice: 8000,
    status: 'pending',
    createdAt: insideColombo,
  });

  // 3. Inside Colombo boundary: unpaid COD accepted (6000)
  await ToBeShipped.create({
    orderId: new mongoose.Types.ObjectId(),
    orderNumber: 'ORD-COD-OUT',
    user: customer._id,
    orderItems: [{ product: prod._id, name: prod.name, quantity: 1, price: 6000 }],
    customerName: address.fullName,
    email: address.email,
    mobileNumber: address.phone,
    address: address.address,
    city: address.city,
    postalCode: address.postalCode,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    isPaid: false,
    totalPrice: 6000,
    status: 'accepted',
    placedAt: insideColombo,
    createdAt: insideColombo,
  });

  // 4. Prior-window paid shipment refunded INSIDE current window (10000)
  await ToBeShipped.create({
    orderId: new mongoose.Types.ObjectId(),
    orderNumber: 'ORD-PRIOR-REF',
    user: customer._id,
    orderItems: [{ product: prod._id, name: prod.name, quantity: 1, price: 10000 }],
    customerName: address.fullName,
    email: address.email,
    mobileNumber: address.phone,
    address: address.address,
    city: address.city,
    postalCode: address.postalCode,
    paymentMethod: 'bank_transfer',
    paymentStatus: 'completed',
    isPaid: true,
    paidAt: outsideColombo,
    totalPrice: 10000,
    status: 'cancelled',
    refundRequired: true,
    refundStatus: 'issued',
    refundedAmount: 10000,
    refundedAt: refundLater,
    placedAt: outsideColombo,
    createdAt: outsideColombo,
  });

  // 5. Local sales: paid (4000), partial (total 5000, collected 2000), unpaid (total 3000, collected 0), voided awaiting refund (total 2500, collected 2500)
  await LocalSale.create([
    {
      customerName: 'Paid POS',
      customerPhone: '0771110001',
      items: [{ product: prod._id, productName: prod.name, quantity: 1, unitPrice: 4000, totalPrice: 4000 }],
      subtotal: 4000,
      totalAmount: 4000,
      paymentStatus: 'paid',
      collectedAmount: 4000,
      outstandingAmount: 0,
      status: 'completed',
      saleDate: insideColombo,
    },
    {
      customerName: 'Partial POS',
      customerPhone: '0771110002',
      items: [{ product: prod._id, productName: prod.name, quantity: 1, unitPrice: 5000, totalPrice: 5000 }],
      subtotal: 5000,
      totalAmount: 5000,
      paymentStatus: 'partial',
      collectedAmount: 2000,
      outstandingAmount: 3000,
      status: 'completed',
      saleDate: insideColombo,
    },
    {
      customerName: 'Unpaid POS',
      customerPhone: '0771110003',
      items: [{ product: prod._id, productName: prod.name, quantity: 1, unitPrice: 3000, totalPrice: 3000 }],
      subtotal: 3000,
      totalAmount: 3000,
      paymentStatus: 'unpaid',
      collectedAmount: 0,
      outstandingAmount: 3000,
      status: 'completed',
      saleDate: insideColombo,
    },
    {
      customerName: 'Voided POS',
      customerPhone: '0771110004',
      items: [{ product: prod._id, productName: prod.name, quantity: 1, unitPrice: 2500, totalPrice: 2500 }],
      subtotal: 2500,
      totalAmount: 2500,
      paymentStatus: 'paid',
      collectedAmount: 2500,
      outstandingAmount: 0,
      status: 'voided',
      refundRequired: true,
      refundStatus: 'required',
      saleDate: insideColombo,
    },
  ]);

  const report = await getStoreAnalytics('7d', now);
  assert.equal(report.timezone, 'Asia/Colombo');
  assert.equal(report.summary.isProfitMetric, false);
  assert.equal(report.metricDefinitions.isProfitMetric, false);

  // Online placement cohort includes only insideColombo (#2 + #3 = 2 orders, 14000)
  assert.equal(report.onlineOrders.placedCount, 2);
  assert.equal(report.onlineOrders.outstandingCodCount, 1);
  assert.equal(report.onlineOrders.outstandingCodAmount, 6000);
  assert.equal(report.onlineOrders.unverifiedBankTransferCount, 1);
  assert.equal(report.onlineOrders.unverifiedBankTransferAmount, 8000);

  // Local sales: active = 3 (4000 + 5000 + 3000 = 12000), voided excluded from localRevenue but collected 2500 + refund obligation preserved
  assert.equal(report.localSales.total, 3);
  assert.equal(report.localSales.revenue, 12000);
  assert.equal(report.localSales.voidedCount, 1);
  assert.equal(report.localSales.voidedAmount, 2500);
  assert.equal(report.localSales.collectedRevenue, 8500); // 4000 + 2000 + 0 + 2500
  assert.equal(report.localSales.outstandingAmount, 6000); // 3000 + 3000
  assert.equal(report.localSales.refundsRequiredAmount, 2500);
  assert.equal(report.localSales.byPaymentStatus.paid.count, 1);
  assert.equal(report.localSales.byPaymentStatus.partial.count, 1);
  assert.equal(report.localSales.byPaymentStatus.unpaid.count, 1);

  // Placement cohort net collected: 0 online + 8500 local - 0 cohort refunds = 8500
  assert.equal(report.placementCohortSummary.netCollectedRevenue, 8500);
  // Cash movement summary: 0 online collected in window + 8500 local - 10000 prior-order refund issued in window = -1500
  assert.equal(report.cashMovementSummary.refundsIssuedInWindowAmount, 10000);
  assert.equal(report.cashMovementSummary.netCashCollectedInWindow, -1500);

  // Zero Meta CAPI events from any return/void/refund/stock/analytics activity
  assert.equal(await MetaCapiEvent.countDocuments(), 0);
});


test('Phase 0C-2A: bulk activate/deactivate, CSV export, variation visibility toggle, sales-backed bestSeller, and collectedAmount preservation', async () => {
  const n = counter++;
  const p1 = await adminPost('/api/products', {
    name: `Bulk Phone ${n}`,
    category: 'Electronics',
    price: 40000,
    discountPrice: 36000,
    stock: 8,
    isFeatured: true,
    requiresSerialTracking: true,
    description: 'Bulk and badge test product.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/bulk1.jpg'],
    details: { brand: 'Apple' },
  });
  assert.equal(p1.status, 201);
  assert.equal(p1.body.isFeatured, true);
  assert.equal(p1.body.requiresSerialTracking, true);

  const p2 = await adminPost('/api/products', {
    name: `Var Vis Phone ${n}`,
    category: 'Electronics',
    price: 30000,
    description: 'Variation visibility test product.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/bulk2.jpg'],
    hasVariations: true,
    details: { brand: 'Samsung' },
    variations: [
      { attributes: { color: 'Black' }, stock: 4, sku: `VVIS-BLK-${n}` },
      { attributes: { color: 'White' }, stock: 6, sku: `VVIS-WHT-${n}` },
    ],
  });
  assert.equal(p2.status, 201);
  const blkId = p2.body.variations[0]._id;

  const visOff = await adminPatch(`/api/products/${p2.body._id}/variations/${blkId}/status`, { isActive: false });
  assert.equal(visOff.status, 200);
  assert.equal(visOff.body.stock, 6);

  const posBest = await adminPost('/api/local-sales', {
    customerName: 'Best Buyer',
    customerPhone: '0775556677',
    items: [{ product: p1.body._id, quantity: 3, unitPrice: 36000 }],
  });
  assert.equal(posBest.status, 201);

  const adminList = await adminGet('/api/products/admin/list');
  assert.equal(adminList.status, 200);
  const listedP1 = adminList.body.find((x) => x._id === p1.body._id);
  assert.equal(listedP1.soldUnits >= 3, true);
  assert.equal(listedP1.bestSeller, true);

  const bulkDeact = await adminPatch('/api/products/admin/bulk-status', {
    productIds: [p1.body._id, p2.body._id],
    status: 'inactive',
  });
  assert.equal(bulkDeact.status, 200);
  assert.equal(bulkDeact.body.modifiedCount, 2);

  const bulkAct = await adminPatch('/api/products/admin/bulk-status', {
    productIds: [p1.body._id, p2.body._id],
    status: 'active',
  });
  assert.equal(bulkAct.status, 200);
  assert.equal(bulkAct.body.modifiedCount, 2);

  const csvRes = await adminGet('/api/products/admin/export');
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers['content-type'], /text\/csv/);
  assert.match(csvRes.text, new RegExp(p1.body.productCode));
  assert.match(csvRes.text, new RegExp(`VVIS-BLK-${n}`));

  const btOrder = await Order.create({
    orderNumber: `ORD-COL-PRES-${n}`,
    user: customer._id,
    orderItems: [{ product: p1.body._id, name: p1.body.name, quantity: 1, price: 36000 }],
    shippingAddress: address,
    paymentMethod: 'bank_transfer',
    paymentStatus: 'pending',
    totalPrice: 36000,
    status: 'pending',
  });
  const payRes = await adminPatch(`/api/orders/${btOrder._id}/payment`, {
    paymentStatus: 'completed',
    paymentReference: 'COL-999',
  });
  assert.equal(payRes.status, 200);
  assert.equal(payRes.body.collectedAmount, 36000);

  const accRes = await adminPatch(`/api/orders/${btOrder._id}/status`, { status: 'accepted' });
  assert.equal(accRes.status, 200);
  const movedShip = await ToBeShipped.findOne({ orderId: btOrder._id }).lean();
  assert.equal(movedShip.collectedAmount, 36000);
});
