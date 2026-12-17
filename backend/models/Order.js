import { randomBytes } from 'node:crypto';
// Order.js Modal
import mongoose from 'mongoose';

const DEFAULT_COD_EXPIRY_HOURS = 72;
const DEFAULT_BANK_TRANSFER_VERIFICATION_HOURS = 72;

const resolvePositiveHours = (raw, fallback) => {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Computes the stock reservation or payment verification deadline for an order.
 */
export const computeReservationExpiry = (paymentMethod, now = new Date()) => {
  const hours = paymentMethod === 'bank_transfer'
    ? resolvePositiveHours(process.env.BANK_TRANSFER_VERIFICATION_HOURS, DEFAULT_BANK_TRANSFER_VERIFICATION_HOURS)
    : resolvePositiveHours(process.env.COD_RESERVE_EXPIRY_HOURS, DEFAULT_COD_EXPIRY_HOURS);
  return new Date(now.getTime() + hours * 3600000);
};

const orderSchema = mongoose.Schema(
  {
    securityRevision: { type: Number, default: 0 },
    stockRestored: { type: Boolean, default: false },
    reserveExpiresAt: { type: Date, index: true, default: () => computeReservationExpiry('cod') },
    orderNumber: {
      type: String,
      required: true,
      unique: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
    },
    orderItems: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          required: true,
          ref: 'Product',
        },
        quantity: {
          type: Number,
          required: true,
        },
        price: {
          type: Number,
          required: true,
        },
        // Selected variation attributes (e.g., { storage: '128GB', color: 'Black' })
        selectedVariation: {
          attributes: {
            type: Map,
            of: String
          },
          stock: Number,
          price: Number,
          discountPrice: Number,
          images: [String] // Variation-specific images
        }
      },
    ],
    shippingAddress: {
      fullName: { type: String, required: true },
      email: { type: String, required: true },
      address: { type: String, required: true },
      city: { type: String, required: true },
      postalCode: { type: String, required: true },
      phone: { type: String, required: true },
    },
    paymentMethod: {
      type: String,
      required: true,
    },
    totalPrice: {
      type: Number,
      required: true,
      default: 0.0,
    },
    isPaid: {
      type: Boolean,
      required: true,
      default: false,
    },
    paidAt: {
      type: Date,
    },
    collectedAmount: {
      type: Number,
    },
    paymentConfirmedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    paymentReference: {
      type: String,
      default: '',
    },
    paymentNotes: {
      type: String,
      default: '',
    },
    isDelivered: {
      type: Boolean,
      required: true,
      default: false,
    },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'approved', 'denied', 'shipped', 'delivered'],
      default: 'pending',
    },
    statusReason: {
      type: String,
      default: '',
    },
    expiredAt: {
      type: Date,
    },
    verificationOverdue: {
      type: Boolean,
      default: false,
    },
    verificationOverdueAt: {
      type: Date,
    },
    refundRequired: {
      type: Boolean,
      default: false,
    },
    refundRequiredAt: {
      type: Date,
    },
    refundStatus: {
      type: String,
      enum: ['none', 'required', 'issued'],
      default: 'none',
    },
    refundedAmount: {
      type: Number,
      default: 0,
    },
    refundedAt: {
      type: Date,
    },
    refundedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    refundReference: {
      type: String,
      default: '',
    },
    refundNotes: {
      type: String,
      default: '',
    },
    manualReconciliationRequired: {
      type: Boolean,
      default: false,
    },
    manualReconciliationReason: {
      type: String,
      default: '',
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'completed', 'failed'],
      default: 'pending',
    },
    bankTransferProof: {
      type: String,
      required: false,
    },
  },
  {
    timestamps: true,
  }
);

orderSchema.index({ status: 1, paymentStatus: 1, reserveExpiresAt: 1 });
orderSchema.index({ user: 1, status: 1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ paidAt: -1 });
orderSchema.index({ refundedAt: -1 });

// A larger identifier space avoids exhausting the old 9,000 order-number pool.
orderSchema.statics.generateOrderNumber = async () => `OID-${randomBytes(6).toString('hex').toUpperCase()}`;

const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);

export default Order;