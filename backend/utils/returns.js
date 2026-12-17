import { attributesObject, badRequest, sameAttributes } from './productSelection.js';
import { buildCanonicalVariationKey } from './productCodes.js';

export const RETURN_WINDOW_DAYS = 14;
export const RETURN_WINDOW_MS = RETURN_WINDOW_DAYS * 24 * 60 * 60 * 1000;

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

function extractSelectedVariation(original, productDoc = null) {
  const rawVar = original?.selectedVariation;
  const attrs = attributesObject(rawVar?.attributes);
  const hasAttrs = Object.keys(attrs).length > 0;
  let variationKey = original?.variationKey || rawVar?.variationKey || undefined;
  if (!variationKey && hasAttrs) {
    try {
      variationKey = buildCanonicalVariationKey(attrs);
    } catch {
      variationKey = undefined;
    }
  }
  let sku = original?.variationSku || rawVar?.sku || undefined;
  let price = Number.isFinite(rawVar?.price) ? Number(rawVar.price) : undefined;
  let discountPrice = Number.isFinite(rawVar?.discountPrice) ? Number(rawVar.discountPrice) : undefined;

  const prodSource = productDoc || (original?.product && typeof original.product === 'object' ? original.product : null);
  const productVars = Array.isArray(prodSource?.variations) ? prodSource.variations : [];
  if (productVars.length && (hasAttrs || variationKey || sku)) {
    const matchedVar = productVars.find((v) => {
      if (variationKey && v.variationKey === variationKey) return true;
      if (hasAttrs && sameAttributes(v.attributes, attrs)) return true;
      return Boolean(sku && v.sku && v.sku === sku);
    });
    if (matchedVar) {
      if (!sku && matchedVar.sku) sku = matchedVar.sku;
      if (!variationKey && matchedVar.variationKey) variationKey = matchedVar.variationKey;
      if (price === undefined && Number.isFinite(matchedVar.price)) price = Number(matchedVar.price);
      if (discountPrice === undefined && Number.isFinite(matchedVar.discountPrice)) {
        discountPrice = Number(matchedVar.discountPrice);
      }
    }
  }

  if (!hasAttrs && !variationKey && !sku) return undefined;
  return {
    ...(hasAttrs ? { attributes: attrs } : {}),
    ...(variationKey ? { variationKey } : {}),
    ...(sku ? { sku } : {}),
    ...(price !== undefined ? { price } : {}),
    ...(discountPrice !== undefined ? { discountPrice } : {}),
  };
}

export function validateReturnItems(orderItems, items, previous = [], productMap = null) {
  if (!Array.isArray(items) || !items.length || items.length > orderItems.length) {
    throw badRequest('Select valid items to return.');
  }

  const used = new Map();
  for (const prior of previous) {
    if (!prior || prior.status === 'rejected') continue;
    for (const item of prior.items || []) {
      if (!Number.isInteger(item.orderItemIndex)) {
        throw badRequest('A previous return requires staff review before another return.');
      }
      used.set(item.orderItemIndex, (used.get(item.orderItemIndex) || 0) + item.quantity);
    }
  }

  const seen = new Set();
  return items.map((item) => {
    const idx = item?.orderItemIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= orderItems.length || seen.has(idx)) {
      throw badRequest('Invalid or duplicate order item.');
    }
    seen.add(idx);
    const original = orderItems[idx];
    const remaining = (Number(original.quantity) || 0) - (used.get(idx) || 0);
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > remaining) {
      throw badRequest('Return quantity exceeds remaining purchased quantity.');
    }
    const rawProductId = original.product?._id || original.product;
    const productDoc =
      productMap?.get(String(rawProductId)) ||
      (original.product && typeof original.product === 'object' && original.product.name ? original.product : null);
    const selectedVariation = extractSelectedVariation(original, productDoc);
    const productCode = original.productCode || productDoc?.productCode;
    return {
      orderItemIndex: idx,
      product: rawProductId,
      ...(productCode ? { productCode } : {}),
      name: original.name || productDoc?.name || 'Product',
      image: original.image || productDoc?.images?.[0] || '',
      quantity: item.quantity,
      price: Number(original.price) || 0,
      ...(selectedVariation ? { selectedVariation } : {}),
    };
  });
}

export function computeReturnRefundAmount(order, returnItems = []) {
  if (!order) return 0;
  const orderTotal = roundMoney(Number(order.totalPrice) || 0);
  if (orderTotal <= 0) return 0;

  const grossReturnSubtotal = roundMoney(
    (returnItems || []).reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0)
  );
  if (grossReturnSubtotal <= 0) return 0;

  const orderItems = Array.isArray(order.orderItems) ? order.orderItems : [];
  const grossOrderSubtotal = roundMoney(
    orderItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0)
  );
  if (grossOrderSubtotal <= 0) {
    return roundMoney(Math.min(grossReturnSubtotal, orderTotal));
  }

  // If the order had discounts applied (totalPrice < items subtotal), prorate returned unit value conservatively.
  if (orderTotal < grossOrderSubtotal) {
    const prorated = roundMoney((grossReturnSubtotal * orderTotal) / grossOrderSubtotal);
    return roundMoney(Math.min(prorated, orderTotal));
  }
  return roundMoney(Math.min(grossReturnSubtotal, orderTotal));
}

export function isWithinReturnWindow(order, now = new Date()) {
  const anchorRaw = order?.deliveredAt || order?.updatedAt || order?.placedAt || order?.createdAt;
  if (!anchorRaw) {
    return { eligible: false, anchorDate: null, deadline: null };
  }
  const anchorDate = new Date(anchorRaw);
  if (Number.isNaN(anchorDate.getTime())) {
    return { eligible: false, anchorDate: null, deadline: null };
  }
  const deadline = new Date(anchorDate.getTime() + RETURN_WINDOW_MS);
  const current = now instanceof Date ? now : new Date(now);
  return {
    eligible: current.getTime() <= deadline.getTime(),
    anchorDate,
    deadline,
  };
}

export function serializeReturnForResponse(rawDoc, { forCustomer = false } = {}) {
  if (!rawDoc || typeof rawDoc !== 'object') return rawDoc;
  const doc = typeof rawDoc.toObject === 'function' ? rawDoc.toObject({ flattenMaps: true }) : { ...rawDoc };

  if (Array.isArray(doc.items)) {
    doc.items = doc.items.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const cleanItem = { ...item };
      if (cleanItem.selectedVariation && typeof cleanItem.selectedVariation === 'object') {
        const cleanVar = { ...cleanItem.selectedVariation };
        if (cleanVar.attributes) {
          cleanVar.attributes = attributesObject(cleanVar.attributes);
        }
        cleanItem.selectedVariation = cleanVar;
      }
      if (forCustomer && cleanItem.inspection && typeof cleanItem.inspection === 'object') {
        const {
          manualReconciliationRequired,
          manualReconciliationReason,
          notes,
          ...safeInspection
        } = cleanItem.inspection;
        cleanItem.inspection = safeInspection;
      }
      return cleanItem;
    });
  }

  if (forCustomer) {
    delete doc.adminNotes;
    delete doc.inspectionNotes;
    delete doc.refundReference;
    delete doc.refundNotes;
    delete doc.refundedBy;
    delete doc.inspectedBy;
    delete doc.restockedBy;
    delete doc.approvedBy;
    delete doc.rejectedBy;
    delete doc.manualReconciliationRequired;
    delete doc.manualReconciliationReason;
    delete doc.lostRefundAuthorized;
    delete doc.lostRefundAuthorizedBy;
    delete doc.lostRefundAuthorizedAt;
    delete doc.lostRefundAuthorizationReason;
  }

  return doc;
}

export function stripAdminReturnAuditFields(rawDoc) {
  return serializeReturnForResponse(rawDoc, { forCustomer: true });
}
