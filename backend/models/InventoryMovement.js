import mongoose from 'mongoose';

export const INVENTORY_MOVEMENT_TYPES = Object.freeze([
  'initial_stock',
  'manual_addition',
  'manual_deduction',
  'order_reservation',
  'local_sale',
  'order_declined',
  'reservation_expired',
  'order_cancelled',
  'failed_delivery_restock',
  'return_restock',
  'pos_void_restock',
  'inventory_correction',
]);

const immutable = () => {
  throw Object.assign(new Error('Inventory movements are append-only.'), { statusCode: 500 });
};

// Append-only ledger. Rows are never updated or deleted by application code.
// Legacy stock levels with no prior history are NOT back-filled; history begins at first recorded movement.
const inventoryMovementSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    productCode: { type: String, trim: true, default: '' },
    productName: { type: String, trim: true, default: '' },
    variationId: { type: mongoose.Schema.Types.ObjectId },
    variationSku: { type: String, trim: true, default: '' },
    variationKey: { type: String, trim: true, default: '' },
    previousQuantity: { type: Number, required: true },
    quantityChange: { type: Number, required: true },
    resultingQuantity: { type: Number, required: true },
    movementType: { type: String, enum: INVENTORY_MOVEMENT_TYPES, required: true, index: true },
    reason: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' },
    reference: {
      type: { type: String, enum: ['Order', 'ToBeShipped', 'ReturnRequest', 'LocalSale', 'Product', 'System'], default: 'Product' },
      id: { type: mongoose.Schema.Types.ObjectId },
      number: { type: String, trim: true, default: '' },
      itemIndex: { type: Number },
    },
    actor: {
      type: { type: String, enum: ['admin', 'user', 'system'], default: 'system' },
      id: { type: mongoose.Schema.Types.ObjectId },
    },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

inventoryMovementSchema.index({ product: 1, createdAt: -1 });
inventoryMovementSchema.index({ product: 1, variationId: 1, createdAt: -1 });
inventoryMovementSchema.index({ variationSku: 1 });
inventoryMovementSchema.index({ productCode: 1 });
inventoryMovementSchema.index({ 'reference.number': 1 });
inventoryMovementSchema.index({ 'reference.id': 1 });

inventoryMovementSchema.pre('save', async function guardSave() {
  if (!this.isNew) throw Object.assign(new Error('Inventory movements are append-only.'), { statusCode: 500 });
});
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
  inventoryMovementSchema.pre(op, immutable);
}

const InventoryMovement = mongoose.models.InventoryMovement || mongoose.model('InventoryMovement', inventoryMovementSchema);
export default InventoryMovement;
