import Product from '../models/Product.js';
import { sameAttributes } from '../utils/productSelection.js';

const manualReconciliationError = (message) =>
  Object.assign(new Error(message), { statusCode: 409, manualReconciliation: true });

const hasVariationAttributes = (selectedVariation) => {
  const attrs = selectedVariation?.attributes;
  if (!attrs) return false;
  if (attrs instanceof Map) return attrs.size > 0;
  return typeof attrs === 'object' && Object.keys(attrs).length > 0;
};

/**
 * Restores product or exact-variation inventory once inside a database session.
 */
export async function restoreStock(order, session, options = {}) {
  // Prevent double restoration and respect legacy terminal orders that already restored stock.
  if (order.stockRestored) return { restored: false, alreadyRestored: true };
  if (!options.allowTerminalStatus && ['declined', 'denied', 'cancelled'].includes(order.status)) {
    return { restored: false, alreadyRestored: true };
  }

  for (const item of order.orderItems || []) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw manualReconciliationError('Invalid historical order quantity; manual reconciliation required.');
    }
    const product = await Product.findById(item.product?._id || item.product).session(session);
    if (!product) {
      throw manualReconciliationError('Product missing; manual inventory reconciliation required.');
    }
    if (hasVariationAttributes(item.selectedVariation)) {
      if (!product.hasVariations || !Array.isArray(product.variations)) {
        throw manualReconciliationError('Product variation configuration changed; manual inventory reconciliation required.');
      }
      const variation = product.variations.find(v => sameAttributes(v.attributes, item.selectedVariation.attributes));
      if (!variation) {
        throw manualReconciliationError('Variation missing; manual inventory reconciliation required.');
      }
      variation.stock += item.quantity;
      product.stock = product.variations.reduce((sum, v) => sum + v.stock, 0);
    } else {
      if (product.hasVariations) {
        throw manualReconciliationError('Product converted to variations; manual inventory reconciliation required.');
      }
      product.stock += item.quantity;
    }
    await product.save({ session });
  }

  order.stockRestored = true;
  return { restored: true, alreadyRestored: false };
}
