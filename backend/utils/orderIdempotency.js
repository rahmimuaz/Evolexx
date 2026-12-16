import { createHash, randomBytes } from 'node:crypto';
import OrderIdempotency from '../models/OrderIdempotency.js';
import { badRequest } from './productSelection.js';

export const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const STALE_LOCK_MS = 60 * 1000;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export function parseIdempotencyKey(req) {
  const raw =
    typeof req?.get === 'function'
      ? req.get('Idempotency-Key')
      : req?.headers?.['idempotency-key'] ?? req?.headers?.['Idempotency-Key'];

  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw badRequest('Invalid Idempotency-Key header.');
  }

  const trimmed = raw.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw badRequest('Invalid Idempotency-Key header.');
  }
  return trimmed;
}

export function canonicalizeAttributes(attributes) {
  if (!attributes) return [];
  const entries =
    attributes instanceof Map
      ? Array.from(attributes.entries())
      : typeof attributes === 'object'
        ? Object.entries(attributes)
        : [];
  return entries
    .map(([key, value]) => [String(key).trim(), String(value ?? '').trim()])
    .filter(([key]) => key.length > 0)
    .sort(([aKey, aVal], [bKey, bVal]) =>
      aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey)
    );
}

function canonicalizeItems(items = []) {
  return (Array.isArray(items) ? items : []).map(item => ({
    product: String(item?.product?._id || item?.product || '').trim(),
    quantity: Number(item?.quantity),
    attributes: canonicalizeAttributes(item?.selectedVariation?.attributes),
  }));
}

function canonicalizeAddress(shippingAddress = {}) {
  return {
    fullName: String(shippingAddress.fullName || '').trim(),
    email: String(shippingAddress.email || '').trim().toLowerCase(),
    address: String(shippingAddress.address || '').trim(),
    city: String(shippingAddress.city || '').trim(),
    postalCode: String(shippingAddress.postalCode || '').trim(),
    phone: String(shippingAddress.phone || '').trim(),
  };
}

export function computeOrderBaseHash({ shippingAddress, paymentMethod, bankTransferProof }) {
  const payload = {
    shippingAddress: canonicalizeAddress(shippingAddress),
    paymentMethod: String(paymentMethod || '').trim(),
    bankTransferProof:
      paymentMethod === 'bank_transfer' && bankTransferProof
        ? String(bankTransferProof).trim()
        : null,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function computeOrderRequestHash({
  shippingAddress,
  paymentMethod,
  bankTransferProof,
  items,
}) {
  const payload = {
    shippingAddress: canonicalizeAddress(shippingAddress),
    paymentMethod: String(paymentMethod || '').trim(),
    bankTransferProof:
      paymentMethod === 'bank_transfer' && bankTransferProof
        ? String(bankTransferProof).trim()
        : null,
    items: canonicalizeItems(items),
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function generateClaimToken() {
  return randomBytes(16).toString('hex');
}

export function isUncertainCommitError(error) {
  if (!error) return false;
  if (typeof error.hasErrorLabel === 'function' && error.hasErrorLabel('UnknownTransactionCommitResult')) {
    return true;
  }
  if (Array.isArray(error.errorLabels) && error.errorLabels.includes('UnknownTransactionCommitResult')) {
    return true;
  }
  return error.codeName === 'UnknownTransactionCommitResult';
}

export function hasUniqueUserKeyIndex(indexes) {
  return (
    Array.isArray(indexes) &&
    indexes.some(
      idx =>
        idx?.unique === true &&
        idx?.key?.user === 1 &&
        idx?.key?.key === 1 &&
        Object.keys(idx.key).length === 2
    )
  );
}

export function createIdempotencyIndexVerifier(model = OrderIdempotency) {
  let verified = false;
  let inFlight = null;

  const ensureIndex = async () => {
    if (verified) return true;
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        if (typeof model?.collection?.indexes !== 'function') return false;
        let indexes = await model.collection.indexes();
        if (hasUniqueUserKeyIndex(indexes)) {
          verified = true;
          return true;
        }
        if (typeof model.syncIndexes === 'function') {
          await model.syncIndexes();
          indexes = await model.collection.indexes();
          if (hasUniqueUserKeyIndex(indexes)) {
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

export const ensureOrderIdempotencyIndex = createIdempotencyIndexVerifier(OrderIdempotency);

export function resetIdempotencyIndexVerification() {
  ensureOrderIdempotencyIndex.reset();
}
