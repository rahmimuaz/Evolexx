import express from 'express';
import mongoose from 'mongoose';
import { protect, admin } from '../middleware/authMiddleware.js';
import ToBeShipped from '../models/ToBeShipped.js';
import Order from '../models/Order.js';
import ReturnRequest from '../models/ReturnRequest.js';
import { restoreStock } from '../services/inventory.js';
import { adminActor } from '../services/inventoryMovements.js';
import { invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';
import { badRequest } from '../utils/productSelection.js';
import { emailHtml, text } from '../utils/validation.js';
import { sendEmail } from '../utils/sendEmail.js';
import {
  isBankTransferVerificationRequired,
  isExtendedFulfillmentEnabled,
  stripAdminOrderAuditFields,
  resolveFullRemainingRefundAmount,
  lockAndSummarizeOrderRefundState,
  attachRemainingRefundableAmounts,
} from '../utils/fulfillmentConfig.js';

export { isExtendedFulfillmentEnabled };

const router = express.Router();

const SHIPMENT_STATUSES = ['accepted', 'shipped', 'delivered', 'cancelled', 'failed_delivery'];
const RESTOCK_CONDITIONS = ['sellable', 'damaged', 'lost'];

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const conflict = (message) => httpError(409, message);
const notFound = (message) => httpError(404, message);
const serviceUnavailable = (message) => httpError(503, message);

const optionalText = (value, name, max = 500) => {
  if (value === undefined || value === null || value === '') return undefined;
  return text(value, name, max);
};

const getAdminActorId = (req) => req.admin?._id || (req.userType === 'admin' ? req.user?._id : null);

const isBankTransferVerified = (doc) => Boolean(doc?.isPaid || doc?.paymentStatus === 'completed');

const handleRouteError = (res, error, fallbackMessage) => {
  if (error?.code === 11000 || error?.codeName === 'WriteConflict' || error?.errorLabels?.includes?.('TransientTransactionError')) {
    return res.status(409).json({ message: 'Shipment was updated concurrently. Please refresh and try again.' });
  }
  const statusCode = error?.statusCode;
  if (statusCode && statusCode >= 400 && statusCode < 500 || statusCode === 503) {
    return res.status(statusCode).json({
      message: error.message || fallbackMessage,
      ...(error.manualReconciliation ? { manualReconciliationRequired: true } : {}),
    });
  }
  if (error?.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid shipment identifier.' });
  }
  console.error('[toBeShippedRoutes] Internal error:', error?.name || 'Error');
  return res.status(500).json({ message: fallbackMessage });
};

// Helper function to serialize ToBeShipped order items (convert Map to object)
const serializeToBeShippedItems = (items) => {
  if (!items || !Array.isArray(items)) return [];
  return items.map(item => {
    const itemObj = item.toObject ? item.toObject() : { ...item };
    // Serialize selectedVariation if present
    if (itemObj.selectedVariation && itemObj.selectedVariation.attributes) {
      const attrs = {};
      if (itemObj.selectedVariation.attributes instanceof Map) {
        for (const [key, value] of itemObj.selectedVariation.attributes.entries()) {
          attrs[key] = value;
        }
      } else {
        Object.assign(attrs, itemObj.selectedVariation.attributes);
      }
      itemObj.selectedVariation = { ...itemObj.selectedVariation, attributes: attrs };
    }
    return itemObj;
  });
};

const serializeShipment = (shipment) => {
  const plain = shipment?.toObject ? shipment.toObject() : { ...shipment };
  return {
    ...plain,
    orderItems: serializeToBeShippedItems(plain.orderItems),
  };
};

// @desc    Update ToBeShipped order status (shipped, delivered, cancelled, failed_delivery)
// @route   PATCH /api/tobeshipped/:id/status
// @access  Private/Admin
router.patch('/:id/status', protect, admin, async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { status } = req.body;
    if (!['shipped', 'delivered', 'cancelled', 'failed_delivery'].includes(status)) {
      throw badRequest('Invalid status. Use "shipped", "delivered", "cancelled", or "failed_delivery".');
    }
    if (['cancelled', 'failed_delivery'].includes(status) && !isExtendedFulfillmentEnabled()) {
      throw serviceUnavailable('Extended fulfillment actions are currently disabled.');
    }

    const reason = ['cancelled', 'failed_delivery'].includes(status)
      ? text(req.body?.reason, 'reason', 500)
      : optionalText(req.body?.reason, 'reason', 500);
    const confirmCodPayment = req.body?.confirmCodPayment === true;
    const paymentReference = confirmCodPayment ? optionalText(req.body?.paymentReference, 'payment reference', 120) : undefined;
    const paymentNotes = confirmCodPayment ? optionalText(req.body?.paymentNotes, 'payment notes', 500) : undefined;
    const actorId = getAdminActorId(req);

    let updated;
    let stockChanged = false;
    let shouldNotify = false;

    try {
      await session.withTransaction(async () => {
        const current = await ToBeShipped.findById(req.params.id).session(session);
        if (!current) {
          throw notFound('Order not found.');
        }
        const now = new Date();

        if (status === 'shipped') {
          if (current.status !== 'accepted') {
            throw badRequest('Only accepted orders can be marked as shipped.');
          }
          const requireBankVerification = isBankTransferVerificationRequired();
          if (requireBankVerification && current.paymentMethod === 'bank_transfer' && !isBankTransferVerified(current)) {
            throw badRequest('Unverified bank transfer orders cannot be dispatched.');
          }
          const filter = {
            _id: current._id,
            status: 'accepted',
            ...(requireBankVerification && current.paymentMethod === 'bank_transfer'
              ? { $or: [{ isPaid: true }, { paymentStatus: 'completed' }] }
              : {}),
          };
          updated = await ToBeShipped.findOneAndUpdate(
            filter,
            { $set: { status: 'shipped', shippedAt: now } },
            { session, returnDocument: 'after' }
          );
          if (!updated) throw conflict('Shipment was updated concurrently. Please refresh and try again.');
          return;
        }

        if (status === 'cancelled') {
          if (current.status !== 'accepted') {
            throw badRequest('Only unshipped accepted orders can be cancelled before dispatch.');
          }
          const locked = await ToBeShipped.findOneAndUpdate(
            { _id: current._id, status: 'accepted' },
            { $set: { status: 'cancelled' } },
            { session, returnDocument: 'before' }
          );
          if (!locked) throw conflict('Shipment was updated concurrently. Please refresh and try again.');

          const restockResult = await restoreStock(locked, session, { movementType: 'order_cancelled', referenceType: 'ToBeShipped', actor: adminActor(getAdminActorId(req)), reason: 'Pre-dispatch cancellation' });
          stockChanged = Boolean(restockResult?.restored);
          const wasPaid = Boolean(locked.isPaid || locked.paymentStatus === 'completed');

          updated = await ToBeShipped.findByIdAndUpdate(
            locked._id,
            {
              $set: {
                stockRestored: true,
                restockResolved: true,
                restockDisposition: 'reserved_released',
                cancelledAt: now,
                cancellationReason: reason,
                ...(actorId ? { cancelledBy: actorId } : {}),
                manualReconciliationRequired: false,
                manualReconciliationReason: '',
                ...(wasPaid ? { refundRequired: true, refundRequiredAt: now, refundStatus: 'required' } : {}),
              },
            },
            { session, returnDocument: 'after' }
          );
          shouldNotify = req.body?.notifyCustomer !== false;
          return;
        }

        if (status === 'delivered') {
          if (current.status !== 'shipped') {
            throw badRequest('Only shipped orders can be marked as delivered.');
          }
          if (confirmCodPayment) {
            if (current.paymentMethod !== 'cod') {
              throw badRequest('COD payment confirmation only applies to Cash on Delivery orders.');
            }
            if (current.isPaid || current.paymentStatus === 'completed') {
              throw conflict('Payment has already been confirmed for this order.');
            }
            updated = await ToBeShipped.findOneAndUpdate(
              {
                _id: current._id,
                status: 'shipped',
                paymentMethod: 'cod',
                paymentStatus: { $ne: 'completed' },
                isPaid: { $ne: true },
              },
              {
                $set: {
                  status: 'delivered',
                  deliveredAt: now,
                  paymentStatus: 'completed',
                  isPaid: true,
                  paidAt: now,
                  collectedAmount: current.collectedAmount ?? current.totalPrice,
                  ...(actorId ? { paymentConfirmedBy: actorId } : {}),
                  ...(paymentReference !== undefined ? { paymentReference } : {}),
                  ...(paymentNotes !== undefined ? { paymentNotes } : {}),
                },
              },
              { session, returnDocument: 'after' }
            );
          } else {
            updated = await ToBeShipped.findOneAndUpdate(
              { _id: current._id, status: 'shipped' },
              { $set: { status: 'delivered', deliveredAt: now } },
              { session, returnDocument: 'after' }
            );
          }
          if (!updated) throw conflict('Shipment was updated concurrently. Please refresh and try again.');
          return;
        }

        if (status === 'failed_delivery') {
          if (current.status !== 'shipped') {
            throw badRequest('Only shipped orders can be marked as failed delivery.');
          }
          const wasPaid = Boolean(current.isPaid || current.paymentStatus === 'completed');
          updated = await ToBeShipped.findOneAndUpdate(
            { _id: current._id, status: 'shipped' },
            {
              $set: {
                status: 'failed_delivery',
                failedDeliveryAt: now,
                cancellationReason: reason,
                ...(actorId ? { cancelledBy: actorId } : {}),
                stockRestored: false,
                restockResolved: false,
                restockDisposition: 'pending_receipt',
                ...(wasPaid ? { refundRequired: true, refundRequiredAt: now, refundStatus: 'required' } : {}),
              },
            },
            { session, returnDocument: 'after' }
          );
          if (!updated) throw conflict('Shipment was updated concurrently. Please refresh and try again.');
          shouldNotify = req.body?.notifyCustomer === true;
        }
      });
    } catch (txError) {
      if (txError?.manualReconciliation) {
        await ToBeShipped.updateOne(
          { _id: req.params.id },
          {
            $set: {
              manualReconciliationRequired: true,
              manualReconciliationReason: txError.message,
              restockDisposition: 'manual_reconciliation',
            },
          }
        ).catch(() => {});
      }
      throw txError;
    }

    if (stockChanged) {
      try { invalidateMetaCatalogFeedCache(); } catch { /* Cache invalidation must not fail update. */ }
    }

    if (shouldNotify && updated?.email) {
      const subject = status === 'cancelled'
        ? `Order ${updated.orderNumber}: Cancelled`
        : `Order ${updated.orderNumber}: Delivery Failed`;
      const body = status === 'cancelled'
        ? emailHtml`<p>Your order ${updated.orderNumber} has been cancelled. Reason: ${updated.cancellationReason}</p>`
        : emailHtml`<p>Delivery could not be completed for your order ${updated.orderNumber}. Reason: ${updated.cancellationReason}</p>`;
      sendEmail(updated.email, subject, body)
        .catch(err => console.error('[toBeShippedRoutes] Customer notification failed:', err?.name || 'Error'));
    }

    res.status(200).json(serializeShipment(updated));
  } catch (error) {
    handleRouteError(res, error, 'Request could not be completed.');
  } finally {
    await session.endSession();
  }
});

// @desc    Confirm or update payment status on a ToBeShipped order (COD post-delivery or legacy Bank Transfer)
// @route   PATCH /api/tobeshipped/:id/payment
// @access  Private/Admin
router.patch('/:id/payment', protect, admin, async (req, res) => {
  try {
    const { paymentStatus } = req.body;
    if (!['completed', 'failed'].includes(paymentStatus)) {
      throw badRequest('Invalid payment status. Use "completed" or "failed".');
    }
    const paymentReference = optionalText(req.body?.paymentReference, 'payment reference', 120);
    const paymentNotes = optionalText(req.body?.paymentNotes, 'payment notes', 500);
    const actorId = getAdminActorId(req);

    const current = await ToBeShipped.findById(req.params.id).lean();
    if (!current) {
      throw notFound('Order not found.');
    }
    if (['cancelled', 'failed_delivery'].includes(current.status)) {
      throw badRequest('Cannot confirm payment for a cancelled or failed delivery shipment.');
    }
    if (current.paymentMethod === 'cod') {
      if (paymentStatus !== 'completed') {
        throw badRequest('COD payment confirmation only supports marking payment as completed.');
      }
      if (current.status !== 'delivered') {
        throw badRequest('COD payment can only be confirmed after the order is delivered.');
      }
    }
    if (current.isPaid || current.paymentStatus === 'completed') {
      throw conflict('Payment has already been confirmed for this order.');
    }

    const now = new Date();
    const allowedStatuses = current.paymentMethod === 'cod'
      ? 'delivered'
      : { $in: ['accepted', 'shipped', 'delivered'] };

    const updated = await ToBeShipped.findOneAndUpdate(
      {
        _id: current._id,
        status: allowedStatuses,
        paymentStatus: { $ne: 'completed' },
        isPaid: { $ne: true },
      },
      {
        $set: {
          paymentStatus,
          isPaid: paymentStatus === 'completed',
          ...(paymentStatus === 'completed' ? {
            paidAt: now,
            collectedAmount: current.collectedAmount ?? current.totalPrice,
            ...(actorId ? { paymentConfirmedBy: actorId } : {}),
          } : {}),
          ...(paymentReference !== undefined ? { paymentReference } : {}),
          ...(paymentNotes !== undefined ? { paymentNotes } : {}),
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      throw conflict('Payment was already confirmed or shipment status changed concurrently.');
    }

    res.status(200).json(serializeShipment(updated));
  } catch (error) {
    handleRouteError(res, error, 'Request could not be completed.');
  }
});

// @desc    Record physical receipt and condition for failed_delivery shipment before optional restock
// @route   PATCH /api/tobeshipped/:id/restock
// @access  Private/Admin
router.patch('/:id/restock', protect, admin, async (req, res) => {
  const session = await mongoose.startSession();
  try {
    if (!isExtendedFulfillmentEnabled()) {
      throw serviceUnavailable('Extended fulfillment actions are currently disabled.');
    }
    const { condition } = req.body;
    if (!RESTOCK_CONDITIONS.includes(condition)) {
      throw badRequest('Invalid restock condition. Use "sellable", "damaged", or "lost".');
    }
    const notes = optionalText(req.body?.notes, 'notes', 500) || '';
    const actorId = getAdminActorId(req);

    let updated;
    let stockChanged = false;

    try {
      await session.withTransaction(async () => {
        const current = await ToBeShipped.findById(req.params.id).session(session);
        if (!current) {
          throw notFound('Order not found.');
        }
        if (current.status !== 'failed_delivery') {
          throw badRequest('Physical return restock applies only to failed_delivery shipments.');
        }
        if (current.restockResolved || current.stockRestored) {
          throw conflict('Restock disposition has already been recorded for this shipment.');
        }

        const locked = await ToBeShipped.findOneAndUpdate(
          {
            _id: current._id,
            status: 'failed_delivery',
            restockResolved: { $ne: true },
            stockRestored: { $ne: true },
          },
          { $set: { restockResolved: true } },
          { session, returnDocument: 'before' }
        );
        if (!locked) {
          throw conflict('Restock disposition was already recorded concurrently.');
        }

        const now = new Date();
        if (condition === 'sellable') {
          const restockResult = await restoreStock(locked, session, { allowTerminalStatus: true, movementType: 'failed_delivery_restock', referenceType: 'ToBeShipped', actor: adminActor(getAdminActorId(req)), reason: 'Failed delivery returned as sellable' });
          stockChanged = Boolean(restockResult?.restored);
          updated = await ToBeShipped.findByIdAndUpdate(
            locked._id,
            {
              $set: {
                stockRestored: true,
                restockResolved: true,
                restockDisposition: 'sellable_restocked',
                restockedAt: now,
                ...(actorId ? { restockedBy: actorId } : {}),
                restockNotes: notes,
                manualReconciliationRequired: false,
                manualReconciliationReason: '',
              },
            },
            { session, returnDocument: 'after' }
          );
        } else {
          updated = await ToBeShipped.findByIdAndUpdate(
            locked._id,
            {
              $set: {
                stockRestored: false,
                restockResolved: true,
                restockDisposition: condition,
                restockedAt: now,
                ...(actorId ? { restockedBy: actorId } : {}),
                restockNotes: notes,
              },
            },
            { session, returnDocument: 'after' }
          );
        }
      });
    } catch (txError) {
      if (txError?.manualReconciliation) {
        await ToBeShipped.updateOne(
          { _id: req.params.id },
          {
            $set: {
              manualReconciliationRequired: true,
              manualReconciliationReason: txError.message,
              restockDisposition: 'manual_reconciliation',
              restockResolved: false,
              stockRestored: false,
            },
          }
        ).catch(() => {});
      }
      throw txError;
    }

    if (stockChanged) {
      try { invalidateMetaCatalogFeedCache(); } catch { /* Cache invalidation must not fail restock. */ }
    }

    res.status(200).json(serializeShipment(updated));
  } catch (error) {
    handleRouteError(res, error, 'Request could not be completed.');
  } finally {
    await session.endSession();
  }
});

// @desc    Record an admin-verified refund for a cancelled or failed_delivery prepaid shipment
// @route   PATCH /api/tobeshipped/:id/refund
// @access  Private/Admin
router.patch('/:id/refund', protect, admin, async (req, res) => {
  const session = await mongoose.startSession();
  try {
    if (!isExtendedFulfillmentEnabled()) {
      throw serviceUnavailable('Extended fulfillment actions are currently disabled.');
    }
    const refundReference = text(req.body?.refundReference, 'refund reference', 120);
    const refundNotes = optionalText(req.body?.refundNotes, 'refund notes', 500) || '';
    const actorId = getAdminActorId(req);

    let updated = null;
    await session.withTransaction(async () => {
      const refundState = await lockAndSummarizeOrderRefundState({
        OrderModel: Order,
        ToBeShippedModel: ToBeShipped,
        ReturnRequestModel: ReturnRequest,
        toBeShippedId: req.params.id,
        session,
      });
      const current = refundState.shipmentDoc;
      if (!current) {
        throw notFound('Order not found.');
      }
      if (!['cancelled', 'failed_delivery'].includes(current.status)) {
        throw badRequest('Verified shipment refunds require cancelled or failed_delivery status.');
      }
      if (refundState.verifiedCollected <= 0 || !current.refundRequired) {
        throw badRequest('Only prepaid shipments with verified collected funds and refundRequired can record a refund.');
      }
      if (current.refundStatus === 'issued' || refundState.orderDoc?.refundStatus === 'issued') {
        throw conflict('A refund has already been recorded for this shipment.');
      }

      const refundedAmount = resolveFullRemainingRefundAmount(
        refundState.verifiedCollected,
        refundState.alreadyRefundedTotal,
        req.body?.refundedAmount
      );

      updated = await ToBeShipped.findOneAndUpdate(
        {
          _id: current._id,
          status: { $in: ['cancelled', 'failed_delivery'] },
          refundRequired: true,
          refundStatus: { $ne: 'issued' },
        },
        {
          $set: {
            refundStatus: 'issued',
            refundedAmount,
            refundedAt: new Date(),
            ...(actorId ? { refundedBy: actorId } : {}),
            refundReference,
            refundNotes,
          },
        },
        { session, returnDocument: 'after' }
      );

      if (!updated) {
        throw conflict('Refund was already recorded concurrently.');
      }
    });

    res.status(200).json(serializeShipment(updated));
  } catch (error) {
    handleRouteError(res, error, 'Request could not be completed.');
  } finally {
    await session.endSession();
  }
});

// @desc    Get all ToBeShipped orders (for admin), optionally filtered by status/paymentStatus/restockPending
// @route   GET /api/tobeshipped/list?status=accepted|shipped|delivered|cancelled|failed_delivery
// @access  Private/Admin
router.get('/list', protect, admin, async (req, res) => {
  try {
    const { status, paymentStatus, restockPending } = req.query;
    const filter = {};
    if (status && SHIPMENT_STATUSES.includes(status)) filter.status = status;
    if (paymentStatus && ['pending', 'completed', 'failed'].includes(paymentStatus)) filter.paymentStatus = paymentStatus;
    if (restockPending === 'true') {
      filter.status = 'failed_delivery';
      filter.restockResolved = { $ne: true };
    }
    const list = await ToBeShipped.find(filter)
      .sort({ createdAt: -1 })
      .populate('orderId', '_id')
      .populate('user', 'name email')
      .lean();

    const serializedList = await attachRemainingRefundableAmounts(
      list.map(serializeShipment),
      ReturnRequest
    );
    res.status(200).json(serializedList);
  } catch (error) {
    handleRouteError(res, error, 'Request could not be completed.');
  }
});

// @desc    Get logged in user's ToBeShipped orders
// @route   GET /api/tobeshipped/myorders
// @access  Private
router.get('/myorders', protect, async (req, res) => {
  try {
    const userToBeShippedOrders = await ToBeShipped.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .populate('orderId', '_id')
      .populate('user', 'name email')
      .lean();

    const serializedOrders = userToBeShippedOrders.map((order) =>
      stripAdminOrderAuditFields(serializeShipment(order))
    );
    res.status(200).json(serializedOrders);
  } catch (error) {
    handleRouteError(res, error, 'Error fetching your orders.');
  }
});

// @desc    Get single ToBeShipped order by ID (for user or admin viewing)
// @route   GET /api/tobeshipped/order/:id
// @access  Private
router.get('/order/:id', protect, async (req, res) => {
  try {
    const toBeShippedOrder = await ToBeShipped.findById(req.params.id)
      .populate('user', 'name email')
      .lean();

    if (!toBeShippedOrder) {
      throw notFound('To Be Shipped Order not found');
    }

    if (req.userType !== 'admin' && String(toBeShippedOrder.user?._id) !== String(req.user._id)) {
      return res.status(403).json({ message: 'Not authorized to view this shipment.' });
    }

    const serialized = serializeShipment(toBeShippedOrder);
    res.status(200).json(req.userType === 'admin' ? serialized : stripAdminOrderAuditFields(serialized));
  } catch (error) {
    handleRouteError(res, error, 'Error fetching to-be-shipped order details.');
  }
});


// The commented-out '/accept-order' route logic remains unchanged.
// It's still recommended to handle order status updates (like 'accepted')
// in the orderController.js, as it involves logic across collections.
/*
router.post('/accept-order/:orderId', protect, admin, async (req, res) => {
    try {
        const orderId = req.params.orderId;
        const order = await Order.findById(orderId).populate('user'); // Populate user if needed to get user._id easily

        if (!order) {
            return res.status(404).json({ message: 'Order not found' });
        }

        // Check if already in ToBeShipped to prevent duplicates
        const existingToBeShipped = await ToBeShipped.findOne({ orderId: order._id });
        if (existingToBeShipped) {
            return res.status(400).json({ message: 'Order already marked for shipping' });
        }

        const newToBeShipped = new ToBeShipped({
            orderId: order._id,
            user: order.user._id, // CRITICAL: Get user ID from the original order
            customerName: `${order.shippingAddress.firstName} ${order.shippingAddress.lastName}`, // Example
            mobileNumber: order.shippingAddress.phone, // Example
            address: `${order.shippingAddress.address}, ${order.shippingAddress.city}`, // Example
            city: order.shippingAddress.city,
            postalCode: order.shippingAddress.postalCode,
            email: order.user.email, // Assuming you have an email on the order or user model
            paymentStatus: order.paymentStatus || 'completed', // Or whatever your order's payment status is
            status: 'accepted' // Initial status for ToBeShipped
        });

        const createdToBeShipped = await newToBeShipped.save();

        // Optionally, update the original Order's status if you're not deleting it
        // order.status = 'Accepted'; // Or 'Ready for Shipping'
        // await order.save();

        res.status(201).json(createdToBeShipped);

    } catch (error) {
        console.error('Error accepting order:', error);
        res.status(500).json({ message: 'Server error when accepting order' });
    }
});
*/

export default router;