import mongoose from 'mongoose';

const localSaleIdempotencySchema = new mongoose.Schema(
  {
    admin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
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
    status: {
      type: String,
      enum: ['in_progress', 'completed'],
      required: true,
      default: 'in_progress',
    },
    claimToken: {
      type: String,
    },
    localSaleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LocalSale',
    },
    invoiceNumber: {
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

localSaleIdempotencySchema.index({ admin: 1, key: 1 }, { unique: true });
localSaleIdempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const LocalSaleIdempotency =
  mongoose.models.LocalSaleIdempotency ||
  mongoose.model('LocalSaleIdempotency', localSaleIdempotencySchema);

export default LocalSaleIdempotency;
