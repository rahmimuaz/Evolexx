// models/ToBeShipped.js
import mongoose from 'mongoose';

const toBeShippedSchema = mongoose.Schema(
  {
    securityRevision: { type: Number, default: 0 },
    stockRestored: { type: Boolean, default: false },
    orderId: { // Reference to the original Order _id
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: false, // Make it optional if you might create ToBeShipped without an original Order reference later
    },
    user: { // Reference to the user who placed the original order
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    orderNumber: {
      type: String,
      required: true,
      unique: true, // Assuming order numbers are unique across all orders
    },
    customerName: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: true,
    },
    mobileNumber: {
      type: String,
      required: true,
    },
    address: {
      type: String,
      required: true,
    },
    city: {
      type: String,
      required: true,
    },
    postalCode: {
      type: String,
      required: true,
    },
    bankTransferProof: String,
    paymentMethod: {
      type: String,
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'completed', 'failed'],
      required: true,
      default: 'pending',
    },
    isPaid: {
      type: Boolean,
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
    totalPrice: {
      type: Number,
      required: true,
      default: 0.0,
    },
    status: {
      type: String,
      required: true,
      enum: ['accepted', 'shipped', 'delivered', 'cancelled', 'failed_delivery'],
      default: 'accepted',
    },
    placedAt: {
      type: Date,
    },
    acceptedAt: {
      type: Date,
    },
    orderItems: [
      {
        name: { type: String, required: true },
        quantity: { type: Number, required: true },
        image: { type: String }, // Product or variation image URL
        price: { type: Number, required: true },
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Product',
          required: true,
        },
        selectedVariation: {
          attributes: {
            type: Map,
            of: String
          },
          stock: Number,
          price: Number,
          discountPrice: Number,
          images: [String] // Variation-specific images
        },
        selectedColor: { type: String }, // Legacy support - if your products have colors
      },
    ],
    shippedAt: {
      type: Date,
    },
    deliveredAt: {
      type: Date,
    },
    cancelledAt: {
      type: Date,
    },
    failedDeliveryAt: {
      type: Date,
    },
    cancellationReason: {
      type: String,
      default: '',
    },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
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
    restockResolved: {
      type: Boolean,
      default: false,
    },
    restockDisposition: {
      type: String,
      enum: ['none', 'reserved_released', 'pending_receipt', 'sellable_restocked', 'damaged', 'lost', 'manual_reconciliation'],
      default: 'none',
    },
    restockedAt: {
      type: Date,
    },
    restockedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    restockNotes: {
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
  },
  {
    timestamps: true,
  }
);

toBeShippedSchema.index({ orderId: 1 }, { unique: true });
toBeShippedSchema.index({ status: 1, createdAt: -1 });
toBeShippedSchema.index({ user: 1, createdAt: -1 });
toBeShippedSchema.index({ placedAt: -1 });
toBeShippedSchema.index({ paidAt: -1 });
toBeShippedSchema.index({ refundedAt: -1 });

const ToBeShipped = mongoose.models.ToBeShipped || mongoose.model('ToBeShipped', toBeShippedSchema);

export default ToBeShipped;