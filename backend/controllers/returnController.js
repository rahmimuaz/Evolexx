import mongoose from 'mongoose';
import asyncHandler from 'express-async-handler';
import ReturnRequest, { RETURN_REQUEST_STATUSES } from '../models/ReturnRequest.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import Product from '../models/Product.js';
import { invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';
import { adminActor, movementKey, recordInventoryMovement, stockOf } from '../services/inventoryMovements.js';
import {
  lockAndSummarizeOrderRefundState,
  resolveFullRemainingRefundAmount,
  resolveVerifiedCollectedAmount,
} from '../utils/fulfillmentConfig.js';
import {
  badRequest,
  computeActiveVariationStock,
  sameAttributes,
} from '../utils/productSelection.js';
import {
  computeReturnRefundAmount,
  isWithinReturnWindow,
  serializeReturnForResponse,
  stripAdminReturnAuditFields,
  validateReturnItems,
} from '../utils/returns.js';
import { text } from '../utils/validation.js';

const RETURN_REASONS = Object.freeze([
  'defective',
  'wrong_item',
  'changed_mind',
  'not_as_described',
  'other',
]);

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const conflict = (message) => httpError(409, message);
const notFound = (message) => httpError(404, message);
const forbidden = (message) => httpError(403, message);
const manualReconciliationError = (message) =>
  httpError(409, message, { manualReconciliation: true });

const optionalText = (value, name, max = 500) => {
  if (value === undefined || value === null || value === '') return undefined;
  return text(value, name, max);
};

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

const hasAttributesObject = (attributes) => {
  if (!attributes) return false;
  if (attributes instanceof Map) return attributes.size > 0;
  return typeof attributes === 'object' && Object.keys(attributes).length > 0;
};

const isOrderPaid = (order) =>
  Boolean(order && (order.isPaid === true || order.paymentStatus === 'completed' || order.paymentStatus === 'paid'));

async function lockParentOrderByNumber(orderNumber, session, preferredOrder = null) {
  let locked = await ToBeShipped.findOneAndUpdate(
    { orderNumber },
    { $inc: { securityRevision: 1 } },
    { session, returnDocument: 'after' }
  );
  if (locked) return locked;
  locked = await Order.findOneAndUpdate(
    { orderNumber },
    { $inc: { securityRevision: 1 } },
    { session, returnDocument: 'after' }
  );
  if (locked) return locked;
  if (preferredOrder?.orderType === 'ToBeShipped' && preferredOrder.toBeShippedId) {
    return ToBeShipped.findOneAndUpdate(
      { _id: preferredOrder.toBeShippedId },
      { $inc: { securityRevision: 1 } },
      { session, returnDocument: 'after' }
    );
  }
  if (preferredOrder?.orderType === 'Order' && preferredOrder.orderId) {
    return Order.findOneAndUpdate(
      { _id: preferredOrder.orderId },
      { $inc: { securityRevision: 1 } },
      { session, returnDocument: 'after' }
    );
  }
  return null;
}

async function restoreReturnItemUnits(retItem, sellableQty, session, ctx = {}) {
  if (!Number.isSafeInteger(sellableQty) || sellableQty < 1) return;
  if (!Number.isSafeInteger(retItem.quantity) || retItem.quantity < 1 || sellableQty > retItem.quantity) {
    throw manualReconciliationError('Invalid return item quantity; manual reconciliation required.');
  }

  const product = await Product.findById(retItem.product?._id || retItem.product).session(session);
  if (!product) {
    throw manualReconciliationError('Product no longer exists; manual inventory reconciliation required.');
  }

  const selVar = retItem.selectedVariation;
  const isVariationItem = Boolean(
    hasAttributesObject(selVar?.attributes) || selVar?.variationKey || selVar?.sku
  );

  let movementVariation = null;
  let previousQuantity;
  if (isVariationItem) {
    if (!product.hasVariations || !Array.isArray(product.variations)) {
      throw manualReconciliationError('Product variation configuration changed; manual inventory reconciliation required.');
    }
    const variation = product.variations.find((v) => {
      if (selVar?.variationKey && v.variationKey === selVar.variationKey) return true;
      if (hasAttributesObject(selVar?.attributes) && sameAttributes(v.attributes, selVar.attributes)) {
        return true;
      }
      return Boolean(selVar?.sku && v.sku && v.sku === selVar.sku);
    });
    if (!variation) {
      throw manualReconciliationError('Purchased product variation was removed; manual inventory reconciliation required.');
    }
    // Preserve product.status / isActive and variation.isActive even if archived/inactive.
    movementVariation = variation;
    previousQuantity = stockOf(product, variation);
    variation.stock += sellableQty;
    product.stock = computeActiveVariationStock(product.variations);
  } else {
    if (product.hasVariations) {
      throw manualReconciliationError('Product converted to variations; manual inventory reconciliation required.');
    }
    previousQuantity = stockOf(product, null);
    product.stock += sellableQty;
  }

  product.stockRevision = (product.stockRevision || 0) + 1;
  await product.save({ session });
  if (ctx.returnRequest) {
    await recordInventoryMovement({
      product,
      variation: movementVariation,
      previousQuantity,
      resultingQuantity: previousQuantity + sellableQty,
      movementType: 'return_restock',
      reason: 'Customer return inspected as sellable',
      reference: { type: 'ReturnRequest', id: ctx.returnRequest._id, number: ctx.returnRequest.orderNumber || '', itemIndex: ctx.itemIndex },
      actor: adminActor(ctx.adminId),
      idempotencyKey: movementKey('return_restock', 'ReturnRequest', ctx.returnRequest._id, product, movementVariation, ctx.itemIndex),
    }, session);
  }
}

function buildValidatedReturnInspectionPlan(ret, body = {}) {
  const retItems = Array.isArray(ret.items) ? ret.items : [];
  const rawList = body?.itemDispositions;
  if (!Array.isArray(rawList) || rawList.length !== retItems.length) {
    throw badRequest('itemDispositions must inspect every item on the return request.');
  }

  const seen = new Set();
  const byIndex = new Map();
  for (const entry of rawList) {
    const idx = entry?.itemIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= retItems.length || seen.has(idx)) {
      throw badRequest('Invalid or duplicate itemIndex in itemDispositions.');
    }
    seen.add(idx);
    const item = retItems[idx];
    const sellableQty = entry?.sellableQty ?? 0;
    const damagedQty = entry?.damagedQty ?? 0;
    const lostQty = entry?.lostQty ?? 0;
    const notReturnedQty = entry?.notReturnedQty ?? 0;
    const counts = [sellableQty, damagedQty, lostQty, notReturnedQty];
    if (!counts.every((n) => Number.isSafeInteger(n) && n >= 0)) {
      throw badRequest('All inspection quantities must be non-negative whole numbers.');
    }
    const total = sellableQty + damagedQty + lostQty + notReturnedQty;
    if (total !== item.quantity) {
      throw badRequest(
        `Inspection quantities for item #${idx + 1} must sum to requested return quantity (${item.quantity}).`
      );
    }
    byIndex.set(idx, {
      sellableQty,
      damagedQty,
      lostQty,
      notReturnedQty,
      notes: optionalText(entry?.notes, 'item inspection notes', 500) || '',
    });
  }
  return byIndex;
}

function summarizeReturnInspection(byIndex) {
  const summary = {
    sellableQty: 0,
    damagedQty: 0,
    lostQty: 0,
    notReturnedQty: 0,
    restockedQty: 0,
  };
  for (const plan of byIndex.values()) {
    summary.sellableQty += plan.sellableQty;
    summary.damagedQty += plan.damagedQty;
    summary.lostQty += plan.lostQty;
    summary.notReturnedQty += plan.notReturnedQty;
    summary.restockedQty += plan.sellableQty;
  }
  const nonSellable = summary.damagedQty + summary.lostQty + summary.notReturnedQty;
  let restockDisposition = 'mixed_no_restock';
  if (summary.sellableQty > 0 && nonSellable === 0) {
    restockDisposition = 'sellable_restocked';
  } else if (summary.sellableQty > 0) {
    restockDisposition = 'partial_restocked';
  } else if (summary.damagedQty > 0 && summary.lostQty === 0 && summary.notReturnedQty === 0) {
    restockDisposition = 'damaged';
  } else if (summary.lostQty > 0 && summary.damagedQty === 0 && summary.notReturnedQty === 0) {
    restockDisposition = 'lost';
  } else if (summary.notReturnedQty > 0 && summary.damagedQty === 0 && summary.lostQty === 0) {
    restockDisposition = 'not_returned';
  }
  return { summary, restockDisposition };
}

// @desc    Create a return request (client)
// @route   POST /api/returns
// @access  Private (user)
export const createReturnRequest = asyncHandler(async (req, res) => {
  if (req.userType !== 'user') return res.status(403).json({ message: 'Customer account required.' });
  const { orderId, toBeShippedId, orderType, items, reason, description = '' } = req.body;
  if (!['Order', 'ToBeShipped'].includes(orderType)) throw badRequest('Invalid order type.');
  if (!RETURN_REASONS.includes(reason)) throw badRequest('Invalid return reason.');
  if (typeof description !== 'string' || description.length > 2000) {
    throw badRequest('Description must be at most 2000 characters.');
  }

  const targetId = orderType === 'Order' ? orderId : toBeShippedId;
  if (!targetId || !mongoose.Types.ObjectId.isValid(targetId)) {
    throw badRequest('Valid order identifier is required.');
  }

  const Model = orderType === 'Order' ? Order : ToBeShipped;
  const reference = orderType === 'Order' ? { orderId } : { toBeShippedId };
  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      // Write on the parent serializes simultaneous return claims across requests.
      const order = await Model.findOneAndUpdate(
        { _id: targetId, user: req.user._id, status: 'delivered' },
        { $inc: { securityRevision: 1 } },
        { returnDocument: 'after', session }
      );

      if (!order) {
        const existing = await Model.findById(targetId).select('user status').session(session).lean();
        if (existing && String(existing.user) !== String(req.user._id)) {
          throw forbidden('Not authorized to request a return for this order.');
        }
        if (existing && existing.status !== 'delivered') {
          throw badRequest('Return requests are only permitted for delivered orders.');
        }
        throw badRequest('Delivered order not found.');
      }

      const windowCheck = isWithinReturnWindow(order, new Date());
      if (!windowCheck.eligible) {
        throw badRequest('The 14-day return window for this order has expired.');
      }

      const productIds = (order.orderItems || [])
        .map((item) => item?.product?._id || item?.product)
        .filter(Boolean);
      const products = productIds.length
        ? await Product.find({ _id: { $in: productIds } })
            .select('name images productCode variations')
            .session(session)
            .lean()
        : [];
      const productMap = new Map(products.map((p) => [String(p._id), p]));

      const previous = await ReturnRequest.find({
        $or: [{ orderNumber: order.orderNumber }, reference],
        status: { $ne: 'rejected' },
      }).session(session);

      const returnItems = validateReturnItems(order.orderItems, items, previous, productMap);
      const serverValue = computeReturnRefundAmount(order, returnItems);
      const verifiedCollected = resolveVerifiedCollectedAmount(order);
      const cappedEligible = Math.min(serverValue, verifiedCollected);

      [created] = await ReturnRequest.create(
        [
          {
            ...reference,
            orderType,
            user: req.user._id,
            orderNumber: order.orderNumber,
            items: returnItems,
            reason,
            description: description.trim(),
            status: 'pending',
            inspectionStatus: 'pending',
            restockResolved: false,
            stockRestored: false,
            restockDisposition: 'none',
            refundRequired: false,
            refundStatus: 'none',
            eligibleRefundAmount: verifiedCollected > 0 ? cappedEligible : 0,
            totalRefundAmount: serverValue,
          },
        ],
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  res.status(201).json(serializeReturnForResponse(created, { forCustomer: true }));
});

// @desc    Get my return requests (client)
// @route   GET /api/returns/my
// @access  Private (user)
export const getMyReturns = asyncHandler(async (req, res) => {
  if (req.userType === 'admin') {
    res.status(403);
    throw new Error('Use admin endpoints for admin access.');
  }

  const returns = await ReturnRequest.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .populate('items.product', 'name images productCode status isActive')
    .lean();
  res.json(returns.map(stripAdminReturnAuditFields));
});

// @desc    Get return by ID (client - own only, or admin)
// @route   GET /api/returns/:id
// @access  Private
export const getReturnById = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw notFound('Return request not found.');
  }
  const ret = await ReturnRequest.findById(req.params.id)
    .populate('items.product', 'name images productCode status isActive')
    .lean();
  if (!ret) {
    throw notFound('Return request not found.');
  }
  if (req.userType === 'user') {
    if (String(ret.user) !== String(req.user._id)) {
      throw forbidden('Not authorized to view this return.');
    }
    return res.json(serializeReturnForResponse(ret, { forCustomer: true }));
  }
  res.json(serializeReturnForResponse(ret, { forCustomer: false }));
});

// @desc    Get all return requests (admin)
// @route   GET /api/returns/admin/list
// @access  Private (admin)
export const getAdminReturns = asyncHandler(async (req, res) => {
  const { status, refundStatus, inspectionStatus } = req.query;
  const filter = {};
  if (status && RETURN_REQUEST_STATUSES.includes(status)) filter.status = status;
  if (refundStatus && ['none', 'required', 'issued'].includes(refundStatus)) filter.refundStatus = refundStatus;
  if (inspectionStatus && ['pending', 'inspected', 'manual_reconciliation'].includes(inspectionStatus)) {
    filter.inspectionStatus = inspectionStatus;
  }
  const returns = await ReturnRequest.find(filter)
    .sort({ createdAt: -1 })
    .populate('user', 'name email')
    .populate('items.product', 'name images productCode status isActive')
    .lean();
  res.json(returns.map((ret) => serializeReturnForResponse(ret, { forCustomer: false })));
});

// @desc    Record physical inspection outcomes & restock strictly sellable returned units
// @route   PATCH /api/returns/admin/:id/inspect
// @access  Private (admin)
export const inspectReturnRequest = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw notFound('Return request not found.');
  }
  const inspectionNotes = optionalText(req.body?.inspectionNotes, 'inspection notes', 1000) || '';
  const authorizeLostItemRefund = req.body?.authorizeLostItemRefund === true;
  const lostRefundAuthorizationReason = authorizeLostItemRefund
    ? text(req.body?.lostRefundAuthorizationReason, 'lost item refund authorization reason', 500)
    : '';
  const actorId = req.admin?._id;

  const session = await mongoose.startSession();
  let updated = null;
  let stockChanged = false;
  let manualReconciliationResponse = null;
  try {
    try {
      await session.withTransaction(async () => {
        const current = await ReturnRequest.findById(req.params.id).session(session);
        if (!current) throw notFound('Return request not found.');
        if (current.restockResolved || current.stockRestored || current.inspectionStatus === 'inspected') {
          throw conflict('Physical inspection has already been completed for this return request.');
        }
        if (current.status !== 'received') {
          throw badRequest('Return must be in received status before physical inspection can be recorded.');
        }

        const planByIndex = buildValidatedReturnInspectionPlan(current, req.body);
        const { summary, restockDisposition } = summarizeReturnInspection(planByIndex);

        const locked = await ReturnRequest.findOneAndUpdate(
          {
            _id: current._id,
            status: 'received',
            inspectionStatus: { $ne: 'inspected' },
            restockResolved: { $ne: true },
            stockRestored: { $ne: true },
          },
          { $set: { restockResolved: true } },
          { session, returnDocument: 'before' }
        );
        if (!locked) {
          throw conflict('Physical inspection was already recorded concurrently.');
        }

        const refundState = await lockAndSummarizeOrderRefundState({
          OrderModel: Order,
          ToBeShippedModel: ToBeShipped,
          ReturnRequestModel: ReturnRequest,
          orderId: locked.orderId,
          toBeShippedId: locked.toBeShippedId,
          orderNumber: locked.orderNumber,
          excludeReturnId: locked._id,
          session,
        });
        const parentOrder = refundState.primaryDoc;
        const paid = refundState.verifiedCollected > 0;

        const now = new Date();
        const updatedItems = (locked.items || []).map((rawItem, idx) => {
          const itemObj = typeof rawItem.toObject === 'function' ? rawItem.toObject() : { ...rawItem };
          const plan = planByIndex.get(idx);
          return {
            ...itemObj,
            inspection: {
              sellableQty: plan.sellableQty,
              damagedQty: plan.damagedQty,
              lostQty: plan.lostQty,
              notReturnedQty: plan.notReturnedQty,
              restockedQty: plan.sellableQty,
              manualReconciliationRequired: false,
              manualReconciliationReason: '',
              notes: plan.notes,
              inspectedAt: now,
            },
          };
        });

        for (let idx = 0; idx < (locked.items || []).length; idx += 1) {
          const plan = planByIndex.get(idx);
          if (plan && plan.sellableQty > 0) {
            await restoreReturnItemUnits(locked.items[idx], plan.sellableQty, session, { returnRequest: locked, itemIndex: idx, adminId: actorId });
            stockChanged = true;
          }
        }

        // Only physically returned (sellable + damaged) units qualify automatically;
        // lost units require an explicit, documented admin authorization, and unreturned units never qualify.
        const hasLostUnits = summary.lostQty > 0;
        const lostAuthorized = Boolean(authorizeLostItemRefund && hasLostUnits);
        const returnedSubtotalItems = updatedItems.map((item, idx) => {
          const plan = planByIndex.get(idx);
          const acceptedReturnQty = plan.sellableQty + plan.damagedQty + (lostAuthorized ? plan.lostQty : 0);
          return { ...item, quantity: acceptedReturnQty };
        });
        const rawEligible = paid && parentOrder
          ? computeReturnRefundAmount(parentOrder, returnedSubtotalItems)
          : 0;
        const eligibleRefundAmount = paid
          ? roundMoney(Math.min(rawEligible, refundState.remainingRefundable))
          : 0;

        const needsRefund = paid && eligibleRefundAmount > 0 && locked.refundStatus !== 'issued';
        const nextStatus = needsRefund ? 'refund_required' : 'inspected';
        const nextRefundStatus = locked.refundStatus === 'issued' ? 'issued' : needsRefund ? 'required' : 'none';

        updated = await ReturnRequest.findByIdAndUpdate(
          locked._id,
          {
            $set: {
              items: updatedItems,
              status: nextStatus,
              inspectionStatus: 'inspected',
              inspectionSummary: summary,
              inspectedAt: now,
              ...(actorId ? { inspectedBy: actorId } : {}),
              inspectionNotes,
              restockResolved: true,
              stockRestored: summary.restockedQty > 0,
              restockDisposition,
              restockedAt: summary.restockedQty > 0 ? now : null,
              ...(summary.restockedQty > 0 && actorId ? { restockedBy: actorId } : {}),
              manualReconciliationRequired: false,
              manualReconciliationReason: '',
              refundRequired: needsRefund,
              refundStatus: nextRefundStatus,
              eligibleRefundAmount,
              lostRefundAuthorized: lostAuthorized,
              lostRefundAuthorizedAt: lostAuthorized ? now : null,
              ...(lostAuthorized && actorId ? { lostRefundAuthorizedBy: actorId } : {}),
              lostRefundAuthorizationReason: lostAuthorized ? lostRefundAuthorizationReason : '',
            },
          },
          { session, returnDocument: 'after' }
        )
          .populate('user', 'name email')
          .populate('items.product', 'name images productCode status isActive');
      });
    } catch (txError) {
      if (txError?.manualReconciliation) {
        await ReturnRequest.updateOne(
          { _id: req.params.id, status: 'received' },
          {
            $set: {
              inspectionStatus: 'manual_reconciliation',
              manualReconciliationRequired: true,
              manualReconciliationReason: txError.message,
              restockDisposition: 'manual_reconciliation',
              restockResolved: false,
              stockRestored: false,
            },
          }
        ).catch(() => {});
        manualReconciliationResponse = { message: txError.message, manualReconciliation: true };
      } else {
        throw txError;
      }
    }
  } finally {
    await session.endSession();
  }

  if (manualReconciliationResponse) {
    return res.status(409).json(manualReconciliationResponse);
  }

  if (stockChanged) {
    try {
      invalidateMetaCatalogFeedCache();
    } catch {
      /* Cache invalidation must not fail inspection response. */
    }
  }

  res.status(200).json(serializeReturnForResponse(updated, { forCustomer: false }));
});

// @desc    Record an admin-verified monetary refund for an inspected ReturnRequest
// @route   PATCH /api/returns/admin/:id/refund
// @access  Private (admin)
export const recordReturnRefund = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw notFound('Return request not found.');
  }
  const refundReference = text(req.body?.refundReference, 'refund reference', 120);
  const refundNotes = optionalText(req.body?.refundNotes, 'refund notes', 500) || '';
  const actorId = req.admin?._id;

  const session = await mongoose.startSession();
  let updated = null;
  try {
    await session.withTransaction(async () => {
      const current = await ReturnRequest.findById(req.params.id).session(session);
      if (!current) throw notFound('Return request not found.');
      if (current.refundStatus === 'issued' || current.status === 'refunded') {
        throw conflict('A refund has already been recorded for this return request.');
      }
      if (current.inspectionStatus !== 'inspected' || !['inspected', 'refund_required'].includes(current.status)) {
        throw badRequest('Physical inspection must be completed before recording a refund.');
      }
      if (current.manualReconciliationRequired) {
        throw conflict('Resolve manual inventory reconciliation before issuing a refund.');
      }
      if (!current.refundRequired) {
        throw badRequest('This return is not eligible for a monetary refund (unpaid order or zero refundable balance).');
      }

      const refundState = await lockAndSummarizeOrderRefundState({
        OrderModel: Order,
        ToBeShippedModel: ToBeShipped,
        ReturnRequestModel: ReturnRequest,
        orderId: current.orderId,
        toBeShippedId: current.toBeShippedId,
        orderNumber: current.orderNumber,
        excludeReturnId: current._id,
        session,
      });
      if (!refundState.primaryDoc) {
        throw notFound('Original order record not found for refund verification.');
      }
      if (refundState.verifiedCollected <= 0) {
        throw badRequest('Cannot record a refund when verified collected funds are zero or insufficient.');
      }

      const maxReturnAmount = roundMoney(
        Math.min(Number(current.eligibleRefundAmount) || 0, refundState.remainingRefundable)
      );
      const refundedAmount = resolveFullRemainingRefundAmount(
        maxReturnAmount,
        0,
        req.body?.refundedAmount
      );

      updated = await ReturnRequest.findOneAndUpdate(
        {
          _id: current._id,
          status: { $in: ['inspected', 'refund_required'] },
          inspectionStatus: 'inspected',
          refundRequired: true,
          refundStatus: { $ne: 'issued' },
        },
        {
          $set: {
            status: 'refunded',
            refundRequired: true,
            refundStatus: 'issued',
            totalRefundAmount: refundedAmount,
            refundedAmount,
            refundedAt: new Date(),
            ...(actorId ? { refundedBy: actorId } : {}),
            refundReference,
            refundNotes,
          },
        },
        { session, returnDocument: 'after' }
      )
        .populate('user', 'name email')
        .populate('items.product', 'name images productCode status isActive');

      if (!updated) {
        throw conflict('Return refund was already recorded concurrently.');
      }
    });
  } finally {
    await session.endSession();
  }

  res.status(200).json(serializeReturnForResponse(updated, { forCustomer: false }));
});

// @desc    Update return status along controlled non-financial lifecycle stages (admin)
// @route   PATCH /api/returns/admin/:id/status
// @access  Private (admin)
export const updateReturnStatus = asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    throw notFound('Return request not found.');
  }
  const { status } = req.body;
  const adminNotes = optionalText(req.body?.adminNotes, 'admin notes', 1000);
  const rejectionReason = optionalText(req.body?.rejectionReason, 'rejection reason', 500);

  if (status === 'inspected' || status === 'refund_required') {
    throw badRequest('Use the physical inspection endpoint (/inspect) to record inspection and restocking.');
  }
  if (status === 'refunded') {
    throw badRequest('Use the return refund endpoint (/refund) after physical inspection to record a refund.');
  }

  const allowedStatusTargets = ['approved', 'rejected', 'awaiting_return', 'received', 'completed'];
  if (!status || !allowedStatusTargets.includes(status)) {
    throw badRequest(`Valid status required: ${allowedStatusTargets.join(', ')}.`);
  }

  const ret = await ReturnRequest.findById(req.params.id);
  if (!ret) {
    throw notFound('Return request not found.');
  }

  const flow = {
    pending: ['approved', 'rejected'],
    approved: ['awaiting_return', 'received', 'rejected'],
    awaiting_return: ['received'],
    inspected: ['completed'],
    refund_required: ['completed'],
    refunded: ['completed'],
  };
  const allowed = flow[ret.status];
  if (!allowed || !allowed.includes(status)) {
    throw badRequest(`Cannot change status from ${ret.status} to ${status}.`);
  }

  if (status === 'completed') {
    if (ret.inspectionStatus !== 'inspected' || !ret.restockResolved) {
      throw badRequest('Physical inspection must be completed before marking a return completed.');
    }
    if (ret.refundRequired && ret.refundStatus !== 'issued') {
      throw badRequest('Outstanding refund must be recorded before marking this return completed.');
    }
  }

  const now = new Date();
  const actorId = req.admin?._id;
  const updateSet = { status };
  if (adminNotes !== undefined) updateSet.adminNotes = adminNotes;
  if (status === 'approved') {
    updateSet.approvedAt = now;
    if (actorId) updateSet.approvedBy = actorId;
  } else if (status === 'rejected') {
    updateSet.rejectedAt = now;
    if (actorId) updateSet.rejectedBy = actorId;
    if (rejectionReason !== undefined) updateSet.rejectionReason = rejectionReason;
    updateSet.refundRequired = false;
    updateSet.refundStatus = 'none';
    updateSet.eligibleRefundAmount = 0;
  } else if (status === 'awaiting_return') {
    updateSet.awaitingReturnAt = now;
  } else if (status === 'received') {
    updateSet.receivedAt = now;
    if (ret.restockDisposition === 'none') {
      updateSet.restockDisposition = 'pending_inspection';
    }
  } else if (status === 'completed') {
    updateSet.completedAt = now;
  }

  const updated = await ReturnRequest.updateOne(
    { _id: ret._id, status: ret.status },
    { $set: updateSet }
  );
  if (!updated.modifiedCount) {
    throw conflict('Return changed concurrently; refresh and try again.');
  }

  const populated = await ReturnRequest.findById(ret._id)
    .populate('user', 'name email')
    .populate('items.product', 'name images productCode status isActive');
  res.json(serializeReturnForResponse(populated, { forCustomer: false }));
});
