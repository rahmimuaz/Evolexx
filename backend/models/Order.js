import { randomBytes } from 'node:crypto';
// Order.js Modal
import mongoose from 'mongoose';

const orderSchema = mongoose.Schema(
  {
    securityRevision: { type: Number, default: 0 },
    stockRestored: { type: Boolean, default: false },
    reserveExpiresAt: { type: Date, index: true, default: () => new Date(Date.now() + 24 * 3600000) },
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

// A larger identifier space avoids exhausting the old 9,000 order-number pool.
orderSchema.statics.generateOrderNumber = async () => `OID-${randomBytes(6).toString('hex').toUpperCase()}`;

const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);

export default Order;