let toBeShippedOrderIdIndexVerified = false;

const ADMIN_ORDER_AUDIT_FIELDS = Object.freeze([
  'paymentConfirmedBy',
  'paymentReference',
  'paymentNotes',
  'cancelledBy',
  'restockedBy',
  'restockNotes',
  'restockDisposition',
  'restockResolved',
  'manualReconciliationRequired',
  'manualReconciliationReason',
  'verificationOverdue',
  'verificationOverdueAt',
  'securityRevision',
  'stockRestored',
  'refundedBy',
  'refundReference',
  'refundNotes',
]);

/**
 * Controls strict pre-acceptance and pre-dispatch Bank Transfer payment verification.
 * Defaults to false so current admin builds without payment verification UI keep working until Phase 0B-2 deploys.
 */
export const isBankTransferVerificationRequired = () =>
  String(process.env.REQUIRE_VERIFIED_BANK_TRANSFER_PAYMENT || '').toLowerCase() === 'true';

/**
 * Controls post-acceptance cancellation, failed_delivery, restock, and refund recording routes.
 * Defaults to false until Phase 0B-2 Admin UI and storefront support are ready.
 */
export const isExtendedFulfillmentEnabled = () =>
  String(process.env.FULFILLMENT_EXTENDED_ACTIONS_ENABLED || '').toLowerCase() === 'true';

/**
 * Authoritative runtime capability summary exposed to authenticated admin sessions.
 */
export const getFulfillmentCapabilities = () => ({
  requireVerifiedBankTransferPayment: isBankTransferVerificationRequired(),
  extendedFulfillmentEnabled: isExtendedFulfillmentEnabled(),
  partialRefundsSupported: false,
});

/**
 * Computes and validates the exact full remaining refundable balance for an order/shipment.
 */
export const resolveFullRemainingRefundAmount = (totalPrice, refundedViaReturnsTotal, requestedRaw) => {
  const maxRemaining = Math.max(
    0,
    Math.round(((Number(totalPrice) || 0) - (Number(refundedViaReturnsTotal) || 0)) * 100) / 100
  );
  if (maxRemaining <= 0) {
    const err = new Error('Full collected amount has already been refunded.');
    err.statusCode = 400;
    throw err;
  }
  if (requestedRaw !== undefined && requestedRaw !== null && requestedRaw !== '') {
    const requested = Number(requestedRaw);
    if (!Number.isFinite(requested) || requested <= 0) {
      const err = new Error(`Refund amount must equal LKR ${maxRemaining}.`);
      err.statusCode = 400;
      throw err;
    }
    const rounded = Math.round(requested * 100) / 100;
    if (rounded > maxRemaining + 0.009) {
      const err = new Error(`Refund amount cannot exceed remaining refundable balance of LKR ${maxRemaining}.`);
      err.statusCode = 400;
      throw err;
    }
    if (Math.abs(rounded - maxRemaining) > 0.009) {
      const err = new Error(
        `Partial refunds are not supported for cancelled or failed orders; refund amount must equal the full remaining refundable balance of LKR ${maxRemaining}.`
      );
      err.statusCode = 400;
      throw err;
    }
  }
  return maxRemaining;
};

/**
 * Attaches remainingRefundableAmount onto admin list items that require a verified refund.
 */
export async function attachRemainingRefundableAmounts(items, ReturnRequestModel) {
  if (!Array.isArray(items) || items.length === 0) return items;
  const numbersNeedingRefund = items
    .filter((doc) => doc?.refundRequired && doc?.refundStatus !== 'issued' && doc?.orderNumber)
    .map((doc) => doc.orderNumber);
  if (numbersNeedingRefund.length === 0) return items;

  const returnedRows = await ReturnRequestModel.find({
    status: 'refunded',
    orderNumber: { $in: numbersNeedingRefund },
  })
    .select('orderNumber totalRefundAmount')
    .lean();

  const returnedByNumber = new Map();
  for (const row of returnedRows) {
    if (!row?.orderNumber) continue;
    returnedByNumber.set(
      row.orderNumber,
      Math.round(((returnedByNumber.get(row.orderNumber) || 0) + (Number(row.totalRefundAmount) || 0)) * 100) / 100
    );
  }

  return items.map((doc) => {
    if (!(doc?.refundRequired && doc?.refundStatus !== 'issued')) return doc;
    const returned = returnedByNumber.get(doc.orderNumber) || 0;
    const remaining = Math.max(0, Math.round(((Number(doc.totalPrice) || 0) - returned) * 100) / 100);
    return { ...doc, remainingRefundableAmount: remaining };
  });
}

export const resetToBeShippedOrderIdIndexCache = () => {
  toBeShippedOrderIdIndexVerified = false;
};

/**
 * Confirms the unique sparse ToBeShipped.orderId index exists before accepting orders concurrently.
 */
export async function ensureToBeShippedOrderIdIndex(ToBeShippedModel) {
  if (toBeShippedOrderIdIndexVerified) return true;
  if (!ToBeShippedModel?.collection || typeof ToBeShippedModel.collection.indexes !== 'function') {
    return true;
  }

  const hasOrderIdUniqueIndex = (indexes) =>
    Array.isArray(indexes) &&
    indexes.some((idx) => {
      if (!idx?.unique || !idx?.key) return false;
      const keys = Object.keys(idx.key);
      return keys.length === 1 && keys[0] === 'orderId' && idx.key.orderId === 1;
    });

  try {
    let indexes = await ToBeShippedModel.collection.indexes();
    if (!hasOrderIdUniqueIndex(indexes) && typeof ToBeShippedModel.createIndexes === 'function') {
      await ToBeShippedModel.createIndexes();
      indexes = await ToBeShippedModel.collection.indexes();
    }
    if (hasOrderIdUniqueIndex(indexes)) {
      toBeShippedOrderIdIndexVerified = true;
      return true;
    }
  } catch {
    // Fall through to fail-closed 503 error below.
  }

  const error = new Error('Shipment uniqueness index is not ready. Please retry shortly.');
  error.statusCode = 503;
  throw error;
}

/**
 * Removes internal admin/audit fields from customer-facing order and shipment payloads.
 */
export const stripAdminOrderAuditFields = (doc) => {
  if (!doc || typeof doc !== 'object') return doc;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  for (const field of ADMIN_ORDER_AUDIT_FIELDS) {
    delete plain[field];
  }
  return plain;
};
