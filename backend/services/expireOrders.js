import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { restoreStock } from './inventory.js';
export async function expireOrders(now = new Date()) {
  const ids = await Order.find({ status: 'pending', paymentStatus: { $ne: 'completed' }, reserveExpiresAt: { $lte: now } }).select('_id').limit(100).lean();
  let expired = 0;
  for (const { _id } of ids) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const order = await Order.findOne({ _id, status: 'pending', paymentStatus: { $ne: 'completed' }, reserveExpiresAt: { $lte: now } }).session(session);
        if (!order) return;
        await restoreStock(order, session);
        order.status = 'declined';
        await order.save({ session });
      });
      expired++;
    } finally { await session.endSession(); }
  }
  return expired;
}
