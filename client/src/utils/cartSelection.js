const getVariation = item => item.product?.variations?.find(variation => {
  const expected = variation.attributes || {};
  const selected = item.selectedVariation?.attributes || {};
  return Object.keys(expected).length === Object.keys(selected).length &&
    Object.keys(expected).every(key => expected[key] === selected[key]);
});

export const getItemPrice = item => {
  const product = item.product;
  if (!product) return 0;
  if (product.hasVariations) {
    const variation = getVariation(item);
    return variation
      ? (variation.discountPrice ?? variation.price ?? product.discountPrice ?? product.price ?? 0)
      : 0;
  }
  return product.discountPrice ?? product.price ?? 0;
};

export const getItemStock = item => item.product?.hasVariations
  ? (getVariation(item)?.stock ?? 0) : (item.product?.stock ?? 0);
