import mongoose from 'mongoose';
import InventoryMovement from '../models/InventoryMovement.js';
import PriceHistory from '../models/PriceHistory.js';

const conflict = (message) => Object.assign(new Error(message), { statusCode: 409 });

const text = (value, max = 500) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const numOrNull = (value) => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

export const stockOf = (product, variation) => Number(variation ? variation.stock : product?.stock) || 0;

export const systemActor = () => ({ type: 'system' });
export const adminActor = (adminId) => (adminId ? { type: 'admin', id: adminId } : { type: 'system' });

/**
 * Appends one immutable inventory movement inside the caller's transaction.
 * A duplicate idempotencyKey aborts the surrounding transaction so stock and ledger never diverge.
 * Zero-change movements are skipped. Never invents history: callers pass the real before/after quantities.
 */
export async function recordInventoryMovement(
  { product, variation = null, previousQuantity, resultingQuantity, movementType, reason = '', notes = '', reference = {}, actor = systemActor(), idempotencyKey },
  session
) {
  const prev = Number(previousQuantity);
  const next = Number(resultingQuantity);
  if (!Number.isFinite(prev) || !Number.isFinite(next)) throw new Error('Inventory movement requires numeric quantities.');
  const change = next - prev;
  if (change === 0) return null;
  if (!idempotencyKey) throw new Error('Inventory movement requires an idempotency key.');
  if (mongoose.connection.readyState !== 1) {
    if (process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT)) return null;
    throw new Error('Database connection is required to record inventory movement.');
  }
  try {
    const [row] = await InventoryMovement.create(
      [{
        product: product._id,
        productCode: product.productCode || '',
        productName: text(product.name, 200),
        ...(variation?._id ? { variationId: variation._id } : {}),
        variationSku: variation?.sku || '',
        variationKey: variation?.variationKey || '',
        previousQuantity: prev,
        quantityChange: change,
        resultingQuantity: next,
        movementType,
        reason: text(reason),
        notes: text(notes),
        reference: {
          type: reference.type || 'System',
          ...(reference.id ? { id: reference.id } : {}),
          number: reference.number || '',
          ...(Number.isInteger(reference.itemIndex) ? { itemIndex: reference.itemIndex } : {}),
        },
        actor: { type: actor.type || 'system', ...(actor.id ? { id: actor.id } : {}) },
        idempotencyKey,
      }],
      { session }
    );
    return row;
  } catch (err) {
    if (err?.code === 11000) throw conflict('Duplicate inventory movement prevented; the operation was not applied.');
    throw err;
  }
}

export const movementKey = (type, refType, refId, product, variation, itemIndex) =>
  [type, refType, String(refId), String(product._id), variation?._id ? String(variation._id) : 'base', itemIndex ?? 0].join(':');

// ---------- Price history ----------

const productEffective = (price, discount) => numOrNull(discount) ?? numOrNull(price);
const variationEffective = (variation, product) =>
  numOrNull(variation?.discountPrice) ?? numOrNull(variation?.price) ?? productEffective(product?.price, product?.discountPrice);

/** Plain snapshot of the price fields, taken BEFORE mutating a product document. */
export function snapshotPrices(product) {
  return {
    price: numOrNull(product?.price),
    discountPrice: numOrNull(product?.discountPrice),
    variations: (product?.variations || []).map((v) => ({
      id: String(v._id),
      price: numOrNull(v.price),
      discountPrice: numOrNull(v.discountPrice),
      effective: null,
    })),
    base: { price: numOrNull(product?.price), discountPrice: numOrNull(product?.discountPrice) },
  };
}

/** Pure diff. Returns only genuine changes; unchanged prices produce no entries. */
export function diffPrices(before, afterProduct, { isCreate = false } = {}) {
  const entries = [];
  const afterPrice = numOrNull(afterProduct.price);
  const afterDiscount = numOrNull(afterProduct.discountPrice);
  const beforeProduct = { price: before?.price ?? null, discountPrice: before?.discountPrice ?? null };

  if (isCreate || beforeProduct.price !== afterPrice || beforeProduct.discountPrice !== afterDiscount) {
    entries.push({
      scope: 'product',
      previousPrice: isCreate ? null : beforeProduct.price,
      newPrice: afterPrice,
      previousDiscountPrice: isCreate ? null : beforeProduct.discountPrice,
      newDiscountPrice: afterDiscount,
      previousEffectivePrice: isCreate ? null : productEffective(beforeProduct.price, beforeProduct.discountPrice),
      newEffectivePrice: productEffective(afterPrice, afterDiscount),
    });
  }

  const beforeVars = new Map((before?.variations || []).map((v) => [v.id, v]));
  for (const v of afterProduct.variations || []) {
    const prior = isCreate ? undefined : beforeVars.get(String(v._id));
    const newVarPrice = numOrNull(v.price);
    const newVarDiscount = numOrNull(v.discountPrice);
    const hasExplicit = newVarPrice !== null || newVarDiscount !== null;
    if (!prior) {
      if (!hasExplicit && !isCreate) continue;
      if (!hasExplicit) continue;
      entries.push({
        scope: 'variation',
        variation: v,
        previousPrice: null,
        newPrice: newVarPrice,
        previousDiscountPrice: null,
        newDiscountPrice: newVarDiscount,
        previousEffectivePrice: null,
        newEffectivePrice: variationEffective(v, afterProduct),
      });
      continue;
    }
    if (prior.price === newVarPrice && prior.discountPrice === newVarDiscount) continue;
    entries.push({
      scope: 'variation',
      variation: v,
      previousPrice: prior.price,
      newPrice: newVarPrice,
      previousDiscountPrice: prior.discountPrice,
      newDiscountPrice: newVarDiscount,
      previousEffectivePrice:
        numOrNull(prior.discountPrice) ?? prior.price ?? productEffective(before?.base?.price, before?.base?.discountPrice),
      newEffectivePrice: variationEffective(v, afterProduct),
    });
  }
  return entries;
}

/** Persist diff entries in the caller's transaction. `revision` must be the product's saved priceRevision. */
export async function insertPriceHistory(entries, { product, source, actorId, reason = '', revision }, session) {
  if (!entries.length) return [];
  if (mongoose.connection.readyState !== 1) {
    if (process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT)) return [];
    throw new Error('Database connection is required to record price history.');
  }
  if (mongoose.connection.readyState !== 1) return [];
  const docs = entries.map((e) => ({
    product: product._id,
    productCode: product.productCode || '',
    productName: text(product.name, 200),
    ...(e.variation?._id ? { variationId: e.variation._id } : {}),
    variationSku: e.variation?.sku || '',
    variationKey: e.variation?.variationKey || '',
    scope: e.scope,
    changeSource: source,
    previousPrice: e.previousPrice,
    newPrice: e.newPrice,
    previousDiscountPrice: e.previousDiscountPrice,
    newDiscountPrice: e.newDiscountPrice,
    previousEffectivePrice: e.previousEffectivePrice,
    newEffectivePrice: e.newEffectivePrice,
    reason: text(reason),
    ...(actorId ? { changedBy: actorId } : {}),
    priceRevision: revision,
    idempotencyKey: `price:${product._id}:${e.scope}:${e.variation?._id || 'base'}:rev${revision}`,
  }));
  try {
    return await PriceHistory.create(docs, { session, ordered: true });
  } catch (err) {
    if (err?.code === 11000) throw conflict('Duplicate price history entry prevented; the operation was not applied.');
    throw err;
  }
}
