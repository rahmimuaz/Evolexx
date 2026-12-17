import { attributesObject, badRequest } from './productSelection.js';

export const STOCK_ADJUSTMENT_REASONS = Object.freeze([
  'restock',
  'physical_count',
  'supplier_receipt',
  'damage_writeoff',
  'loss_writeoff',
  'return_adjustment',
  'correction',
  'initial_stock',
]);

export const PRODUCT_CODE_RE = /^EVX-[A-Z0-9]{2,8}-\d{4,}$/;
export const CUSTOM_SKU_RE = /^[A-Z0-9._/-]{3,64}$/;
export const BARCODE_RE = /^[A-Za-z0-9._/-]{4,64}$/;
export const GTIN_RE = /^\d{8}$|^\d{12,14}$/;
export const MPN_MODEL_RE = /^[A-Za-z0-9._/ -]{2,70}$/;

const conflict = (message) => Object.assign(new Error(message), { statusCode: 409 });

const trimOptionalString = (raw) => {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  return s.length > 0 ? s : undefined;
};

export function normalizeBrandCode(productOrDetails) {
  const rawBrand = typeof productOrDetails === 'string'
    ? productOrDetails
    : (productOrDetails?.details?.brand ?? productOrDetails?.brand ?? '');
  const cleaned = String(rawBrand || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (cleaned.length < 2) return 'GEN';
  return cleaned.slice(0, 8);
}

export function buildCanonicalVariationKey(attributes) {
  const obj = attributesObject(attributes);
  const entries = Object.entries(obj || {})
    .map(([k, v]) => [String(k ?? '').trim().toLowerCase(), String(v ?? '').trim().toLowerCase()])
    .filter(([k, v]) => k.length > 0 && v.length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    throw badRequest('Each variation must have at least one non-empty attribute.');
  }
  return entries.map(([k, v]) => `${k}=${v}`).join('|');
}

export function normalizeVariationSuffix(attributes) {
  const obj = attributesObject(attributes);
  const tokens = Object.entries(obj || {})
    .map(([k, v]) => [String(k ?? '').trim().toLowerCase(), String(v ?? '').trim()])
    .filter(([k, v]) => k.length > 0 && v.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => v.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 12))
    .filter(Boolean);
  const joined = tokens.join('-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return joined || 'VAR';
}

export async function generateNextProductCode(ProductModel, product, { session = null, reservedCodes = new Set() } = {}) {
  const brandCode = normalizeBrandCode(product);
  const prefix = `EVX-${brandCode}-`;
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const query = ProductModel.find({
    productCode: { $regex: `^${escapedPrefix}\\d+$` },
  }).select('productCode');
  if (session && typeof query.session === 'function') query.session(session);
  const existing = typeof query.lean === 'function' ? await query.lean() : await query;

  let maxNum = 0;
  for (const doc of existing || []) {
    const code = doc?.productCode;
    if (typeof code !== 'string') continue;
    reservedCodes.add(code);
    const tail = code.slice(prefix.length);
    const parsed = Number.parseInt(tail, 10);
    if (Number.isFinite(parsed) && parsed > maxNum) maxNum = parsed;
  }
  for (const code of reservedCodes) {
    if (typeof code !== 'string' || !code.startsWith(prefix)) continue;
    const parsed = Number.parseInt(code.slice(prefix.length), 10);
    if (Number.isFinite(parsed) && parsed > maxNum) maxNum = parsed;
  }

  let candidateNum = maxNum + 1;
  let candidate = `${prefix}${String(candidateNum).padStart(4, '0')}`;
  while (reservedCodes.has(candidate)) {
    candidateNum += 1;
    candidate = `${prefix}${String(candidateNum).padStart(4, '0')}`;
  }
  reservedCodes.add(candidate);
  return candidate;
}

export function buildUniqueVariationSku(productCode, attributes, usedSkus = new Set()) {
  const baseCode = String(productCode || '').trim().toUpperCase();
  if (!baseCode) {
    throw badRequest('Product code is required to generate variation SKUs.');
  }
  const suffix = normalizeVariationSuffix(attributes);
  const root = `${baseCode}-${suffix}`.slice(0, 64);
  if (!usedSkus.has(root)) {
    usedSkus.add(root);
    return root;
  }
  let counter = 2;
  while (counter < 10000) {
    const tag = `-V${counter}`;
    const candidate = `${root.slice(0, 64 - tag.length)}${tag}`;
    if (!usedSkus.has(candidate)) {
      usedSkus.add(candidate);
      return candidate;
    }
    counter += 1;
  }
  throw conflict('Could not generate a unique variation SKU.');
}

export function validateCustomProductCode(raw) {
  const s = trimOptionalString(raw);
  if (!s) return undefined;
  const upper = s.toUpperCase();
  if (!PRODUCT_CODE_RE.test(upper)) {
    throw badRequest('Product code must follow EVX-BRAND-0001 format.');
  }
  return upper;
}

export function validateCustomSku(raw) {
  const s = trimOptionalString(raw);
  if (!s) return undefined;
  const upper = s.toUpperCase();
  if (!CUSTOM_SKU_RE.test(upper)) {
    throw badRequest('SKU must be 3–64 characters using A–Z, 0–9, dot, underscore, hyphen, or slash.');
  }
  return upper;
}

export function validateManufacturerIdentifiers(input = {}) {
  const result = {};

  const barcode = trimOptionalString(input.barcode);
  if (barcode !== undefined) {
    if (!BARCODE_RE.test(barcode)) {
      throw badRequest('Manufacturer barcode must be 4–64 alphanumeric/._/- characters.');
    }
    result.barcode = barcode;
  }

  const rawGtin = trimOptionalString(input.gtin);
  if (rawGtin !== undefined) {
    const gtin = rawGtin.replace(/[\s-]+/g, '');
    if (!GTIN_RE.test(gtin)) {
      throw badRequest('GTIN/EAN/UPC must be 8, 12, 13, or 14 numeric digits.');
    }
    result.gtin = gtin;
  }

  const mpn = trimOptionalString(input.mpn);
  if (mpn !== undefined) {
    if (!MPN_MODEL_RE.test(mpn)) {
      throw badRequest('MPN must be 2–70 valid characters.');
    }
    result.mpn = mpn;
  }

  const modelNumber = trimOptionalString(input.modelNumber);
  if (modelNumber !== undefined) {
    if (!MPN_MODEL_RE.test(modelNumber)) {
      throw badRequest('Model number must be 2–70 valid characters.');
    }
    result.modelNumber = modelNumber;
  }

  return result;
}

export function validatePricePair({ price, discountPrice, fallbackRegularPrice, allowUndefinedPrice = false }) {
  let normalizedPrice;
  if (price === undefined || price === null || price === '') {
    if (!allowUndefinedPrice) {
      throw badRequest('Regular price must be greater than 0.');
    }
    normalizedPrice = undefined;
  } else {
    const num = Number(price);
    if (!Number.isFinite(num) || num <= 0 || num > 1e9) {
      throw badRequest('Regular price must be a finite number greater than 0.');
    }
    normalizedPrice = Math.round(num * 100) / 100;
  }

  const effectiveRegular = normalizedPrice ?? fallbackRegularPrice;
  let normalizedDiscount;
  if (discountPrice === undefined || discountPrice === null || discountPrice === '') {
    normalizedDiscount = undefined;
  } else {
    const d = Number(discountPrice);
    if (!Number.isFinite(d) || d <= 0 || d > 1e9) {
      throw badRequest('Sale price must be a finite number greater than 0.');
    }
    if (!Number.isFinite(effectiveRegular) || effectiveRegular <= 0) {
      throw badRequest('A valid regular price is required before setting a sale price.');
    }
    if (d >= effectiveRegular) {
      throw badRequest('Sale price must be strictly less than the regular price.');
    }
    normalizedDiscount = Math.round(d * 100) / 100;
  }

  return { price: normalizedPrice, discountPrice: normalizedDiscount };
}

export function validateNonNegativeIntStock(raw, label = 'stock') {
  if (raw === undefined || raw === null || raw === '') {
    throw badRequest(`Invalid ${label}: must be a whole number >= 0.`);
  }
  const num = typeof raw === 'string' && raw.trim() !== '' ? Number(raw.trim()) : Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > 1e7) {
    throw badRequest(`Invalid ${label}: must be a non-negative integer.`);
  }
  return num;
}

export function validatePositiveInt(raw, label = 'integer') {
  if (raw === undefined || raw === null || raw === '') {
    throw badRequest(`Invalid ${label}.`);
  }
  const num = typeof raw === 'string' && raw.trim() !== '' ? Number(raw.trim()) : Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
    throw badRequest(`Invalid ${label}.`);
  }
  return num;
}
