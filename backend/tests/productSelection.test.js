import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSelection, sameAttributes } from '../utils/productSelection.js';

const product = { name: 'Phone', price: 100, discountPrice: 90, stock: 5 };
const variable = { ...product, hasVariations: true, variations: [
  { attributes: new Map([['color', 'blue'], ['storage', '256GB']]), stock: 2, price: 150, discountPrice: 140, images: ['catalog.jpg'] },
] };

test('uses catalog discounts and preserves higher-priced variation overrides', () => {
  assert.equal(resolveSelection(product, null, 1).price, 90);
  const result = resolveSelection(variable, {
    attributes: { storage: '256GB', color: 'blue' }, price: 1, discountPrice: -100,
    stock: 1000, images: ['forged.jpg'],
  }, 2);
  assert.equal(result.price, 140);
  assert.equal(result.selectedVariation.stock, 2);
  assert.deepEqual(result.selectedVariation.images, ['catalog.jpg']);
});

test('requires a complete, exact variation and rejects missing or forged selections', () => {
  for (const selection of [null, { attributes: { color: 'blue' } },
    { attributes: { color: 'red', storage: '256GB' } },
    { attributes: { color: 'blue', storage: '256GB', extra: 'value' } }]) {
    assert.throws(() => resolveSelection(variable, selection, 1), /valid variation/);
  }
  assert.throws(() => resolveSelection(product, { attributes: { color: 'blue' } }, 1), /no variations/);
});

test('rejects invalid quantities and insufficient stock', () => {
  for (const quantity of [0, -1, 1.5, '2', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => resolveSelection(product, null, quantity), /positive whole number/);
  }
  assert.throws(() => resolveSelection(product, null, 6), /Insufficient stock/);
  assert.throws(() => resolveSelection(variable, { attributes: { color: 'blue', storage: '256GB' } }, 3), /Insufficient stock/);
});

test('compares Map and object attributes without merging different variations', () => {
  assert.ok(sameAttributes(new Map([['color', 'blue']]), { color: 'blue' }));
  assert.ok(!sameAttributes({ color: 'blue' }, { color: 'red' }));
  assert.ok(!sameAttributes({ color: 'blue' }, {}));
});
