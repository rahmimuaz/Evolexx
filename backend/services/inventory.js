import Product from '../models/Product.js';
import { sameAttributes, badRequest } from '../utils/productSelection.js';
export async function restoreStock(order, session) {
  // Older declined orders already restored inventory before this field existed.
  if (order.stockRestored || ['declined', 'denied'].includes(order.status)) return;
  for (const item of order.orderItems) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) throw badRequest('Invalid historical order quantity; manual reconciliation required.');
    const product = await Product.findById(item.product?._id || item.product).session(session);
    if (!product) throw badRequest('Product missing; manual inventory reconciliation required.');
    if (item.selectedVariation?.attributes && product.hasVariations) {
      const variation = product.variations.find(v => sameAttributes(v.attributes, item.selectedVariation.attributes));
      if (!variation) throw badRequest('Variation missing; manual inventory reconciliation required.');
      variation.stock += item.quantity;
      product.stock = product.variations.reduce((sum, v) => sum + v.stock, 0);
    } else product.stock += item.quantity;
    await product.save({ session });
  }
  order.stockRestored = true;
}
