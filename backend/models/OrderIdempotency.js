import mongoose from 'mongoose';

const orderIdempotencySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    key: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
    },
    requestHash: {
      type: String,
      required: true,
    },
    requestBaseHash: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['in_progress', 'completed'],
      required: true,
      default: 'in_progress',
    },
    claimToken: {
      type: String,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
    },
    orderNumber: {
      type: String,
    },
    lockedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    completedAt: {
      type: Date,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

orderIdempotencySchema.index({ user: 1, key: 1 }, { unique: true });
orderIdempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const OrderIdempotency =
  mongoose.models.OrderIdempotency ||
  mongoose.model('OrderIdempotency', orderIdempotencySchema);

export default OrderIdempotency;
