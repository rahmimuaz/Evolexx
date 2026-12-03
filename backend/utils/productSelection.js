export const badRequest = message => Object.assign(new Error(message), { statusCode: 400 });

export const attributesObject = attributes => attributes instanceof Map
  ? Object.fromEntries(attributes) : (attributes || {});

export const sameAttributes = (left, right) => {
  const a = attributesObject(left);
  const b = attributesObject(right);
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => a[key] === b[key]);
};

export const validateQuantity = quantity => {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw badRequest('Quantity must be a positive whole number.');
  }
};

// All prices, stock and media come from the catalog, never from the request.
export const resolveSelection = (product, selectedVariation, quantity) => {
  validateQuantity(quantity);
  if (!product) throw badRequest('Product not found.');
  let variation = null;
  if (product.hasVariations) {
    variation = product.variations?.find(v =>
      sameAttributes(v.attributes, selectedVariation?.attributes));
    if (!selectedVariation?.attributes || !variation) {
      throw badRequest(`Select a valid variation for ${product.name}.`);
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
