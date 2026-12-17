import Product from '../models/Product.js';
import { computeActiveVariationStock, sameAttributes } from '../utils/productSelection.js';
import { movementKey, recordInventoryMovement, stockOf, systemActor } from './inventoryMovements.js';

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

  const movementType = options.movementType || 'order_declined';
  const refType = options.referenceType || 'Order';
  const actor = options.actor || systemActor();
  let itemIndex = -1;
  for (const item of order.orderItems || []) {
    itemIndex += 1;
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw manualReconciliationError('Invalid historical order quantity; manual reconciliation required.');
    }
    const product = await Product.findById(item.product?._id || item.product).session(session);
    if (!product) {
      throw manualReconciliationError('Product missing; manual inventory reconciliation required.');
    }
    let movementVariation = null;
    let previousQuantity;
    if (hasVariationAttributes(item.selectedVariation)) {
      if (!product.hasVariations || !Array.isArray(product.variations)) {
        throw manualReconciliationError('Product variation configuration changed; manual inventory reconciliation required.');
      }
      const variation = product.variations.find(v => sameAttributes(v.attributes, item.selectedVariation.attributes));
      if (!variation) {
        throw manualReconciliationError('Variation missing; manual inventory reconciliation required.');
      }
      movementVariation = variation;
      previousQuantity = stockOf(product, variation);
      variation.stock += item.quantity;
      product.stock = computeActiveVariationStock(product.variations);
    } else {
      if (product.hasVariations) {
        throw manualReconciliationError('Product converted to variations; manual inventory reconciliation required.');
      }
      previousQuantity = stockOf(product, null);
      product.stock += item.quantity;
    }
    product.stockRevision = (product.stockRevision || 0) + 1;
    await product.save({ session });
    await recordInventoryMovement({
      product,
      variation: movementVariation,
      previousQuantity,
      resultingQuantity: previousQuantity + item.quantity,
      movementType,
      reason: options.reason || movementType.replace(/_/g, ' '),
      reference: { type: refType, id: order._id, number: order.orderNumber, itemIndex },
      actor,
      idempotencyKey: movementKey(movementType, refType, order._id, product, movementVariation, itemIndex),
    }, session);
  }

  order.stockRestored = true;
  return { restored: true, alreadyRestored: false };
}
