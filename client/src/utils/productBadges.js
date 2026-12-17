const NEW_ARRIVAL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_LOW_STOCK_THRESHOLD = 5;

function toFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function isProductNewArrival(product, nowMs = Date.now()) {
  if (!product) return false;
  if (product.newArrival === true || product.isNewArrival === true) return true;
  if (!product.createdAt) return false;
  const createdMs = new Date(product.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs >= 0 && nowMs - createdMs <= NEW_ARRIVAL_WINDOW_MS;
}

export function resolveProductOffer(product, selectedVariation = null) {
  if (!product) {
    return {
      regularPrice: 0,
      effectivePrice: 0,
      hasDiscount: false,
      savePct: 0,
      stock: 0,
      isAvailable: false,
      lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD,
    };
  }

  const variations = Array.isArray(product.variations)
    ? product.variations.filter((v) => v && v.isActive !== false)
    : [];

  let offerSource = selectedVariation;
  if (!offerSource && variations.length > 0) {
    offerSource =
      variations.find((v) => toFiniteNumber(v.stock, 0) > 0) || variations[0];
  }

  const rawRegular = offerSource
    ? toFiniteNumber(offerSource.price ?? product.price, 0)
    : toFiniteNumber(product.price, 0);
  const rawDiscount = offerSource
    ? toFiniteNumber(offerSource.discountPrice, 0)
    : toFiniteNumber(product.discountPrice, 0);

  const hasDiscount = rawRegular > 0 && rawDiscount > 0 && rawDiscount < rawRegular;
  const effectivePrice = hasDiscount ? rawDiscount : rawRegular;
  const savePct = hasDiscount
    ? Math.max(1, Math.round(((rawRegular - rawDiscount) / rawRegular) * 100))
    : 0;

  let stock;
  if (selectedVariation) {
    stock =
      selectedVariation.isActive === false
        ? 0
        : Math.max(0, toFiniteNumber(selectedVariation.stock, 0));
  } else if (variations.length > 0) {
    stock = variations.reduce(
      (sum, v) => sum + Math.max(0, toFiniteNumber(v.stock, 0)),
      0
    );
  } else {
    stock = Math.max(0, toFiniteNumber(product.stock, 0));
  }

  const isProductActive =
    product.isActive !== false && product.isArchived !== true;
  const isAvailable = isProductActive && stock > 0;
  const lowStockThreshold = Math.max(
    1,
    toFiniteNumber(product.lowStockThreshold, DEFAULT_LOW_STOCK_THRESHOLD)
  );

  return {
    regularPrice: rawRegular,
    effectivePrice,
    hasDiscount,
    savePct,
    stock,
    isAvailable,
    lowStockThreshold,
  };
}

export function getProductBadges(
  product,
  { selectedVariation = null, max = 2, nowMs = Date.now() } = {}
) {
  if (!product || max <= 0) return [];

  const offer = resolveProductOffer(product, selectedVariation);
  const candidates = [];

  if (!offer.isAvailable) {
    candidates.push({
      key: 'out-of-stock',
      label: 'Out of Stock',
      tone: 'muted',
    });
  } else if (offer.stock > 0 && offer.stock <= offer.lowStockThreshold) {
    candidates.push({
      key: 'low-stock',
      label: 'Low Stock',
      tone: 'warning',
    });
  }

  if (offer.hasDiscount && offer.savePct >= 1) {
    candidates.push({
      key: 'save-pct',
      label: `Save ${offer.savePct}%`,
      tone: 'sale',
    });
  } else if (offer.hasDiscount) {
    candidates.push({
      key: 'on-sale',
      label: 'On Sale',
      tone: 'sale',
    });
  }

  if (product.bestSeller === true) {
    candidates.push({
      key: 'best-seller',
      label: 'Best Seller',
      tone: 'accent',
    });
  }

  if (product.featured === true) {
    candidates.push({
      key: 'featured',
      label: 'Featured',
      tone: 'info',
    });
  }

  if (isProductNewArrival(product, nowMs)) {
    candidates.push({
      key: 'new-arrival',
      label: 'New Arrival',
      tone: 'fresh',
    });
  }

  return candidates.slice(0, max);
}
