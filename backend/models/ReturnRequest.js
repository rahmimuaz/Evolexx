// ReturnRequest.js - Product return requests, physical inspection, restocking & refund tracking
import mongoose from 'mongoose';

export const RETURN_REQUEST_STATUSES = Object.freeze([
  'pending',
  'approved',
  'rejected',
  'awaiting_return',
  'received',
  'inspected',
  'refund_required',
  'refunded',
  'completed',
]);

const returnRequestSchema = mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: false,
    },
    toBeShippedId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ToBeShipped',
      required: false,
    },
    orderType: {
      type: String,
      enum: ['Order', 'ToBeShipped'],
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    orderNumber: {
      type: String,
      required: true,
    },
    items: [
      {
        orderItemIndex: { type: Number, min: 0 },
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        productCode: { type: String, trim: true },
        name: { type: String, required: true },
        image: { type: String, default: '' },
        quantity: { type: Number, required: true },
        price: { type: Number, required: true },
        selectedVariation: {
          attributes: {
            type: Map,
            of: String,
          },
          variationKey: { type: String, trim: true },
          sku: { type: String, trim: true },
          price: Number,
          discountPrice: Number,
        },
        serialNumbers: [{ type: String, trim: true }],
        inspection: {
          sellableQty: { type: Number, default: 0 },
          damagedQty: { type: Number, default: 0 },
          lostQty: { type: Number, default: 0 },
          notReturnedQty: { type: Number, default: 0 },
          restockedQty: { type: Number, default: 0 },
          manualReconciliationRequired: { type: Boolean, default: false },
          manualReconciliationReason: { type: String, default: '' },
          notes: { type: String, default: '' },
          inspectedAt: { type: Date, default: null },
        },
      },
    ],
    reason: {
      type: String,
      enum: ['defective', 'wrong_item', 'changed_mind', 'not_as_described', 'other'],
      required: true,
    },
    description: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: RETURN_REQUEST_STATUSES,
      default: 'pending',
    },
    inspectionStatus: {
      type: String,
      enum: ['pending', 'inspected', 'manual_reconciliation'],
      default: 'pending',
    },
    inspectionSummary: {
      sellableQty: { type: Number, default: 0 },
      damagedQty: { type: Number, default: 0 },
      lostQty: { type: Number, default: 0 },
      notReturnedQty: { type: Number, default: 0 },
      restockedQty: { type: Number, default: 0 },
    },
    inspectedAt: { type: Date, default: null },
    inspectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    inspectionNotes: { type: String, default: '' },
    restockResolved: { type: Boolean, default: false },
    stockRestored: { type: Boolean, default: false },
    restockDisposition: {
      type: String,
      enum: [
        'none',
        'pending_inspection',
        'sellable_restocked',
        'partial_restocked',
        'damaged',
        'lost',
        'not_returned',
        'mixed_no_restock',
        'manual_reconciliation',
      ],
      default: 'none',
    },
    restockedAt: { type: Date, default: null },
    restockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    manualReconciliationRequired: { type: Boolean, default: false },
    manualReconciliationReason: { type: String, default: '' },
    refundRequired: { type: Boolean, default: false },
    refundStatus: {
      type: String,
      enum: ['none', 'required', 'issued'],
      default: 'none',
    },
    eligibleRefundAmount: {
      type: Number,
      default: 0,
    },
    totalRefundAmount: {
      type: Number,
      default: 0,
    },
    refundedAmount: {
      type: Number,
      default: 0,
    },
    refundedAt: {
      type: Date,
      default: null,
    },
    refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    refundReference: { type: String, default: '' },
    refundNotes: { type: String, default: '' },
    lostRefundAuthorized: { type: Boolean, default: false },
    lostRefundAuthorizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    lostRefundAuthorizedAt: { type: Date, default: null },
    lostRefundAuthorizationReason: { type: String, default: '' },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    rejectedAt: { type: Date, default: null },
    rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    rejectionReason: { type: String, default: '' },
    awaitingReturnAt: { type: Date, default: null },
    receivedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    adminNotes: { type: String, default: '' },
  },
  { timestamps: true }
);

returnRequestSchema.index({ orderNumber: 1, createdAt: -1 });
returnRequestSchema.index({ user: 1, createdAt: -1 });
returnRequestSchema.index({ status: 1, createdAt: -1 });
returnRequestSchema.index({ refundStatus: 1, refundedAt: -1 });
returnRequestSchema.index({ orderId: 1 });
returnRequestSchema.index({ toBeShippedId: 1 });

const ReturnRequest = mongoose.models.ReturnRequest || mongoose.model('ReturnRequest', returnRequestSchema);
export default ReturnRequest;
