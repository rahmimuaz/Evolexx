import { createHash } from 'node:crypto';
import LocalSaleIdempotency from '../models/LocalSaleIdempotency.js';
import {
  IDEMPOTENCY_TTL_MS,
  STALE_LOCK_MS,
  parseIdempotencyKey,
  canonicalizeAttributes,
  generateClaimToken,
  isUncertainCommitError,
} from './orderIdempotency.js';

export {
  IDEMPOTENCY_TTL_MS,
  STALE_LOCK_MS,
  parseIdempotencyKey,
  generateClaimToken,
  isUncertainCommitError,
};

function canonicalizeSaleItems(items = []) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    product: String(item?.product?._id || item?.product || '').trim(),
    quantity: Number(item?.quantity),
    unitPrice: Math.round((Number(item?.unitPrice) || 0) * 100) / 100,
    attributes: canonicalizeAttributes(item?.selectedVariation?.attributes),
  }));
}

export function computeLocalSaleRequestHash({
  customerName,
  customerPhone,
  customerEmail = '',
  customerAddress = '',
  paymentMethod = 'cash',
  paymentStatus = 'paid',
  collectedAmount = null,
  notes = '',
  tax = 0,
  discount = 0,
  items = [],
}) {
  const normalizedCollected =
    collectedAmount === undefined || collectedAmount === null || collectedAmount === ''
      ? null
      : Math.round(Number(collectedAmount) * 100) / 100;
  const payload = {
    customerName: String(customerName || '').trim(),
    customerPhone: String(customerPhone || '').trim(),
    customerEmail: String(customerEmail || '').trim().toLowerCase(),
    customerAddress: String(customerAddress || '').trim(),
    paymentMethod: String(paymentMethod || 'cash').trim(),
    paymentStatus: String(paymentStatus || 'paid').trim().toLowerCase(),
    collectedAmount: normalizedCollected,
    notes: String(notes || '').trim(),
    tax: Math.round((Number(tax) || 0) * 100) / 100,
    discount: Math.round((Number(discount) || 0) * 100) / 100,
    items: canonicalizeSaleItems(items),
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function hasUniqueAdminKeyIndex(indexes) {
  return (
    Array.isArray(indexes) &&
    indexes.some(
      (idx) =>
        idx?.unique === true &&
        idx?.key?.admin === 1 &&
        idx?.key?.key === 1 &&
        Object.keys(idx.key).length === 2
    )
  );
}

export function createLocalSaleIdempotencyIndexVerifier(model = LocalSaleIdempotency) {
  let verified = false;
  let inFlight = null;

  const ensureIndex = async () => {
    if (verified) return true;
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        if (typeof model?.collection?.indexes !== 'function') return false;
        let indexes = await model.collection.indexes();
        if (hasUniqueAdminKeyIndex(indexes)) {
          verified = true;
          return true;
        }
        if (typeof model.syncIndexes === 'function') {
          await model.syncIndexes();
          indexes = await model.collection.indexes();
          if (hasUniqueAdminKeyIndex(indexes)) {
            verified = true;
            return true;
          }
        }
        return false;
      } catch {
        return false;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  };

  ensureIndex.reset = () => {
    verified = false;
    inFlight = null;
  };

  return ensureIndex;
}
