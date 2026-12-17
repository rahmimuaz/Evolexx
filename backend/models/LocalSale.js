import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const localSaleSchema = mongoose.Schema(
  {
    shareToken: { type: String, select: false },
    invoiceNumber: { type: String, default: () => `INV-${randomUUID()}`, unique: true, sparse: true },
    customerName: {
      type: String,
      required: true,
    },
    customerPhone: {
      type: String,
      required: true,
    },
    customerEmail: {
      type: String,
    },
    customerAddress: {
      type: String,
    },
    saleDate: {
      type: Date,
      default: Date.now,
    },
    items: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Product',
          required: true,
        },
        productName: {
          type: String,
          required: true,
        },
        productCode: {
          type: String,
        },
        variationSku: {
          type: String,
        },
        variationKey: {
          type: String,
        },
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
        unitPrice: {
          type: Number,
          required: true,
        },
        totalPrice: {
          type: Number,
          required: true,
        },
        selectedVariation: {
          attributes: {
            type: Map,
            of: String,
          },
          stock: Number,
          price: Number,
          discountPrice: Number,
        },
        restockInspection: {
          sellableQty: { type: Number, default: 0 },
          damagedQty: { type: Number, default: 0 },
          lostQty: { type: Number, default: 0 },
          unreturnedQty: { type: Number, default: 0 },
          restockedQty: { type: Number, default: 0 },
          manualReconciliationRequired: { type: Boolean, default: false },
          notes: { type: String, default: '' },
          inspectedAt: { type: Date, default: null },
        },
      },
    ],
    subtotal: {
      type: Number,
      required: true,
    },
    tax: {
      type: Number,
      default: 0,
    },
    discount: {
      type: Number,
      default: 0,
    },
    totalAmount: {
      type: Number,
      required: true,
    },
    paymentMethod: {
      type: String,
      enum: ['cash', 'card', 'bank_transfer', 'other'],
      default: 'cash',
    },
    notes: {
      type: String,
    },
    qrCodeUrl: {
      type: String,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    status: {
      type: String,
      enum: ['completed', 'voided'],
      default: 'completed',
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ['paid', 'partial', 'unpaid'],
      default: 'paid',
      index: true,
    },
    collectedAmount: {
      type: Number,
    },
    outstandingAmount: {
      type: Number,
      default: 0,
    },
    voidedAt: {
      type: Date,
      default: null,
    },
    voidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    voidReason: {
      type: String,
      default: '',
    },
    refundRequired: {
      type: Boolean,
      default: false,
    },
    refundRequiredAt: {
      type: Date,
      default: null,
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
      default: null,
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
    stockRestored: {
      type: Boolean,
      default: false,
    },
    restockResolved: {
      type: Boolean,
      default: false,
    },
    restockDisposition: {
      type: String,
      enum: [
        'none',
        'pending_inspection',
        'sellable_restocked',
        'partial_restocked',
        'mixed_no_restock',
        'damaged',
        'lost',
        'unreturned',
        'manual_reconciliation',
      ],
      default: 'none',
    },
    restockSummary: {
      sellableQty: { type: Number, default: 0 },
      damagedQty: { type: Number, default: 0 },
      lostQty: { type: Number, default: 0 },
      unreturnedQty: { type: Number, default: 0 },
      restockedQty: { type: Number, default: 0 },
    },
    restockedAt: {
      type: Date,
      default: null,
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

localSaleSchema.index({ status: 1, saleDate: -1 });
localSaleSchema.index({ refundedAt: -1 });
localSaleSchema.index({ voidedAt: -1 });

const LocalSale = mongoose.models.LocalSale || mongoose.model('LocalSale', localSaleSchema);

export default LocalSale;
