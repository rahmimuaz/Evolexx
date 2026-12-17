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

const roundCents = (value) => Math.round((Number(value) || 0) * 100) / 100;

/**
 * Authoritative verified collected funds for an online Order / ToBeShipped pair.
 * Payment status alone never authorizes a refund above actual collected funds (e.g. collectedAmount: 0 or partial).
 */
export const resolveVerifiedCollectedAmount = (doc, siblingDoc = null) => {
  const hasPaidState = (d) =>
    Boolean(d && (d.isPaid === true || d.paymentStatus === 'completed' || d.paymentStatus === 'paid'));
  if (!hasPaidState(doc) && !hasPaidState(siblingDoc)) return 0;

  const totalPrice = Math.max(0, roundCents(doc?.totalPrice ?? siblingDoc?.totalPrice ?? 0));
  if (totalPrice <= 0) return 0;

  const explicitRaw =
    doc?.collectedAmount ??
    doc?.paidAmount ??
    siblingDoc?.collectedAmount ??
    siblingDoc?.paidAmount;
  if (explicitRaw !== undefined && explicitRaw !== null && explicitRaw !== '') {
    const parsed = Number(explicitRaw);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return roundCents(Math.min(totalPrice, parsed));
  }
  return totalPrice;
};

/**
 * Deterministically locks any matching Order first, then ToBeShipped second inside `session`,
 * and returns authoritative collected funds and already-issued refunds across all three collections.
 */
export async function lockAndSummarizeOrderRefundState({
  OrderModel,
  ToBeShippedModel,
  ReturnRequestModel,
  orderId = null,
  toBeShippedId = null,
  orderNumber = null,
  excludeReturnId = null,
  session,
}) {
  let resolvedNumber = orderNumber || null;
  let candidateOrderId = orderId || null;

  if (!resolvedNumber && toBeShippedId && ToBeShippedModel) {
    const probe = await ToBeShippedModel.findById(toBeShippedId)
      .select('orderId orderNumber')
      .session(session)
      .lean();
    if (probe) {
      resolvedNumber = probe.orderNumber || null;
      candidateOrderId = candidateOrderId || probe.orderId || null;
    }
  }
  if (!resolvedNumber && candidateOrderId && OrderModel) {
    const probe = await OrderModel.findById(candidateOrderId)
      .select('orderNumber')
      .session(session)
      .lean();
    if (probe) resolvedNumber = probe.orderNumber || null;
  }

  let orderDoc = null;
  if (OrderModel && (candidateOrderId || resolvedNumber)) {
    const orderOr = [];
    if (candidateOrderId) orderOr.push({ _id: candidateOrderId });
    if (resolvedNumber) orderOr.push({ orderNumber: resolvedNumber });
    orderDoc = await OrderModel.findOneAndUpdate(
      orderOr.length === 1 ? orderOr[0] : { $or: orderOr },
      { $inc: { securityRevision: 1 } },
      { session, returnDocument: 'after' }
    );
    if (orderDoc && !resolvedNumber) resolvedNumber = orderDoc.orderNumber || null;
  }

  let shipmentDoc = null;
  if (ToBeShippedModel && (toBeShippedId || resolvedNumber || orderDoc?._id || candidateOrderId)) {
    const shipOr = [];
    if (toBeShippedId) shipOr.push({ _id: toBeShippedId });
    if (resolvedNumber) shipOr.push({ orderNumber: resolvedNumber });
    const linkOrderId = orderDoc?._id || candidateOrderId;
    if (linkOrderId) shipOr.push({ orderId: linkOrderId });
    shipmentDoc = await ToBeShippedModel.findOneAndUpdate(
      shipOr.length === 1 ? shipOr[0] : { $or: shipOr },
      { $inc: { securityRevision: 1 } },
      { session, returnDocument: 'after' }
    );
    if (shipmentDoc && !resolvedNumber) resolvedNumber = shipmentDoc.orderNumber || null;
  }

  // If shipment revealed a legacy parent Order that was not locked yet, lock it now.
  if (!orderDoc && OrderModel && (shipmentDoc?.orderId || resolvedNumber)) {
    const lateOr = [];
    if (shipmentDoc?.orderId) lateOr.push({ _id: shipmentDoc.orderId });
    if (resolvedNumber) lateOr.push({ orderNumber: resolvedNumber });
    orderDoc = await OrderModel.findOneAndUpdate(
      lateOr.length === 1 ? lateOr[0] : { $or: lateOr },
      { $inc: { securityRevision: 1 } },
      { session, returnDocument: 'after' }
    );
  }

  const primaryDoc = shipmentDoc || orderDoc || null;
  const secondaryDoc = shipmentDoc ? orderDoc : null;
  const verifiedCollected = resolveVerifiedCollectedAmount(primaryDoc, secondaryDoc);

  const orderDirectRefund =
    orderDoc?.refundStatus === 'issued' ? Math.max(0, Number(orderDoc.refundedAmount) || 0) : 0;
  const shipmentDirectRefund =
    shipmentDoc?.refundStatus === 'issued' ? Math.max(0, Number(shipmentDoc.refundedAmount) || 0) : 0;
  const directRefunded = roundCents(orderDirectRefund + shipmentDirectRefund);

  let returnsRefunded = 0;
  if (ReturnRequestModel && resolvedNumber) {
    const refundedReturns = await ReturnRequestModel.find({
      orderNumber: resolvedNumber,
      ...(excludeReturnId ? { _id: { $ne: excludeReturnId } } : {}),
      $or: [{ refundStatus: 'issued' }, { status: 'refunded' }],
    })
      .select('refundedAmount totalRefundAmount')
      .session(session)
      .lean();
    returnsRefunded = roundCents(
      refundedReturns.reduce((sum, r) => sum + (Number(r.refundedAmount || r.totalRefundAmount) || 0), 0)
    );
  }

  const alreadyRefundedTotal = roundCents(directRefunded + returnsRefunded);
  const remainingRefundable = Math.max(0, roundCents(verifiedCollected - alreadyRefundedTotal));

  return {
    orderNumber: resolvedNumber,
    orderDoc,
    shipmentDoc,
    primaryDoc,
    verifiedCollected,
    directRefunded,
    returnsRefunded,
    alreadyRefundedTotal,
    remainingRefundable,
  };
}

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
    orderNumber: { $in: numbersNeedingRefund },
    $or: [{ refundStatus: 'issued' }, { status: 'refunded' }],
  })
    .select('orderNumber refundedAmount totalRefundAmount')
    .lean();

  const returnedByNumber = new Map();
  for (const row of returnedRows) {
    if (!row?.orderNumber) continue;
    returnedByNumber.set(
      row.orderNumber,
      Math.round(((returnedByNumber.get(row.orderNumber) || 0) + (Number(row.refundedAmount || row.totalRefundAmount) || 0)) * 100) / 100
    );
  }

  return items.map((doc) => {
    if (!(doc?.refundRequired && doc?.refundStatus !== 'issued')) return doc;
    const returned = returnedByNumber.get(doc.orderNumber) || 0;
    const verifiedCollected = resolveVerifiedCollectedAmount(doc);
    const remaining = Math.max(0, Math.round((verifiedCollected - returned) * 100) / 100);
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
