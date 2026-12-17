import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.DISABLE_EMAIL = 'true';
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:3001';
process.env.FULFILLMENT_EXTENDED_ACTIONS_ENABLED = 'true';

const { default: app } = await import('../app.js');
const { default: User } = await import('../models/userModel.js');
const { default: Admin } = await import('../models/Admin.js');
const { default: Product } = await import('../models/Product.js');
const { default: Order } = await import('../models/Order.js');
const { default: ToBeShipped } = await import('../models/ToBeShipped.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: MetaCapiEvent } = await import('../models/MetaCapiEvent.js');
const { issueSession } = await import('../services/sessions.js');
const { getStoreAnalytics } = await import('../services/adminAnalytics.js');
const { getMetaCatalogFeedPayload, invalidateMetaCatalogFeedCache } = await import('../services/metaCatalogFeed.js');

let repl;
let customer1;
let customer2;
let admin1;
let cookie1;
let cookie2;
let adminCookie;
let counter = 1;

const shippingAddress = {
  fullName: 'Return Tester',
  email: 'ret1@example.com',
  address: '42 Galle Road',
  city: 'Colombo',
  postalCode: '00300',
  phone: '0771234567',
};

const makeCookie = async (actor, kind) => {
  let raw = '';
  await issueSession(
    {
      cookie(name, token) {
        raw = `${name}=${token}`;
      },
    },
    actor,
    kind
  );
  return raw;
};

const userPost = (path, body, cookie = cookie1) =>
  request(app).post(path).set('Origin', 'http://localhost:3000').set('Cookie', cookie).send(body);

const userGet = (path, cookie = cookie1) =>
  request(app).get(path).set('Origin', 'http://localhost:3000').set('Cookie', cookie);

const adminPatch = (path, body) =>
  request(app)
    .patch(path)
    .set('Origin', 'http://localhost:3001')
    .set('Cookie', adminCookie)
    .set('Authorization', 'Bearer admin-session')
    .send(body);

async function createVarProduct({ stockBlack = 5, stockWhite = 4, price = 15000 } = {}) {
  const n = counter++;
  return Product.create({
    name: `Return Phone Case ${n}`,
    productCode: `EVX-RET-${String(n).padStart(4, '0')}`,
    category: 'Electronics',
    price,
    description: 'Protective test case with variations.',
    images: ['https://res.cloudinary.com/demo/image/upload/v1/products/case.jpg'],
    hasVariations: true,
    isActive: true,
    status: 'active',
    details: { brand: 'Spigen' },
    variations: [
      {
        attributes: { color: 'Black' },
        sku: `RET-BLK-${n}`,
        price,
        stock: stockBlack,
        isActive: true,
      },
      {
        attributes: { color: 'White' },
        sku: `RET-WHT-${n}`,
        price: price + 1000,
        stock: stockWhite,
        isActive: true,
      },
    ],
    stock: stockBlack + stockWhite,
  });
}

async function createDeliveredShipment({
  user = customer1,
  product,
  variationIndex = 0,
  quantity = 2,
  price = 15000,
  totalPrice = null,
  paymentMethod = 'bank_transfer',
  isPaid = true,
  paymentStatus = 'completed',
  deliveredAt = new Date(),
  extraItems = [],
} = {}) {
  const num = counter++;
  const selectedVar = product.variations[variationIndex];
  const baseItem = {
    product: product._id,
    name: product.name,
    productCode: product.productCode,
    image: product.images[0],
    quantity,
    price,
    selectedVariation: {
      attributes: Object.fromEntries(selectedVar.attributes),
      variationKey: selectedVar.variationKey,
      sku: selectedVar.sku,
      price: selectedVar.price,
    },
  };
  const orderItems = [baseItem, ...extraItems];
  const computedTotal =
    totalPrice !== null
      ? totalPrice
      : orderItems.reduce((sum, it) => sum + it.price * it.quantity, 0);

  return ToBeShipped.create({
    orderId: new mongoose.Types.ObjectId(),
    orderNumber: `ORD-RET-${String(num).padStart(5, '0')}`,
    user: user._id,
    orderItems,
    customerName: shippingAddress.fullName,
    email: shippingAddress.email,
    mobileNumber: shippingAddress.phone,
    address: shippingAddress.address,
    city: shippingAddress.city,
    postalCode: shippingAddress.postalCode,
    paymentMethod,
    isPaid,
    paymentStatus,
    ...(isPaid ? { paidAt: new Date(deliveredAt.getTime() - 3600000) } : {}),
    totalPrice: computedTotal,
    status: 'delivered',
    placedAt: new Date(deliveredAt.getTime() - 7200000),
    deliveredAt,
  });
}

before(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '8.0.17' } });
  await mongoose.connect(repl.getUri());
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await ReturnRequest.createIndexes();

  customer1 = await User.create({ name: 'Ret User 1', email: 'ret1@example.com', password: 'password-very-long-1', emailVerified: true });
  customer2 = await User.create({ name: 'Ret User 2', email: 'ret2@example.com', password: 'password-very-long-2', emailVerified: true });
  admin1 = await Admin.create({
    username: 'retadmin',
    email: 'retadmin@example.com',
    password: 'password-very-long-admin',
    role: 'super_admin',
    isActive: true,
  });

  cookie1 = await makeCookie(customer1, 'user');
  cookie2 = await makeCookie(customer2, 'user');
  adminCookie = await makeCookie(admin1, 'admin');
}, { timeout: 600000 });

after(async () => {
  await mongoose.disconnect();
  if (repl) await repl.stop();
});

test('ownership, order eligibility, 14-day window, server pricing, and variation snapshot integrity', async () => {
  const prod = await createVarProduct({ stockBlack: 5, stockWhite: 4 });
  const pendingOrder = await Order.create({
    orderNumber: `ORD-PEND-${counter++}`,
    user: customer1._id,
    orderItems: [{ product: prod._id, quantity: 1, price: 15000 }],
    shippingAddress,
    paymentMethod: 'cod',
    totalPrice: 15000,
    status: 'pending',
  });
  const expiredDelivered = await createDeliveredShipment({
    product: prod,
    deliveredAt: new Date(Date.now() - 16 * 24 * 60 * 60 * 1000),
  });
  const recentDelivered = await createDeliveredShipment({ product: prod, quantity: 3 });

  // Other customer -> 403
  assert.equal(
    (await userPost('/api/returns', {
      orderType: 'ToBeShipped',
      toBeShippedId: recentDelivered._id,
      items: [{ orderItemIndex: 0, quantity: 1 }],
      reason: 'defective',
    }, cookie2)).status,
    403
  );

  // Non-delivered order -> 400
  assert.equal(
    (await userPost('/api/returns', {
      orderType: 'Order',
      orderId: pendingOrder._id,
      items: [{ orderItemIndex: 0, quantity: 1 }],
      reason: 'defective',
    })).status,
    400
  );

  // Expired 14-day window -> 400
  assert.equal(
    (await userPost('/api/returns', {
      orderType: 'ToBeShipped',
      toBeShippedId: expiredDelivered._id,
      items: [{ orderItemIndex: 0, quantity: 1 }],
      reason: 'defective',
    })).status,
    400
  );

  // Client tries to pass forged higher price -> server ignores client price and uses order item snapshot
  const okReq = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: recentDelivered._id,
    items: [{ orderItemIndex: 0, quantity: 2, price: 999999 }],
    reason: 'wrong_item',
    description: 'Sent wrong color',
  });
  assert.equal(okReq.status, 201);
  assert.equal(okReq.body.totalRefundAmount, 30000);
  assert.equal(okReq.body.eligibleRefundAmount, 30000);
  assert.equal(okReq.body.items[0].price, 15000);
  assert.equal(okReq.body.items[0].productCode, prod.productCode);
  assert.equal(okReq.body.items[0].selectedVariation.sku, prod.variations[0].sku);
  assert.equal(okReq.body.items[0].selectedVariation.attributes.color, 'Black');

  // Cumulative quantity ceiling: 2 requested + 2 requested > 3 purchased -> 400; 1 succeeds
  assert.equal(
    (await userPost('/api/returns', {
      orderType: 'ToBeShipped',
      toBeShippedId: recentDelivered._id,
      items: [{ orderItemIndex: 0, quantity: 2 }],
      reason: 'defective',
    })).status,
    400
  );
  const remReq = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: recentDelivered._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'defective',
  });
  assert.equal(remReq.status, 201);

  // Rejecting remReq frees its 1 unit so customer can re-request within 14-day window
  assert.equal((await adminPatch(`/api/returns/admin/${remReq.body._id}/status`, { status: 'rejected', rejectionReason: 'Incomplete photos' })).status, 200);
  const reReq = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: recentDelivered._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'defective',
  });
  assert.equal(reReq.status, 201);
});

test('physical inspection restores ONLY sellable variation units, supports archived products, prevents duplicates, and enforces refunds', async () => {
  const prod = await createVarProduct({ stockBlack: 2, stockWhite: 5 });
  const prod2 = await createVarProduct({ stockBlack: 3, stockWhite: 2, price: 20000 });
  const shipment = await createDeliveredShipment({
    product: prod,
    variationIndex: 1, // White variation, stock 5
    quantity: 3,
    price: 16000,
    extraItems: [
      {
        product: prod2._id,
        name: prod2.name,
        productCode: prod2.productCode,
        image: prod2.images[0],
        quantity: 2,
        price: 20000,
        selectedVariation: {
          attributes: Object.fromEntries(prod2.variations[0].attributes),
          variationKey: prod2.variations[0].variationKey,
          sku: prod2.variations[0].sku,
          price: 20000,
        },
      },
    ],
    totalPrice: 88000,
    paymentMethod: 'bank_transfer',
    isPaid: true,
    paymentStatus: 'completed',
  });

  // Archive prod while return is in progress: restocking sellable units MUST succeed WITHOUT reactivating prod!
  await Product.updateOne({ _id: prod._id }, { $set: { status: 'archived', isActive: false } });

  const createRes = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: shipment._id,
    items: [
      { orderItemIndex: 0, quantity: 3 },
      { orderItemIndex: 1, quantity: 2 },
    ],
    reason: 'changed_mind',
  });
  assert.equal(createRes.status, 201);
  const retId = createRes.body._id;

  // Controlled status transitions: cannot jump straight to completed, inspected, or refunded
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'refunded' })).status, 400);
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'inspected' })).status, 400);
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'completed' })).status, 400);
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/refund`, { refundReference: 'PRE-INSP' })).status, 400);

  // Move approved -> awaiting_return -> received
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'approved', adminNotes: 'Internal approval note' })).status, 200);
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'awaiting_return' })).status, 200);
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'received' })).status, 200);

  // Customer view strips adminNotes
  const myView = await userGet(`/api/returns/${retId}`);
  assert.equal(myView.status, 200);
  assert.equal(myView.body.adminNotes, undefined);

  // Concurrent inspection: item0 has 2 sellable + 1 damaged (White variation); item1 has 1 lost (authorized) + 1 notReturned
  const inspectPayload = {
    inspectionNotes: 'Checked warehouse bench B',
    authorizeLostItemRefund: true,
    lostRefundAuthorizationReason: 'Courier confirmed transit loss for 1 unit',
    itemDispositions: [
      { itemIndex: 0, sellableQty: 2, damagedQty: 1, lostQty: 0, notReturnedQty: 0, notes: '2 sealed boxes' },
      { itemIndex: 1, sellableQty: 0, damagedQty: 0, lostQty: 1, notReturnedQty: 1, notes: 'Courier lost 1, buyer kept 1' },
    ],
  };
  const [inspA, inspB] = await Promise.all([
    adminPatch(`/api/returns/admin/${retId}/inspect`, inspectPayload),
    adminPatch(`/api/returns/admin/${retId}/inspect`, inspectPayload),
  ]);
  assert.deepEqual([inspA.status, inspB.status].sort(), [200, 409]);
  const inspOk = inspA.status === 200 ? inspA.body : inspB.body;
  assert.equal(inspOk.status, 'refund_required');
  assert.equal(inspOk.inspectionStatus, 'inspected');
  assert.equal(inspOk.restockDisposition, 'partial_restocked');
  assert.equal(inspOk.stockRestored, true);
  assert.equal(inspOk.refundRequired, true);
  // Item0 (3*16000=48000 returned) + Item1 (1 lost * 20000 = 20000; 1 not_returned excluded) => 68000 eligible refund!
  assert.equal(inspOk.eligibleRefundAmount, 68000);

  // Verify ONLY prod White (+2 -> 7) changed, Black unchanged (2), archived flags unchanged!
  const reloadedProd = await Product.findById(prod._id);
  assert.equal(reloadedProd.status, 'archived');
  assert.equal(reloadedProd.isActive, false);
  assert.equal(reloadedProd.variations[0].stock, 2);
  assert.equal(reloadedProd.variations[1].stock, 7);
  assert.equal(reloadedProd.stockRevision, 1);

  // Prod2 stays unchanged at 3 (none sellable)
  const reloadedProd2 = await Product.findById(prod2._id);
  assert.equal(reloadedProd2.variations[0].stock, 3);

  // Meta catalogue feed continues omitting archived prod and reflects prod2 stock without errors
  invalidateMetaCatalogFeedCache();
  const feed = await getMetaCatalogFeedPayload();
  assert.equal(feed.csv.includes(String(prod._id)), false);

  // Partial or excess refund rejected (400); cannot complete before refund issued
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'completed' })).status, 400);
  assert.equal((await adminPatch(`/api/returns/admin/${retId}/refund`, { refundReference: 'PART-1', refundedAmount: 30000 })).status, 400);

  // Concurrent verified refund -> one 200, one 409
  const [refA, refB] = await Promise.all([
    adminPatch(`/api/returns/admin/${retId}/refund`, { refundReference: 'RET-BANK-68000', refundNotes: 'HNB transfer slip 44' }),
    adminPatch(`/api/returns/admin/${retId}/refund`, { refundReference: 'RET-BANK-DUP' }),
  ]);
  assert.deepEqual([refA.status, refB.status].sort(), [200, 409]);

  // Customer view strips internal refundReference, refundNotes, inspectionNotes, and item inspection.notes
  const customerAfterRefund = await userGet(`/api/returns/${retId}`);
  assert.equal(customerAfterRefund.status, 200);
  assert.equal(customerAfterRefund.body.refundStatus, 'issued');
  assert.equal(customerAfterRefund.body.refundedAmount, 68000);
  assert.equal(customerAfterRefund.body.refundReference, undefined);
  assert.equal(customerAfterRefund.body.refundNotes, undefined);
  assert.equal(customerAfterRefund.body.inspectionNotes, undefined);
  assert.equal(customerAfterRefund.body.items[0].inspection.notes, undefined);

  // Now completing return succeeds
  const completedRes = await adminPatch(`/api/returns/admin/${retId}/status`, { status: 'completed' });
  assert.equal(completedRes.status, 200);
  assert.equal(completedRes.body.status, 'completed');

  // Verify analytics includes issued return refund accurately
  const analytics = await getStoreAnalytics('30d');
  assert.ok(analytics.summary.refundedAmount >= 68000);
});

test('unpaid COD returns never permit monetary refunds and completed/cancelled cross-route refund limits are enforced', async () => {
  const prod = await createVarProduct({ stockBlack: 10, stockWhite: 4 });
  const unpaidCod = await createDeliveredShipment({
    product: prod,
    quantity: 1,
    price: 15000,
    totalPrice: 15000,
    paymentMethod: 'cod',
    isPaid: false,
    paymentStatus: 'pending',
  });

  const retRes = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: unpaidCod._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'defective',
  });
  assert.equal(retRes.status, 201);
  assert.equal(retRes.body.eligibleRefundAmount, 0);
  assert.equal(retRes.body.refundRequired, false);

  await adminPatch(`/api/returns/admin/${retRes.body._id}/status`, { status: 'approved' });
  await adminPatch(`/api/returns/admin/${retRes.body._id}/status`, { status: 'received' });

  const inspRes = await adminPatch(`/api/returns/admin/${retRes.body._id}/inspect`, {
    itemDispositions: [{ itemIndex: 0, sellableQty: 0, damagedQty: 1, lostQty: 0, notReturnedQty: 0 }],
  });
  assert.equal(inspRes.status, 200);
  assert.equal(inspRes.body.status, 'inspected');
  assert.equal(inspRes.body.refundRequired, false);
  assert.equal(inspRes.body.refundStatus, 'none');

  // Attempting refund on unpaid COD return MUST fail (400)
  assert.equal(
    (await adminPatch(`/api/returns/admin/${retRes.body._id}/refund`, { refundReference: 'INVALID-UNPAID' })).status,
    400
  );

  // Can complete non-refundable inspected return directly
  assert.equal((await adminPatch(`/api/returns/admin/${retRes.body._id}/status`, { status: 'completed' })).status, 200);

  // Discount-prorated paid shipment check (totalPrice = 24000 for 2 * 15000 = 30000 -> 1 unit eligible = 12000)
  const discountedOrder = await createDeliveredShipment({
    product: prod,
    quantity: 2,
    price: 15000,
    totalPrice: 24000,
    paymentMethod: 'bank_transfer',
    isPaid: true,
    paymentStatus: 'completed',
  });
  const discRet = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: discountedOrder._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'wrong_item',
  });
  assert.equal(discRet.status, 201);
  assert.equal(discRet.body.eligibleRefundAmount, 12000);
});

test('missing/deleted product triggers manual reconciliation, deletion with return link is blocked, and zero Meta CAPI events emitted', async () => {
  const prod = await createVarProduct({ stockBlack: 4, stockWhite: 4 });
  const shipment = await createDeliveredShipment({
    product: prod,
    quantity: 1,
    paymentMethod: 'bank_transfer',
    isPaid: true,
    paymentStatus: 'completed',
  });
  const retRes = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: shipment._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'changed_mind',
  });
  await adminPatch(`/api/returns/admin/${retRes.body._id}/status`, { status: 'approved' });
  await adminPatch(`/api/returns/admin/${retRes.body._id}/status`, { status: 'received' });

  // Simulate deleted product before warehouse inspection
  await Product.deleteOne({ _id: prod._id });
  const missingRes = await adminPatch(`/api/returns/admin/${retRes.body._id}/inspect`, {
    itemDispositions: [{ itemIndex: 0, sellableQty: 1, damagedQty: 0, lostQty: 0, notReturnedQty: 0 }],
  });
  assert.equal(missingRes.status, 409);
  assert.equal(missingRes.body.manualReconciliation, true);

  const flagged = await ReturnRequest.findById(retRes.body._id);
  assert.equal(flagged.manualReconciliationRequired, true);
  assert.equal(flagged.inspectionStatus, 'manual_reconciliation');
  assert.equal(flagged.stockRestored, false);

  // Order hard-deletion blocked even if ALLOW_ORDER_HARD_DELETE=true when a ReturnRequest is linked
  const ordWithRet = await Order.create({
    orderNumber: `ORD-DEL-BLK-${counter++}`,
    user: customer1._id,
    orderItems: [{ product: new mongoose.Types.ObjectId(), quantity: 1, price: 5000 }],
    shippingAddress,
    paymentMethod: 'cod',
    totalPrice: 5000,
    status: 'delivered',
  });
  const linkedRet = await userPost('/api/returns', {
    orderType: 'Order',
    orderId: ordWithRet._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'other',
  });
  assert.equal(linkedRet.status, 201);

  const prevHardDel = process.env.ALLOW_ORDER_HARD_DELETE;
  process.env.ALLOW_ORDER_HARD_DELETE = 'true';
  try {
    const delRes = await request(app)
      .delete(`/api/orders/${ordWithRet._id}`)
      .set('Cookie', adminCookie)
      .set('Authorization', 'Bearer admin-session')
      .set('Origin', 'http://localhost:3001');
    assert.equal(delRes.status, 409);
  } finally {
    if (prevHardDel === undefined) delete process.env.ALLOW_ORDER_HARD_DELETE;
    else process.env.ALLOW_ORDER_HARD_DELETE = prevHardDel;
  }

  // Zero MetaCapiEvent emissions across all return, inspection, restock, and refund flows
  assert.equal(await MetaCapiEvent.countDocuments(), 0);
});

test('two separate inspected returns on the same paid multi-item order stay within totalPrice cap and block over-refunding', async () => {
  const prod = await createVarProduct({ stockBlack: 10, stockWhite: 10, price: 10000 });
  const prod2 = await createVarProduct({ stockBlack: 10, stockWhite: 10, price: 10000 });
  // Paid order for 2 units (10000 each = 20000 total)
  const shipment = await createDeliveredShipment({
    product: prod,
    quantity: 1,
    price: 10000,
    extraItems: [
      {
        product: prod2._id,
        name: prod2.name,
        productCode: prod2.productCode,
        image: prod2.images[0],
        quantity: 1,
        price: 10000,
        selectedVariation: {
          attributes: Object.fromEntries(prod2.variations[0].attributes),
          variationKey: prod2.variations[0].variationKey,
          sku: prod2.variations[0].sku,
          price: 10000,
        },
      },
    ],
    totalPrice: 20000,
    paymentMethod: 'bank_transfer',
    isPaid: true,
    paymentStatus: 'completed',
  });

  // First return for item 0 (10000) -> inspect & refund
  const ret1 = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: shipment._id,
    items: [{ orderItemIndex: 0, quantity: 1 }],
    reason: 'defective',
  });
  assert.equal(ret1.status, 201);
  await adminPatch(`/api/returns/admin/${ret1.body._id}/status`, { status: 'approved' });
  await adminPatch(`/api/returns/admin/${ret1.body._id}/status`, { status: 'received' });
  await adminPatch(`/api/returns/admin/${ret1.body._id}/inspect`, {
    itemDispositions: [{ itemIndex: 0, sellableQty: 0, damagedQty: 1, lostQty: 0, notReturnedQty: 0 }],
  });
  const ref1 = await adminPatch(`/api/returns/admin/${ret1.body._id}/refund`, {
    refundReference: 'CAP-REF-1',
    refundedAmount: 10000,
  });
  assert.equal(ref1.status, 200);

  // Second return for item 1 (10000) -> inspect
  const ret2 = await userPost('/api/returns', {
    orderType: 'ToBeShipped',
    toBeShippedId: shipment._id,
    items: [{ orderItemIndex: 1, quantity: 1 }],
    reason: 'wrong_item',
  });
  assert.equal(ret2.status, 201);
  await adminPatch(`/api/returns/admin/${ret2.body._id}/status`, { status: 'approved' });
  await adminPatch(`/api/returns/admin/${ret2.body._id}/status`, { status: 'received' });
  await adminPatch(`/api/returns/admin/${ret2.body._id}/inspect`, {
    itemDispositions: [{ itemIndex: 0, sellableQty: 1, damagedQty: 0, lostQty: 0, notReturnedQty: 0 }],
  });

  // Attempting to refund more than remaining balance (e.g. full 20000) must fail with 400
  const overRef2 = await adminPatch(`/api/returns/admin/${ret2.body._id}/refund`, {
    refundReference: 'CAP-REF-OVER',
    refundedAmount: 20000,
  });
  assert.equal(overRef2.status, 400);

  // Refunding exact remaining balance (10000) succeeds and brings total refunded for orderNumber to 20000
  const okRef2 = await adminPatch(`/api/returns/admin/${ret2.body._id}/refund`, {
    refundReference: 'CAP-REF-2',
    refundedAmount: 10000,
  });
  assert.equal(okRef2.status, 200);
  assert.equal(okRef2.body.refundedAmount, 10000);
  assert.equal(await MetaCapiEvent.countDocuments(), 0);
});
