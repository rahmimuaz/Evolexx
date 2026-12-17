import Product from '../models/Product.js';
import {
  buildCanonicalVariationKey,
  buildUniqueVariationSku,
  generateNextProductCode,
} from '../utils/productCodes.js';

const nonEmptyTrimmed = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');

/**
 * Inspects products and variation SKUs, plans EVX-BRAND-0001 identifiers and
 * variation SKUs without mutating legacy IDs/prices/stock, and optionally
 * applies the idempotent backfill when zero conflicts exist.
 */
export async function runProductSkuBackfill({ ProductModel = Product, dryRun = true } = {}) {
  const products = await ProductModel.find({})
    .select('_id productId productCode name details variations hasVariations createdAt')
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  const seenExistingCodes = new Map();
  const seenExistingSkus = new Map();
  const reservedCodes = new Set();
  const usedSkus = new Set();
  const duplicateProductCodes = [];
  const duplicateVariationSkus = [];
  const duplicateVariationAttributes = [];

  let emptyProductCodeCount = 0;
  let emptyVariationSkuCount = 0;

  // Pass 1: Inventory existing codes/SKUs and detect conflicts before planning.
  for (const product of products) {
    const existingCode = nonEmptyTrimmed(product.productCode).toUpperCase();
    if (!existingCode) {
      emptyProductCodeCount += 1;
    } else {
      reservedCodes.add(existingCode);
      if (seenExistingCodes.has(existingCode)) {
        duplicateProductCodes.push({
          productCode: existingCode,
          firstProductId: String(seenExistingCodes.get(existingCode)),
          conflictingProductId: String(product._id),
        });
      } else {
        seenExistingCodes.set(existingCode, product._id);
      }
    }

    const perProductKeys = new Set();
    for (let idx = 0; idx < (product.variations || []).length; idx += 1) {
      const v = product.variations[idx];
      const existingSku = nonEmptyTrimmed(v?.sku).toUpperCase();
      if (!existingSku) {
        emptyVariationSkuCount += 1;
      } else {
        usedSkus.add(existingSku);
        if (seenExistingSkus.has(existingSku)) {
          duplicateVariationSkus.push({
            sku: existingSku,
            firstProductId: String(seenExistingSkus.get(existingSku)),
            conflictingProductId: String(product._id),
            variationIndex: idx,
          });
        } else {
          seenExistingSkus.set(existingSku, product._id);
        }
      }

      if (v?.attributes) {
        try {
          const vKey = buildCanonicalVariationKey(v.attributes);
          if (perProductKeys.has(vKey)) {
            duplicateVariationAttributes.push({
              productId: String(product._id),
              productName: product.name,
              variationKey: vKey,
              variationIndex: idx,
            });
          } else {
            perProductKeys.add(vKey);
          }
        } catch {
          duplicateVariationAttributes.push({
            productId: String(product._id),
            productName: product.name,
            reason: 'invalid_variation_attributes',
            variationIndex: idx,
          });
        }
      }
    }
  }

  const plannedUpdates = [];
  let skippedCount = 0;

  // Pass 2: Plan missing productCodes, variationKeys, and variation SKUs deterministically.
  for (const product of products) {
    const setOps = {};
    let effectiveCode = nonEmptyTrimmed(product.productCode).toUpperCase();
    if (!effectiveCode) {
      effectiveCode = await generateNextProductCode(ProductModel, product, { reservedCodes });
      setOps.productCode = effectiveCode;
    }

    const variationPlans = [];
    for (let idx = 0; idx < (product.variations || []).length; idx += 1) {
      const v = product.variations[idx];
      const existingSku = nonEmptyTrimmed(v?.sku).toUpperCase();
      const existingKey = nonEmptyTrimmed(v?.variationKey);
      let nextKey = existingKey;
      if (!nextKey && v?.attributes) {
        try {
          nextKey = buildCanonicalVariationKey(v.attributes);
          setOps[`variations.${idx}.variationKey`] = nextKey;
        } catch {
          nextKey = '';
        }
      }

      let nextSku = existingSku;
      if (!nextSku) {
        nextSku = buildUniqueVariationSku(effectiveCode, v?.attributes || {}, usedSkus);
        setOps[`variations.${idx}.sku`] = nextSku;
      }

      if (setOps[`variations.${idx}.sku`] || setOps[`variations.${idx}.variationKey`]) {
        variationPlans.push({
          variationIndex: idx,
          variationId: v?._id ? String(v._id) : null,
          sku: nextSku,
          variationKey: nextKey || null,
        });
      }
    }

    if (Object.keys(setOps).length === 0) {
      skippedCount += 1;
      continue;
    }

    plannedUpdates.push({
      _id: String(product._id),
      productId: product.productId,
      name: product.name,
      productCode: effectiveCode,
      variations: variationPlans,
      setOps,
    });
  }

  const conflicts = [
    ...duplicateProductCodes.map(c => ({ type: 'duplicate_product_code', ...c })),
    ...duplicateVariationSkus.map(c => ({ type: 'duplicate_variation_sku', ...c })),
    ...duplicateVariationAttributes.map(c => ({ type: 'duplicate_variation_attributes', ...c })),
  ];

  const indexReadiness = {
    totalProducts: products.length,
    emptyProductCodeCount,
    emptyVariationSkuCount,
    duplicateProductCodes: duplicateProductCodes.length,
    duplicateVariationSkus: duplicateVariationSkus.length,
    duplicateVariationAttributes: duplicateVariationAttributes.length,
    requiresPartialUniqueIndex: emptyProductCodeCount > 0 || emptyVariationSkuCount > 0,
    safeForPartialUniqueIndex: duplicateProductCodes.length === 0 && duplicateVariationSkus.length === 0,
  };

  let updatedCount = 0;
  if (!dryRun) {
    if (conflicts.length > 0) {
      const error = new Error('SKU backfill aborted: existing identifier conflicts must be resolved first.');
      error.statusCode = 409;
      error.conflicts = conflicts;
      throw error;
    }
    for (const plan of plannedUpdates) {
      const res = await ProductModel.updateOne({ _id: plan._id }, { $set: plan.setOps });
      if (res?.modifiedCount === 1) updatedCount += 1;
    }
  }

  return {
    dryRun: Boolean(dryRun),
    scanned: products.length,
    plannedCount: plannedUpdates.length,
    updatedCount,
    skippedCount,
    conflicts,
    indexReadiness,
    plannedUpdates: plannedUpdates.map(({ setOps: _setOps, ...summary }) => summary),
  };
}
