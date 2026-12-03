import { badRequest } from './productSelection.js';
export function validateReturnItems(orderItems, items, previous = []) {
  if (!Array.isArray(items) || !items.length || items.length > orderItems.length) throw badRequest('Select valid items to return.');
  const used = new Map();
  for (const prior of previous) for (const item of prior.items) {
    if (!Number.isInteger(item.orderItemIndex)) throw badRequest('A previous return requires staff review before another return.');
    used.set(item.orderItemIndex, (used.get(item.orderItemIndex) || 0) + item.quantity);
  }
  const seen = new Set();
  return items.map(item => {
    const idx = item.orderItemIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= orderItems.length || seen.has(idx)) throw badRequest('Invalid or duplicate order item.');
    seen.add(idx);
    const original = orderItems[idx];
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > original.quantity - (used.get(idx) || 0)) throw badRequest('Return quantity exceeds remaining purchased quantity.');
    return { orderItemIndex: idx, product: original.product?._id || original.product, name: original.name || original.product?.name || 'Product', quantity: item.quantity, price: original.price };
  });
}
