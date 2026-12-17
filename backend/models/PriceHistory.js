import mongoose from 'mongoose';

const immutable = () => {
  throw Object.assign(new Error('Price history is append-only.'), { statusCode: 500 });
};

// Append-only price ledger. Historical order prices are stored on orders and are never derived from this collection.
const priceHistorySchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    productCode: { type: String, trim: true, default: '' },
    productName: { type: String, trim: true, default: '' },
    variationId: { type: mongoose.Schema.Types.ObjectId },
    variationSku: { type: String, trim: true, default: '' },
    variationKey: { type: String, trim: true, default: '' },
    scope: { type: String, enum: ['product', 'variation'], required: true },
    changeSource: { type: String, enum: ['product_created', 'product_edit', 'quick_price'], required: true },
    // null previous values indicate "no prior price" (creation or newly added variation); never a guess.
    previousPrice: { type: Number, default: null },
    newPrice: { type: Number, default: null },
    previousDiscountPrice: { type: Number, default: null },
    newDiscountPrice: { type: Number, default: null },
    previousEffectivePrice: { type: Number, default: null },
    newEffectivePrice: { type: Number, default: null },
    reason: { type: String, trim: true, default: '' },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    priceRevision: { type: Number },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

priceHistorySchema.index({ product: 1, createdAt: -1 });
priceHistorySchema.index({ product: 1, variationId: 1, createdAt: -1 });
priceHistorySchema.index({ variationSku: 1 });
priceHistorySchema.index({ productCode: 1 });

priceHistorySchema.pre('save', async function guardSave() {
  if (!this.isNew) throw Object.assign(new Error('Price history is append-only.'), { statusCode: 500 });
});
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
  priceHistorySchema.pre(op, immutable);
}

const PriceHistory = mongoose.models.PriceHistory || mongoose.model('PriceHistory', priceHistorySchema);
export default PriceHistory;
