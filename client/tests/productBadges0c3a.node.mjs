import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getProductBadges,
  isProductNewArrival,
  resolveProductOffer,
} from '../src/utils/productBadges.js';

test('resolveProductOffer calculates discount percentage and active variation stock', () => {
  const product = {
    _id: 'p1',
    price: 10000,
    discountPrice: 0,
    stock: 20,
    isActive: true,
    variations: [
      { _id: 'v1', price: 10000, discountPrice: 8000, stock: 0, isActive: true },
      { _id: 'v2', price: 12000, discountPrice: 9000, stock: 4, isActive: true },
      { _id: 'v3', price: 5000, discountPrice: 2500, stock: 10, isActive: false },
    ],
  };

  const defaultOffer = resolveProductOffer(product);
  assert.equal(defaultOffer.regularPrice, 12000);
  assert.equal(defaultOffer.effectivePrice, 9000);
  assert.equal(defaultOffer.savePct, 25);
  assert.equal(defaultOffer.stock, 4);
  assert.equal(defaultOffer.isAvailable, true);

  const oosOffer = resolveProductOffer(product, product.variations[0]);
  assert.equal(oosOffer.savePct, 20);
  assert.equal(oosOffer.stock, 0);
  assert.equal(oosOffer.isAvailable, false);

  const inactiveVarOffer = resolveProductOffer(product, product.variations[2]);
  assert.equal(inactiveVarOffer.stock, 0);
  assert.equal(inactiveVarOffer.isAvailable, false);
});

test('getProductBadges prioritizes Out of Stock, Low Stock, Save X%, Best Seller, Featured, New Arrival without clutter', () => {
  const now = Date.parse('2026-12-18T00:00:00Z');
  const hotProduct = {
    _id: 'p2',
    price: 20000,
    discountPrice: 15000,
    stock: 3,
    bestSeller: true,
    featured: true,
    createdAt: '2026-12-10T00:00:00Z',
  };

  const cardBadges = getProductBadges(hotProduct, { max: 2, nowMs: now });
  assert.deepEqual(
    cardBadges.map((b) => b.label),
    ['Low Stock', 'Save 25%']
  );

  const detailBadges = getProductBadges(hotProduct, { max: 3, nowMs: now });
  assert.deepEqual(
    detailBadges.map((b) => b.label),
    ['Low Stock', 'Save 25%', 'Best Seller']
  );

  const oosProduct = {
    _id: 'p3',
    price: 10000,
    stock: 0,
    featured: true,
    newArrival: true,
  };
  assert.deepEqual(
    getProductBadges(oosProduct, { max: 3, nowMs: now }).map((b) => b.label),
    ['Out of Stock', 'Featured', 'New Arrival']
  );

  assert.equal(isProductNewArrival({ createdAt: '2026-01-01T00:00:00Z' }, now), false);
  assert.equal(isProductNewArrival({ createdAt: '2026-12-01T00:00:00Z' }, now), true);
});
