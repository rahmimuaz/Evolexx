export const badRequest = message => Object.assign(new Error(message), { statusCode: 400 });

export const NON_PUBLIC_PRODUCT_STATUSES = Object.freeze([
  'inactive',
  'archived',
  'draft',
  'private',
  'unpublished',
  'deleted',
  'hidden',
]);

export const PUBLIC_PRODUCT_QUERY = Object.freeze({
  isActive: { $ne: false },
  status: { $nin: NON_PUBLIC_PRODUCT_STATUSES },
  $or: [{ archivedAt: { $exists: false } }, { archivedAt: null }],
});

export const isProductPubliclyVisible = (product) => {
  if (!product || typeof product !== 'object') return false;
  if (product.isActive === false || product.isPublished === false || product.published === false || product.isVisible === false) {
    return false;
  }
  if (product.isDraft === true || product.isDeleted === true) return false;
  if (product.archivedAt != null || product.deletedAt != null) return false;
  if (typeof product.status === 'string' && NON_PUBLIC_PRODUCT_STATUSES.includes(product.status.toLowerCase())) {
    return false;
  }
  return true;
};

export const attributesObject = attributes => attributes instanceof Map
  ? Object.fromEntries(attributes) : (attributes || {});

export const sameAttributes = (left, right) => {
  const a = attributesObject(left);
  const b = attributesObject(right);
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => a[key] === b[key]);
};

export const computeActiveVariationStock = (variations = []) =>
  (Array.isArray(variations) ? variations : [])
    .filter(v => v && v.isActive !== false)
    .reduce((sum, v) => sum + (Number.isFinite(Number(v.stock)) && Number(v.stock) > 0 ? Number(v.stock) : 0), 0);

export const validateQuantity = quantity => {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw badRequest('Quantity must be a positive whole number.');
  }
};

// All prices, stock and media come from the catalog, never from the request.
export const resolveSelection = (product, selectedVariation, quantity) => {
  validateQuantity(quantity);
  if (!product) throw badRequest('Product not found.');
  if (!isProductPubliclyVisible(product)) {
    throw badRequest('This product is currently unavailable for purchase.');
  }
  let variation = null;
  if (product.hasVariations) {
    variation = product.variations?.find(v =>
      sameAttributes(v.attributes, selectedVariation?.attributes));
    if (!selectedVariation?.attributes || !variation) {
      throw badRequest(`Select a valid variation for ${product.name}.`);
    }
    if (variation.isActive === false) {
      throw badRequest(`This variation is currently unavailable for purchase.`);
    }
  } else if (selectedVariation && Object.keys(attributesObject(selectedVariation.attributes)).length) {
    throw badRequest(`This product has no variations: ${product.name}.`);
  }
  const stock = variation ? variation.stock : product.stock;
  if (stock < quantity) throw badRequest(`Insufficient stock for ${product.name}. Available: ${stock}.`);
  const price = variation
    ? (variation.discountPrice ?? variation.price ?? product.discountPrice ?? product.price)
    : (product.discountPrice ?? product.price);
  if (!Number.isFinite(price) || price < 0) throw badRequest(`Invalid catalog price for ${product.name}.`);
  return {
    price,
    variation,
    selectedVariation: variation ? {
      attributes: attributesObject(variation.attributes),
      stock: variation.stock,
      price: variation.price,
      discountPrice: variation.discountPrice,
      images: [...(variation.images || [])],
    } : undefined,
  };
};
