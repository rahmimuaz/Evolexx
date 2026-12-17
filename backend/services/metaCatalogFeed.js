import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import Product from '../models/Product.js';

const APPROVED_HOSTS = new Set(['evolexx.lk', 'www.evolexx.lk']);
const DEFAULT_SITE_ORIGIN = 'https://www.evolexx.lk';
const DEFAULT_CACHE_TTL_MS = 60_000;
const MAX_CACHE_TTL_MS = 300_000;
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const VALID_GTIN_RE = /^\d{8}$|^\d{12,14}$/;
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

export const META_CATALOG_COLUMNS = Object.freeze([
  'id',
  'title',
  'description',
  'availability',
  'condition',
  'price',
  'sale_price',
  'link',
  'image_link',
  'additional_image_link',
  'brand',
  'google_product_category',
  'mpn',
  'gtin',
]);

// Defensive filter for optional publication/visibility fields if added in MongoDB documents.
export const PUBLIC_PRODUCT_FILTER = Object.freeze({
  isPublished: { $ne: false },
  published: { $ne: false },
  isActive: { $ne: false },
  isVisible: { $ne: false },
  isDraft: { $ne: true },
  isDeleted: { $ne: true },
  archivedAt: null,
  $or: [{ deletedAt: { $exists: false } }, { deletedAt: null }],
  status: { $nin: ['inactive', 'archived', 'draft', 'private', 'unpublished', 'deleted', 'hidden'] },
});

// Strict projection: never selects reviews, wholesale costs, margins, or internal operational fields.
export const PUBLIC_PRODUCT_PROJECTION = Object.freeze({
  _id: 1,
  productCode: 1,
  barcode: 1,
  gtin: 1,
  mpn: 1,
  modelNumber: 1,
  status: 1,
  isActive: 1,
  archivedAt: 1,
  name: 1,
  slug: 1,
  category: 1,
  mainCategory: 1,
  subcategory: 1,
  price: 1,
  discountPrice: 1,
  description: 1,
  longDescription: 1,
  images: 1,
  hasVariations: 1,
  variations: 1,
  variants: 1,
  stock: 1,
  details: 1,
  displayOrder: 1,
  createdAt: 1,
});

// Explicit Google Product Taxonomy mappings for unambiguous EVOLEXX categories only.
export const GOOGLE_PRODUCT_CATEGORY_MAP = Object.freeze({
  'Mobile Phone': 'Electronics > Communications > Telephony > Mobile Phones',
  'Preowned Phones': 'Electronics > Communications > Telephony > Mobile Phones',
  Laptops: 'Electronics > Computers > Laptops',
  'Preowned Laptops': 'Electronics > Computers > Laptops',
  Tablets: 'Electronics > Computers > Tablet Computers',
  'Preowned Tablets': 'Electronics > Computers > Tablet Computers',
  'Phone Covers': 'Electronics > Communications > Telephony > Mobile Phone Accessories > Mobile Phone Cases',
  Chargers: 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers',
  'Power Banks': 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers',
  Headphones: 'Electronics > Audio > Audio Components > Headphones & Headsets > Headphones',
  Earbuds: 'Electronics > Audio > Audio Components > Headphones & Headsets > Headphones',
  Smartwatches: 'Electronics > Electronics Accessories > Clocks > Smartwatches',
  Speakers: 'Electronics > Audio > Audio Components > Speakers',
  'Screen Protectors': 'Electronics > Communications > Telephony > Mobile Phone Accessories',
  Cables: 'Electronics > Electronics Accessories > Cables',
});

const PREOWNED_CATEGORIES = new Set(['Pre-owned Devices', 'Preowned Phones', 'Preowned Laptops', 'Preowned Tablets']);

export const normalizeSiteOrigin = (rawOrigin) => {
  try {
    const parsed = new URL(rawOrigin || DEFAULT_SITE_ORIGIN);
    if (parsed.protocol === 'https:' && APPROVED_HOSTS.has(parsed.hostname)) {
      return `https://${parsed.hostname}`;
    }
  } catch { /* Fall back to canonical storefront origin. */ }
  return DEFAULT_SITE_ORIGIN;
};

const normalizeText = (value) => {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

export const stripMarkup = (value) => {
  if (typeof value !== 'string') return '';
  const plain = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
  return normalizeText(plain);
};

export const isValidPublicHttpsUrl = (raw) => {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (isIP(host) !== 0 || host.startsWith('[')) return false;
    return host.includes('.');
  } catch {
    return false;
  }
};

export const sanitizeCsvCell = (value, { formulaGuard = true } = {}) => {
  let str = value == null ? '' : String(value);
  str = str.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (formulaGuard && str && FORMULA_PREFIX_RE.test(str.trimStart())) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export const formatLkrPrice = (amount) => `${(Math.round(amount * 100) / 100).toFixed(2)} LKR`;

const validPositive = (value) => (
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1e9 ? value : undefined
);

const validNonNegative = (value) => (
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
);

export const resolveProductStock = (product) => {
  if (product?.hasVariations && Array.isArray(product.variations) && product.variations.length > 0) {
    return product.variations
      .filter(v => v && v.isActive !== false)
      .reduce((sum, v) => sum + validNonNegative(Number(v?.stock)), 0);
  }
  if (Array.isArray(product?.variants) && product.variants.length > 0 && validNonNegative(Number(product.stock)) === 0) {
    return product.variants.reduce((sum, v) => sum + validNonNegative(Number(v?.stock)), 0);
  }
  return validNonNegative(Number(product?.stock));
};

/**
 * Resolve regular price, sale price, and availability from the exact same eligible offer.
 * For variation products, selects the cheapest active in-stock variation (or cheapest overall
 * active variation when all active variations are out of stock) so price, sale_price, and availability align.
 */
export const resolveProductOffer = (product) => {
  const basePrice = validPositive(product?.price);
  const baseDiscount = validPositive(product?.discountPrice);

  if (product?.hasVariations && Array.isArray(product.variations) && product.variations.length > 0) {
    const activeVars = product.variations.filter(v => v && v.isActive !== false);
    if (activeVars.length === 0) {
      if (!basePrice) return null;
      const hasDiscount = Boolean(baseDiscount && baseDiscount < basePrice);
      return {
        availability: 'out of stock',
        regularPrice: basePrice,
        salePrice: hasDiscount ? baseDiscount : undefined,
      };
    }
    const validVars = [];
    for (const v of activeVars) {
      const effective = validPositive(v?.discountPrice) ?? validPositive(v?.price) ?? baseDiscount ?? basePrice;
      const regular = validPositive(v?.price) ?? basePrice ?? effective;
      if (!effective || !regular) continue;
      validVars.push({
        stock: validNonNegative(Number(v?.stock)),
        effective,
        regular,
      });
    }
    if (validVars.length > 0) {
      const inStockVars = validVars.filter(v => v.stock > 0);
      const candidates = inStockVars.length > 0 ? inStockVars : validVars;
      let chosen = candidates[0];
      for (const c of candidates.slice(1)) {
        if (c.effective < chosen.effective || (c.effective === chosen.effective && c.regular < chosen.regular)) {
          chosen = c;
        }
      }
      const hasDiscount = chosen.effective < chosen.regular;
      return {
        availability: chosen.stock > 0 ? 'in stock' : 'out of stock',
        regularPrice: hasDiscount ? chosen.regular : chosen.effective,
        salePrice: hasDiscount ? chosen.effective : undefined,
      };
    }
  }

  if (!basePrice) return null;
  const stock = resolveProductStock(product);
  const hasDiscount = Boolean(baseDiscount && baseDiscount < basePrice);
  return {
    availability: stock > 0 ? 'in stock' : 'out of stock',
    regularPrice: basePrice,
    salePrice: hasDiscount ? baseDiscount : undefined,
  };
};

export const resolveProductPricing = (product) => {
  const offer = resolveProductOffer(product);
  return offer ? { regularPrice: offer.regularPrice, salePrice: offer.salePrice } : null;
};

export const resolveProductCondition = (product) => {
  const rawCondition = normalizeText(product?.details?.condition).toLowerCase();
  if (rawCondition) {
    if (/\brefurbished\b/.test(rawCondition)) return 'refurbished';
    if (/\b(?:used|pre-?owned|second[- ]?hand)\b/.test(rawCondition)) return 'used';
    if (/^(?:brand )?new$/.test(rawCondition)) return 'new';
  }
  if (PREOWNED_CATEGORIES.has(product?.category)) return 'used';
  return 'new';
};

const isPubliclyVisible = (product) => {
  if (!product || typeof product !== 'object') return false;
  if (product.isPublished === false || product.published === false) return false;
  if (product.isActive === false || product.isVisible === false) return false;
  if (product.isDraft === true || product.isDeleted === true || product.archivedAt != null || product.deletedAt != null) return false;
  if (typeof product.status === 'string' && ['inactive', 'archived', 'draft', 'private', 'unpublished', 'deleted', 'hidden'].includes(product.status.toLowerCase())) {
    return false;
  }
  return true;
};

const resolveSlugLink = (product, siteOrigin) => {
  const id = String(product._id);
  const rawSlug = typeof product.slug === 'string' ? product.slug.trim() : '';
  if (rawSlug && /^[a-z0-9-]+$/i.test(rawSlug)) {
    return `${siteOrigin}/product/${encodeURIComponent(rawSlug)}`;
  }
  return `${siteOrigin}/products/${id}`;
};

export const normalizeMetaImageUrl = (raw) => {
  if (!isValidPublicHttpsUrl(raw)) return '';
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    // Meta Commerce Manager catalog feeds require JPEG or PNG (not WebP); use white-backed Cloudinary JPEG delivery.
    if (parsed.hostname.toLowerCase() === 'res.cloudinary.com'
      && /^\/[^/]+\/image\/upload\/(?!.*f_jpg)/i.test(parsed.pathname)
      && /\.webp$/i.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname
        .replace(/\/image\/upload\//i, '/image/upload/b_white,f_jpg/')
        .replace(/\.webp$/i, '.jpg');
      return parsed.toString();
    }
  } catch { /* Fall back to validated URL. */ }
  return trimmed;
};

const collectProductImages = (product) => {
  const rawImages = [
    ...(Array.isArray(product.images) ? product.images : []),
    ...(Array.isArray(product.variations) ? product.variations.flatMap(v => (Array.isArray(v?.images) ? v.images : [])) : []),
    ...(Array.isArray(product.variants) ? product.variants.flatMap(v => (Array.isArray(v?.images) ? v.images : [])) : []),
  ];
  const seen = new Set();
  const valid = [];
  for (const img of rawImages) {
    if (typeof img !== 'string') continue;
    const normalized = normalizeMetaImageUrl(img);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      valid.push(normalized);
    }
  }
  return valid;
};

export function mapProductToMetaRow(product, { siteOrigin = DEFAULT_SITE_ORIGIN } = {}) {
  const id = product?._id ? String(product._id) : '';
  if (!OBJECT_ID_RE.test(id)) return { ok: false, id, reason: 'invalid_id' };
  if (!isPubliclyVisible(product)) return { ok: false, id, reason: 'not_public' };

  const title = stripMarkup(product.name).slice(0, 200);
  if (!title) return { ok: false, id, reason: 'missing_title' };

  let description = stripMarkup(product.description).slice(0, 9999);
  if (!description || description.toLowerCase() === title.toLowerCase()) {
    description = stripMarkup(product.longDescription).slice(0, 9999);
  }
  if (!description || description.toLowerCase() === title.toLowerCase()) {
    return { ok: false, id, reason: 'missing_or_duplicate_description' };
  }

  const brand = stripMarkup(product.details?.brand).slice(0, 100);
  if (!brand) return { ok: false, id, reason: 'missing_brand' };

  const offer = resolveProductOffer(product);
  if (!offer) return { ok: false, id, reason: 'invalid_price' };

  const images = collectProductImages(product);
  if (images.length === 0) return { ok: false, id, reason: 'missing_image' };

  const link = resolveSlugLink(product, siteOrigin);
  if (!isValidPublicHttpsUrl(link)) return { ok: false, id, reason: 'invalid_link' };

  const { availability, regularPrice, salePrice } = offer;
  const condition = resolveProductCondition(product);
  const googleProductCategory =
    product?.subcategory?.googleProductCategory ||
    product?.mainCategory?.googleProductCategory ||
    GOOGLE_PRODUCT_CATEGORY_MAP[product.category] ||
    '';

  const rawMpn = normalizeText(
    String(
      (product.mpn && String(product.mpn).trim()) ||
      (product.modelNumber && String(product.modelNumber).trim()) ||
      product.details?.mpn ||
      product.details?.modelNumber ||
      ''
    )
  );
  const mpn = rawMpn && /^[A-Za-z0-9._/-]{2,70}$/.test(rawMpn) ? rawMpn : '';

  const barcodeDigits = String(product.barcode ?? '').replace(/[\s-]+/g, '');
  const rawGtin = String(
    (product.gtin && String(product.gtin).trim()) ||
    (VALID_GTIN_RE.test(barcodeDigits) ? barcodeDigits : '') ||
    product.details?.gtin ||
    product.details?.ean ||
    product.details?.upc ||
    ''
  ).replace(/[\s-]+/g, '');
  const gtin = VALID_GTIN_RE.test(rawGtin) ? rawGtin : '';

  return {
    ok: true,
    row: {
      id,
      title,
      description,
      availability,
      condition,
      price: formatLkrPrice(regularPrice),
      sale_price: salePrice ? formatLkrPrice(salePrice) : '',
      link,
      image_link: images[0],
      additional_image_link: images.slice(1, 11).join(','),
      brand,
      google_product_category: googleProductCategory,
      mpn,
      gtin,
    },
  };
}

const STRICT_SYSTEM_FIELDS = new Set([
  'id',
  'availability',
  'condition',
  'price',
  'sale_price',
  'link',
  'image_link',
  'additional_image_link',
  'gtin',
]);

export function buildMetaCatalogCsv(products = [], { siteOrigin = DEFAULT_SITE_ORIGIN } = {}) {
  const canonicalOrigin = normalizeSiteOrigin(siteOrigin);
  const seenIds = new Set();
  const excluded = [];
  const lines = [META_CATALOG_COLUMNS.join(',')];
  let eligibleCount = 0;

  for (const product of Array.isArray(products) ? products : []) {
    const mapped = mapProductToMetaRow(product, { siteOrigin: canonicalOrigin });
    if (!mapped.ok) {
      excluded.push({ id: mapped.id || 'unknown', reason: mapped.reason });
      continue;
    }
    if (seenIds.has(mapped.row.id)) {
      excluded.push({ id: mapped.row.id, reason: 'duplicate_id' });
      continue;
    }
    seenIds.add(mapped.row.id);
    eligibleCount += 1;
    lines.push(
      META_CATALOG_COLUMNS
        .map(col => sanitizeCsvCell(mapped.row[col], { formulaGuard: !STRICT_SYSTEM_FIELDS.has(col) }))
        .join(','),
    );
  }

  const csv = `${lines.join('\r\n')}\r\n`;
  const etag = `"${createHash('sha256').update(csv, 'utf8').digest('hex').slice(0, 32)}"`;
  const malformedCount = excluded.filter(e => e.reason !== 'not_public' && e.reason !== 'duplicate_id').length;
  return { csv, etag, eligibleCount, malformedCount, excluded };
}

const defaultFetchProducts = async () => {
  const query = Product.find(PUBLIC_PRODUCT_FILTER);
  if (typeof query?.setOptions === 'function') query.setOptions({ strictQuery: false });
  return query
    .select(PUBLIC_PRODUCT_PROJECTION)
    .sort({ displayOrder: 1, createdAt: -1 })
    .lean();
};

const feedIntegrityError = (message) => Object.assign(new Error(message), { name: 'FeedIntegrityError' });

const parseCacheTtl = (raw) => {
  const num = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(num) && num >= 0 && num <= MAX_CACHE_TTL_MS ? num : DEFAULT_CACHE_TTL_MS;
};

export function createMetaCatalogFeedService({
  fetchProducts = defaultFetchProducts,
  env = process.env,
  cacheTtlMs,
  allowEmptyCatalog,
  now = () => Date.now(),
} = {}) {
  const resolvedTtl = cacheTtlMs !== undefined ? parseCacheTtl(cacheTtlMs) : parseCacheTtl(env.META_CATALOG_FEED_CACHE_TTL_MS);
  const allowEmpty = allowEmptyCatalog !== undefined
    ? Boolean(allowEmptyCatalog)
    : env.META_CATALOG_FEED_ALLOW_EMPTY === 'true';
  let cache = null;
  let inFlight = null;

  const invalidateCache = () => {
    cache = null;
  };

  const getFeedPayload = async () => {
    const ts = now();
    if (cache && resolvedTtl > 0 && ts - cache.generatedAt < resolvedTtl) {
      return cache.payload;
    }
    if (!inFlight) {
      const siteOrigin = normalizeSiteOrigin(env.CLIENT_BASE_URL || env.SITE_URL);
      inFlight = (async () => {
        const products = await fetchProducts();
        if (!Array.isArray(products)) {
          throw feedIntegrityError('Invalid catalog query result');
        }
        const payload = buildMetaCatalogCsv(products, { siteOrigin });
        const publicCount = payload.eligibleCount + payload.malformedCount;
        // Protect Meta Replace schedules against accidental catalogue wipes from empty or widely corrupted reads.
        if (payload.eligibleCount === 0 && (!allowEmpty || payload.malformedCount > 0)) {
          throw feedIntegrityError('Catalog feed yielded zero eligible products');
        }
        if (publicCount >= 5 && payload.malformedCount / publicCount > 0.5) {
          throw feedIntegrityError('Catalog feed aborted: majority of public records failed validation');
        }
        if (resolvedTtl > 0) {
          cache = { payload, generatedAt: now() };
        }
        return payload;
      })().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };

  return { getFeedPayload, invalidateCache };
}

const defaultFeedService = createMetaCatalogFeedService();
export const getMetaCatalogFeedPayload = () => defaultFeedService.getFeedPayload();
export const invalidateMetaCatalogFeedCache = () => defaultFeedService.invalidateCache();
