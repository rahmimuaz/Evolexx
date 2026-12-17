import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { restoreStock } from './inventory.js';
import { invalidateMetaCatalogFeedCache } from './metaCatalogFeed.js';
import { scheduleRestockNotificationCheck } from './restockNotifications.js';

/**
 * Expires overdue unverified COD reservations and flags overdue Bank Transfer
 * receipts for manual admin review without releasing their held inventory.
 */
export async function expireOrdersWithSummary(now = new Date()) {
  const candidates = await Order.find({
    status: 'pending',
    paymentStatus: { $ne: 'completed' },
    isPaid: { $ne: true },
    reserveExpiresAt: { $lte: now },
    manualReconciliationRequired: { $ne: true },
    $or: [
      { verificationOverdue: { $ne: true } },
      { paymentMethod: { $ne: 'bank_transfer' } },
      { paymentStatus: 'failed' },
      { bankTransferProof: { $exists: false } },
      { bankTransferProof: null },
      { bankTransferProof: '' },
    ],
  }).select('_id').limit(100).lean();

  let expired = 0;
  let flaggedOverdue = 0;
  let reconciliationRequired = 0;

  for (const { _id } of candidates) {
    const session = await mongoose.startSession();
    let outcome = 'noop';
    let restoredProductIds = [];
    try {
      await session.withTransaction(async () => {
        const current = await Order.findOne({
          _id,
          status: 'pending',
          paymentStatus: { $ne: 'completed' },
          isPaid: { $ne: true },
          reserveExpiresAt: { $lte: now },
        }).session(session);
        if (!current) return;

        // Receipts awaiting verification must never be silently declined or have stock released.
        if (current.paymentMethod === 'bank_transfer' && Boolean(current.bankTransferProof) && current.paymentStatus === 'pending') {
          if (!current.verificationOverdue) {
            const flagged = await Order.updateOne(
              {
                _id: current._id,
                status: 'pending',
                paymentMethod: 'bank_transfer',
                paymentStatus: 'pending',
                verificationOverdue: { $ne: true },
              },
              {
                $set: {
                  verificationOverdue: true,
                  verificationOverdueAt: now,
                },
              },
              { session }
            );
            if (flagged.modifiedCount === 1) outcome = 'flagged_overdue';
          }
          return;
        }

        const locked = await Order.findOneAndUpdate(
          {
            _id: current._id,
            status: 'pending',
            paymentStatus: { $ne: 'completed' },
            isPaid: { $ne: true },
            reserveExpiresAt: { $lte: now },
          },
          {
            $set: {
              status: 'declined',
              statusReason: 'reservation_expired',
              expiredAt: now,
            },
          },
          { session, returnDocument: 'before' }
        );
        if (!locked) return;

        await restoreStock(locked, session, { movementType: 'reservation_expired', referenceType: 'Order', reason: 'Reservation expired' });
        restoredProductIds = (locked.orderItems || []).map((it) => it?.product).filter(Boolean);
        await Order.updateOne(
          { _id: locked._id },
          {
            $set: {
              stockRestored: true,
              manualReconciliationRequired: false,
              manualReconciliationReason: '',
            },
          },
          { session }
        );
        outcome = 'expired';
      });

      if (outcome === 'expired') {
        expired += 1;
        try { invalidateMetaCatalogFeedCache(); } catch { /* cache invalidation must not fail cleanup */ }
        for (const pid of new Set(restoredProductIds.map(String))) {
          scheduleRestockNotificationCheck(pid);
        }
      } else if (outcome === 'flagged_overdue') {
        flaggedOverdue += 1;
      }
    } catch (error) {
      if (error?.manualReconciliation) {
        reconciliationRequired += 1;
        await Order.updateOne(
          { _id },
          {
            $set: {
              manualReconciliationRequired: true,
              manualReconciliationReason: error.message,
            },
          }
        ).catch(() => {});
      }
    } finally {
      await session.endSession();
    }
  }

  return { expired, flaggedOverdue, reconciliationRequired };
}

export async function expireOrders(now = new Date()) {
  const { expired } = await expireOrdersWithSummary(now);
  return expired;
}
