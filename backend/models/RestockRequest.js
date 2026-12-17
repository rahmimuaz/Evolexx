import mongoose from 'mongoose';

const restockRequestSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    productName: {
      type: String,
      required: true,
      trim: true,
    },
    productCode: {
      type: String,
      default: '',
      trim: true,
    },
    productSlug: {
      type: String,
      default: '',
      trim: true,
    },
    variationId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    variationKey: {
      type: String,
      default: 'base',
      trim: true,
    },
    variationSku: {
      type: String,
      default: '',
      trim: true,
    },
    variationLabel: {
      type: String,
      default: '',
      trim: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    status: {
      type: String,
      enum: ['pending', 'sending', 'notified', 'failed', 'cancelled'],
      default: 'pending',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
    },
    lastError: {
      type: String,
      default: '',
    },
    nextRetryAt: {
      type: Date,
      default: null,
    },
    notifiedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelledBy: {
      type: String,
      enum: ['', 'admin', 'customer'],
      default: '',
    },
    processingLockToken: {
      type: String,
      default: null,
    },
    processingStartedAt: {
      type: Date,
      default: null,
    },
    consentNote: {
      type: String,
      default: 'back_in_stock_only',
      immutable: true,
    },
    cancelTokenHash: {
      type: String,
      default: null,
      index: true,
      sparse: true,
    },
  },
  { timestamps: true }
);

restockRequestSchema.index(
  { product: 1, variationKey: 1, email: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['pending', 'sending'] } },
    name: 'uniq_active_restock_request',
  }
);

restockRequestSchema.index(
  { product: 1, status: 1, createdAt: -1 },
  { name: 'restock_product_status_idx' }
);

restockRequestSchema.index(
  { status: 1, nextRetryAt: 1, createdAt: 1 },
  { name: 'restock_retry_queue_idx' }
);

const RestockRequest =
  mongoose.models.RestockRequest ||
  mongoose.model('RestockRequest', restockRequestSchema);

export default RestockRequest;
