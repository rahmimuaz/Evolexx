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
  },
  {
    timestamps: true,
  }
);

const LocalSale = mongoose.model('LocalSale', localSaleSchema);

export default LocalSale;
