import { escapeRegex } from '../utils/validation.js';
import { timeMongo, recordCatalogError } from '../middleware/apiDiagnostics.js';
import { invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';
import { PUBLIC_PRODUCT_QUERY, badRequest, computeActiveVariationStock, sameAttributes } from '../utils/productSelection.js';
import {
  STOCK_ADJUSTMENT_REASONS,
  buildCanonicalVariationKey,
  buildUniqueVariationSku,
  generateNextProductCode,
  validateCustomProductCode,
  validateCustomSku,
  validateManufacturerIdentifiers,
  validateNonNegativeIntStock,
  validatePositiveInt,
  validatePricePair,
} from '../utils/productCodes.js';
// backend/controllers/productController.js

import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import LocalSale from '../models/LocalSale.js';
import ReturnRequest from '../models/ReturnRequest.js';
import cloudinary from '../config/cloudinary.js';
import userModel from '../models/userModel.js'; // Ensure this matches your User model file name and export
import mongoose from 'mongoose';
import {
  adminActor, diffPrices, insertPriceHistory, movementKey, recordInventoryMovement, snapshotPrices,
} from '../services/inventoryMovements.js';
import { scheduleRestockNotificationCheck } from '../services/restockNotifications.js';

async function recordCreationHistory(product, adminId, session) {
  const actor = adminActor(adminId);
  const stockRows = product.hasVariations
    ? (product.variations || []).map((v) => ({ variation: v, qty: Number(v.stock) || 0 }))
    : [{ variation: null, qty: Number(product.stock) || 0 }];
  let i = 0;
  for (const row of stockRows) {
    if (row.qty > 0) {
      await recordInventoryMovement({
        product,
        variation: row.variation,
        previousQuantity: 0,
        resultingQuantity: row.qty,
        movementType: 'initial_stock',
        reason: 'Initial stock on product creation',
        reference: { type: 'Product', id: product._id, number: product.productCode || '', itemIndex: i },
        actor,
        idempotencyKey: movementKey('initial_stock', 'Product', product._id, product, row.variation, 0),
      }, session);
    }
    i += 1;
  }
  const entries = diffPrices(null, product, { isCreate: true });
  await insertPriceHistory(entries, { product, source: 'product_created', actorId: adminId, reason: 'Initial price', revision: product.priceRevision || 0 }, session);
}

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const conflictError = (message) => httpError(409, message);
const badRequestError = (message) => httpError(400, message);
const notFoundError = (message) => httpError(404, message);

// Helper function to convert MongoDB Map to plain object for JSON serialization
const mapToObject = (map) => {
  if (!map) return {};
  
  // If it's already a plain object, return as is
  if (typeof map === 'object' && map.constructor === Object && !(map instanceof Map)) {
    return map;
  }
  
  // If it's a Map, convert it
  if (map instanceof Map) {
    const obj = {};
    for (const [key, value] of map.entries()) {
      obj[key] = value;
    }
    return obj;
  }
  
  // If it has Map-like methods but isn't a Map instance (Mongoose subdocument)
  if (map && typeof map.get === 'function' && typeof map.set === 'function') {
    const obj = {};
    try {
      // Try to iterate using forEach if available
      if (typeof map.forEach === 'function') {
        map.forEach((value, key) => {
          obj[key] = value;
        });
      } else {
        // Fallback: try to access keys directly if it's an object
        Object.keys(map).forEach(key => {
          obj[key] = map[key];
        });
      }
    } catch (e) {
      console.error('Error converting Map to object:', e);
      return {};
    }
    return obj;
  }
  
  // Last resort: try as plain object
  return typeof map === 'object' ? map : {};
};

// Helper function to serialize product variations for JSON response
const serializeProduct = (product) => {
  if (!product) return product;
  
  // Use lean() alternative or toObject with proper options
  const productObj = product.toObject ? product.toObject({ virtuals: true, flattenMaps: false }) : product;
  
  // Convert variations Map to plain objects
  if (productObj.variations && Array.isArray(productObj.variations)) {
    productObj.variations = productObj.variations.map(variation => {
      // Handle attributes - could be Map, Object, or already converted
      let attributesObj = {};
      
      if (variation.attributes) {
        if (variation.attributes instanceof Map) {
          // Convert Map to object
          attributesObj = mapToObject(variation.attributes);
        } else if (typeof variation.attributes === 'object' && variation.attributes.constructor === Object) {
          // Already an object, use as is
          attributesObj = variation.attributes;
        } else if (variation.attributes.get && typeof variation.attributes.get === 'function') {
          // It's a Map-like object, convert it
          attributesObj = mapToObject(variation.attributes);
        }
      }
      
      return {
        ...variation,
        attributes: attributesObj
      };
    });
  }
  
  return productObj;
};


const ACTIVE_ADMIN_STOCK_QUERY = {
  ...PUBLIC_PRODUCT_QUERY,
};

const serializeLeanVariations = (product) => {
  if (product?.variations && Array.isArray(product.variations)) {
    product.variations = product.variations.map(variation => {
      if (variation.attributes) {
        let attributesObj = {};
        if (variation.attributes instanceof Map) {
          attributesObj = mapToObject(variation.attributes);
        } else if (typeof variation.attributes === 'object') {
          attributesObj = {};
          Object.keys(variation.attributes).forEach(key => {
            attributesObj[key] = variation.attributes[key];
          });
        }
        return {
          ...variation,
          attributes: attributesObj
        };
      }
      return variation;
    });
  }
  return product;
};

async function findProductHistoricalReferences(productId, { session = null } = {}) {
  const withSession = (q) => (session && typeof q.session === 'function' ? q.session(session) : q);
  const [orders, shipments, localSales, returnExists] = await Promise.all([
    withSession(Order.find({ 'orderItems.product': productId }).select('orderItems')).lean(),
    withSession(ToBeShipped.find({ 'orderItems.product': productId }).select('orderItems')).lean(),
    withSession(LocalSale.find({ 'items.product': productId }).select('items')).lean(),
    withSession(ReturnRequest.exists({ 'items.product': productId })),
  ]);

  const pidStr = String(productId);
  const referencedVariationKeys = new Set();
  const collect = (items, key) => {
    for (const item of items || []) {
      const refId = item?.product?._id || item?.product;
      if (!refId || String(refId) !== pidStr) continue;
      const attrs = item?.selectedVariation?.attributes;
      if (attrs && ((attrs instanceof Map && attrs.size > 0) || (typeof attrs === 'object' && Object.keys(attrs).length > 0))) {
        try {
          referencedVariationKeys.add(buildCanonicalVariationKey(attrs));
        } catch { /* Ignore malformed legacy attributes. */ }
      }
    }
  };
  for (const o of orders) collect(o.orderItems);
  for (const s of shipments) collect(s.orderItems);
  for (const ls of localSales) collect(ls.items);

  return {
    hasAnyReference: orders.length > 0 || shipments.length > 0 || localSales.length > 0 || Boolean(returnExists),
    orderCount: orders.length,
    shipmentCount: shipments.length,
    localSaleCount: localSales.length,
    hasReturns: Boolean(returnExists),
    referencedVariationKeys,
  };
}

async function isImageStillReferenced(imageUrl, excludeProductId, { isHistoricalPrimary = false, hasProductHistory = false } = {}) {
  if (!imageUrl || typeof imageUrl !== 'string') return true;
  if (isHistoricalPrimary && hasProductHistory) return true;
  const [inProduct, inOrder, inShipment, inLocalSale] = await Promise.all([
    Product.exists({ _id: { $ne: excludeProductId }, $or: [{ images: imageUrl }, { 'variations.images': imageUrl }] }),
    Order.exists({ $or: [{ 'orderItems.image': imageUrl }, { 'orderItems.selectedVariation.images': imageUrl }] }),
    ToBeShipped.exists({ $or: [{ 'orderItems.image': imageUrl }, { 'orderItems.selectedVariation.images': imageUrl }] }),
    LocalSale.exists({ 'items.selectedVariation.images': imageUrl }),
  ]);
  return Boolean(inProduct || inOrder || inShipment || inLocalSale);
}

const destroyCloudinaryImageSafely = async (imageUrl) => {
  try {
    const parsed = new URL(imageUrl);
    if (parsed.hostname.toLowerCase() !== 'res.cloudinary.com') return;
    const uploadMarker = '/image/upload/';
    const idx = parsed.pathname.indexOf(uploadMarker);
    if (idx === -1) return;
    let remainder = parsed.pathname.slice(idx + uploadMarker.length).replace(/^v\d+\//, '');
    remainder = remainder.replace(/\.[^/.]+$/, '');
    if (!remainder) return;
    await cloudinary.uploader.destroy(remainder);
  } catch (cloudinaryError) {
    console.error(`Cloudinary: Failed to delete image. Error: ${cloudinaryError.message}`);
  }
};

const serializePublicProduct = (product) => {
  const plain = serializeLeanVariations(
    product && typeof product.toObject === 'function'
      ? product.toObject({ virtuals: true, flattenMaps: false })
      : product
  );
  if (!plain || typeof plain !== 'object') return plain;
  const {
    lastStockAdjustment,
    ...publicFields
  } = plain;
  if (publicFields.hasVariations && Array.isArray(publicFields.variations) && publicFields.variations.some(v => v && v.isActive === false)) {
    const activeVars = publicFields.variations.filter(v => v && v.isActive !== false);
    return {
      ...publicFields,
      variations: activeVars,
      stock: computeActiveVariationStock(activeVars),
    };
  }
  return publicFields;
};

async function attachPublicBestSellerFlag(serializedProducts = []) {
  if (!Array.isArray(serializedProducts) || serializedProducts.length === 0) return serializedProducts;
  if (mongoose.connection.readyState !== 1) return serializedProducts;
  try {
    const ids = serializedProducts.map((p) => p?._id).filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (!ids.length) return serializedProducts;
    const salesMap = await computeAdminProductSalesMap(ids);
    return serializedProducts.map((p) =>
      (salesMap.get(String(p._id)) || 0) >= 3 ? { ...p, bestSeller: true } : p
    );
  } catch {
    return serializedProducts;
  }
}

// Get all products (sorted by displayOrder, then by createdAt)
export const getProducts = async (req, res) => {
  try {
    // Use lean() to get plain JavaScript objects
    const products = await timeMongo(req, Product.find(PUBLIC_PRODUCT_QUERY).sort({ displayOrder: 1, createdAt: -1 }).lean());
    const serializedProducts = await attachPublicBestSellerFlag(products.map(serializePublicProduct));
    res.status(200).json(serializedProducts);
  } catch (error) {
    recordCatalogError(req, error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Get single product by ID
export const getProduct = async (req, res) => {
  try {
    // Validate ObjectId to avoid Cast errors when non-id strings are passed (e.g., '/products/sorted')
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found' });
    }

    // Use lean() to get plain JavaScript object (avoids Map conversion issues)
    const product = await Product.findOne({ _id: req.params.id, ...PUBLIC_PRODUCT_QUERY }).lean();
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    const [enriched] = await attachPublicBestSellerFlag([serializePublicProduct(product)]);
    res.status(200).json(enriched);
  } catch (error) {
    console.error('Error fetching product:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Get single product by slug (SEO-friendly URL)
export const getProductBySlug = async (req, res) => {
  try {
    // Use lean() to get plain JavaScript object (avoids Map conversion issues)
    const product = await Product.findOne({ slug: req.params.slug, ...PUBLIC_PRODUCT_QUERY }).lean();
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    const [enriched] = await attachPublicBestSellerFlag([serializePublicProduct(product)]);
    res.status(200).json(enriched);
  } catch (error) {
    console.error('Error fetching product by slug:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

const csvSafeCell = (value) => {
  const str = String(value ?? '');
  const sanitized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${sanitized.replace(/"/g, '""')}"`;
};

async function computeAdminProductSalesMap(productIds) {
  if (!Array.isArray(productIds) || productIds.length === 0) return new Map();
  const idObjs = productIds.map((id) => new mongoose.Types.ObjectId(id));
  const cancelled = ['declined', 'denied', 'cancelled', 'failed_delivery'];
  const [orderRows, shipRows, localRows] = await Promise.all([
    Order.aggregate([
      { $match: { status: { $nin: cancelled }, 'orderItems.product': { $in: idObjs } } },
      { $unwind: '$orderItems' },
      { $match: { 'orderItems.product': { $in: idObjs } } },
      { $group: { _id: '$orderItems.product', units: { $sum: '$orderItems.quantity' } } },
    ]),
    ToBeShipped.aggregate([
      { $match: { status: { $nin: cancelled }, 'orderItems.product': { $in: idObjs } } },
      { $unwind: '$orderItems' },
      { $match: { 'orderItems.product': { $in: idObjs } } },
      { $group: { _id: '$orderItems.product', units: { $sum: '$orderItems.quantity' } } },
    ]),
    LocalSale.aggregate([
      { $match: { status: { $ne: 'voided' }, 'items.product': { $in: idObjs } } },
      { $unwind: '$items' },
      { $match: { 'items.product': { $in: idObjs } } },
      { $group: { _id: '$items.product', units: { $sum: '$items.quantity' } } },
    ]),
  ]);
  const map = new Map();
  for (const row of [...orderRows, ...shipRows, ...localRows]) {
    if (!row?._id) continue;
    const key = String(row._id);
    map.set(key, (map.get(key) || 0) + (Number(row.units) || 0));
  }
  return map;
}

function buildAdminProductsQuery({ status = 'all', search = '', category = '' } = {}) {
  const conditions = [];
  if (status === 'active') {
    conditions.push(PUBLIC_PRODUCT_QUERY);
  } else if (status === 'inactive') {
    conditions.push({ $or: [{ status: 'inactive' }, { isActive: false, status: { $ne: 'archived' } }] });
  } else if (status === 'archived') {
    conditions.push({ $or: [{ status: 'archived' }, { archivedAt: { $ne: null } }] });
  }
  if (typeof category === 'string' && category.trim() && category !== 'all') {
    conditions.push({ category: category.trim() });
  }
  if (typeof search === 'string' && search.trim()) {
    if (search.length > 100) {
      throw badRequestError('Search query must contain at most 100 characters.');
    }
    const rx = { $regex: escapeRegex(search.trim()), $options: 'i' };
    conditions.push({
      $or: [
        { name: rx },
        { productId: rx },
        { productCode: rx },
        { barcode: rx },
        { gtin: rx },
        { mpn: rx },
        { modelNumber: rx },
        { 'variations.sku': rx },
        { 'variations.barcode': rx },
        { 'variations.gtin': rx },
        { 'variations.mpn': rx },
      ],
    });
  }
  return conditions.length > 1 ? { $and: conditions } : (conditions[0] || {});
}

// Admin: Get all products regardless of status with SKU/barcode/code search & genuine sales stats
export const getAdminProducts = async (req, res) => {
  try {
    const { status = 'all', search = '', category = '' } = req.query;
    const queryFilter = buildAdminProductsQuery({ status, search, category });
    const products = await Product.find(queryFilter).sort({ displayOrder: 1, createdAt: -1 }).lean();
    const salesMap = await computeAdminProductSalesMap(products.map((p) => p._id));
    res.status(200).json(
      products.map((p) => {
        const serialized = serializeLeanVariations(p);
        const soldUnits = salesMap.get(String(p._id)) || 0;
        const effectiveStock = serialized.hasVariations
          ? computeActiveVariationStock(serialized.variations)
          : Math.max(0, Number(serialized.stock) || 0);
        return {
          ...serialized,
          effectiveStock,
          soldUnits,
          bestSeller: soldUnits >= 3,
        };
      })
    );
  } catch (error) {
    return handleProductError(res, error, 'Request could not be completed.');
  }
};

// Admin: Export filtered products to CSV (safe formula escaping, no destructive fields)
export const exportAdminProductsCsv = async (req, res) => {
  try {
    const { status = 'all', search = '', category = '' } = req.query;
    const queryFilter = buildAdminProductsQuery({ status, search, category });
    const products = await Product.find(queryFilter).sort({ displayOrder: 1, createdAt: -1 }).lean();
    const headers = [
      'id',
      'productId',
      'productCode',
      'name',
      'category',
      'status',
      'price',
      'discountPrice',
      'effectiveStock',
      'barcode',
      'gtin',
      'mpn',
      'modelNumber',
      'requiresSerialTracking',
      'isFeatured',
      'variationCount',
      'variationSkus',
    ];
    const rows = [headers.join(',')];
    for (const p of products) {
      const effectiveStock = p.hasVariations
        ? computeActiveVariationStock(p.variations)
        : Math.max(0, Number(p.stock) || 0);
      const varSkus = (p.variations || []).map((v) => v?.sku).filter(Boolean).join('; ');
      rows.push(
        [
          p._id,
          p.productId || '',
          p.productCode || '',
          p.name || '',
          p.category || '',
          p.status || (p.isActive === false ? 'inactive' : 'active'),
          p.price ?? '',
          p.discountPrice ?? '',
          effectiveStock,
          p.barcode || '',
          p.gtin || '',
          p.mpn || '',
          p.modelNumber || '',
          Boolean(p.requiresSerialTracking),
          Boolean(p.isFeatured),
          Array.isArray(p.variations) ? p.variations.length : 0,
          varSkus,
        ]
          .map(csvSafeCell)
          .join(',')
      );
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="evolexx-products.csv"');
    res.set('Cache-Control', 'no-store');
    res.status(200).send(rows.join('\n'));
  } catch (error) {
    return handleProductError(res, error, 'Failed to export products CSV.');
  }
};

// Admin: Bulk activate or deactivate non-archived products (never deletes)
export const bulkUpdateProductStatus = async (req, res) => {
  try {
    const { productIds, status } = req.body;
    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ message: 'Bulk status must be active or inactive.' });
    }
    if (!Array.isArray(productIds) || productIds.length === 0 || productIds.length > 200) {
      return res.status(400).json({ message: 'Select 1 to 200 products.' });
    }
    const validIds = productIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (validIds.length !== productIds.length) {
      return res.status(400).json({ message: 'All productIds must be valid identifiers.' });
    }

    const result = await Product.updateMany(
      { _id: { $in: validIds }, status: { $ne: 'archived' }, archivedAt: null },
      { $set: { status, isActive: status === 'active' } }
    );
    invalidateMetaCatalogFeedCache();
    return res.status(200).json({
      matchedCount: result.matchedCount || 0,
      modifiedCount: result.modifiedCount || 0,
      status,
    });
  } catch (error) {
    return handleProductError(res, error, 'Failed to update selected products.');
  }
};

// Admin: Get single product regardless of visibility + historical reference metadata
export const getAdminProductById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found' });
    }
    const product = await Product.findById(req.params.id).lean();
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }
    const refs = await findProductHistoricalReferences(product._id);
    res.status(200).json({
      ...serializeLeanVariations(product),
      hasHistoricalReferences: refs.hasAnyReference,
      historicalReferences: {
        orders: refs.orderCount,
        shipments: refs.shipmentCount,
        localSales: refs.localSaleCount,
        hasReturns: refs.hasReturns,
        referencedVariationKeys: Array.from(refs.referencedVariationKeys),
      },
    });
  } catch (error) {
    console.error('Error fetching admin product:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

const parseBooleanFlag = (val) => val === true || val === 'true';

const parseJsonField = (raw, label) => {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw badRequestError(`Invalid JSON format for ${label}: ${err.message}`);
  }
};

const extractVariationImageMap = (files) => {
  const variationImageMap = {};
  if (files && Array.isArray(files)) {
    for (const file of files) {
      if (file.fieldname && file.fieldname.startsWith('variation-') && file.fieldname.endsWith('-images')) {
        const variationId = file.fieldname.replace('variation-', '').replace('-images', '');
        if (!variationImageMap[variationId]) variationImageMap[variationId] = [];
        variationImageMap[variationId].push(file.path);
      }
    }
  }
  return variationImageMap;
};

const findTargetVariation = (product, { variationId, sku, attributes } = {}) => {
  if (!Array.isArray(product?.variations) || product.variations.length === 0) return null;
  if (variationId) {
    const byId = product.variations.find(v => String(v._id) === String(variationId));
    if (byId) return byId;
  }
  if (sku) {
    const normSku = String(sku).trim().toUpperCase();
    const bySku = product.variations.find(v => String(v.sku || '').trim().toUpperCase() === normSku);
    if (bySku) return bySku;
  }
  if (attributes && typeof attributes === 'object' && Object.keys(attributes).length > 0) {
    const byAttrs = product.variations.find(v => sameAttributes(v.attributes, attributes));
    if (byAttrs) return byAttrs;
  }
  return null;
};

const handleProductError = (res, error, fallbackMessage) => {
  if (error?.code === 11000) {
    return res.status(409).json({ message: 'Duplicate product code, slug, or variation SKU detected.' });
  }
  if (error?.codeName === 'WriteConflict' || error?.errorLabels?.includes?.('TransientTransactionError')) {
    return res.status(409).json({ message: 'Product was modified concurrently. Please refresh and try again.' });
  }
  if (error?.name === 'ValidationError') {
    const validationErrors = Object.values(error.errors).map(err => err.message);
    return res.status(400).json({ message: 'Validation error', errors: validationErrors });
  }
  if (error?.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
    return res.status(error.statusCode).json({ message: error.message });
  }
  if (error?.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid product identifier.' });
  }
  console.error(fallbackMessage, error?.message || error?.name);
  return res.status(500).json({ message: fallbackMessage });
};

// Create a new product
async function resolveValidatedProductCategoryFields(body = {}, parsedDetails = {}) {
  const rawMain = body.mainCategory;
  const rawSub = body.subcategory;

  let mainCategory = undefined;
  let subcategory = undefined;

  if (rawSub !== undefined && rawSub !== null && rawSub !== '') {
    if (!mongoose.Types.ObjectId.isValid(rawSub)) {
      throw badRequest('Invalid subcategory ID.');
    }
    const subDoc = await Category.findById(rawSub).lean();
    if (!subDoc || subDoc.level !== 1 || !subDoc.parent) {
      throw badRequest('Selected subcategory is invalid.');
    }
    subcategory = subDoc._id;
    if (rawMain !== undefined && rawMain !== null && rawMain !== '') {
      if (String(subDoc.parent) !== String(rawMain)) {
        throw badRequest('Selected subcategory does not belong to the selected main category.');
      }
    }
    mainCategory = subDoc.parent;
  } else if (rawSub === null || rawSub === '') {
    subcategory = null;
  }

  if (rawMain !== undefined && rawMain !== null && rawMain !== '') {
    if (!mongoose.Types.ObjectId.isValid(rawMain)) {
      throw badRequest('Invalid main category ID.');
    }
    const mainDoc = await Category.findById(rawMain).lean();
    if (!mainDoc || mainDoc.level !== 0 || mainDoc.parent) {
      throw badRequest('Selected main category is invalid.');
    }
    if (mainCategory && String(mainCategory) !== String(mainDoc._id)) {
      throw badRequest('Selected subcategory does not belong to the selected main category.');
    }
    mainCategory = mainDoc._id;
  } else if (rawMain === null || rawMain === '') {
    if (mainCategory === undefined) mainCategory = null;
  }

  const parseTagList = (val) => {
    if (val === undefined) return undefined;
    const arr = Array.isArray(val)
      ? val
      : typeof val === 'string'
      ? (val.trim().startsWith('[') ? JSON.parse(val) : val.split(','))
      : [];
    return [...new Set(arr.map((s) => String(s || '').trim()).filter(Boolean))];
  };

  let compatibility;
  let connectorTypes;
  let specifications;
  try {
    compatibility = parseTagList(body.compatibility);
    connectorTypes = parseTagList(body.connectorTypes);
    if (body.specifications !== undefined) {
      const parsedSpec = typeof body.specifications === 'string'
        ? JSON.parse(body.specifications || '{}')
        : body.specifications;
      if (parsedSpec && typeof parsedSpec === 'object' && !Array.isArray(parsedSpec)) {
        specifications = parsedSpec;
      }
    }
  } catch {
    throw badRequest('Invalid JSON format for category filter attributes.');
  }

  const brand =
    typeof body.brand === 'string'
      ? body.brand.trim()
      : typeof parsedDetails?.brand === 'string'
      ? parsedDetails.brand.trim()
      : undefined;

  let condition = undefined;
  if (body.condition !== undefined) {
    const cleanCond = String(body.condition || '').trim();
    if (!['', 'new', 'pre_owned', 'refurbished'].includes(cleanCond)) {
      throw badRequest('Invalid product condition.');
    }
    condition = cleanCond;
  }

  return {
    mainCategory,
    subcategory,
    brand,
    condition,
    compatibility,
    connectorTypes,
    specifications,
  };
}

export const createProduct = async (req, res) => {
  try {
    const { name, category, price, description, longDescription, stock, details, warrantyPeriod, discountPrice, kokoPay, variants, hasVariants, variations, hasVariations } = req.body;
    const isVariationsEnabled = parseBooleanFlag(hasVariations);

    if (!name || !String(name).trim() || !category || !description || !String(description).trim()) {
      return res.status(400).json({
        message: 'Missing required fields: name, category, price, and description are required.'
      });
    }

    const { price: validBasePrice, discountPrice: validBaseDiscount } = validatePricePair({
      price,
      discountPrice,
    });
    const baseIdentifiers = validateManufacturerIdentifiers({
      barcode: req.body.barcode,
      gtin: req.body.gtin,
      mpn: req.body.mpn,
      modelNumber: req.body.modelNumber,
    });
    const customProductCode = validateCustomProductCode(req.body.productCode);

    let images = [];
    let parsedVariants = [];
    let parsedVariations = [];

    if (isVariationsEnabled) {
      parsedVariations = parseJsonField(variations, 'variations');
      if (!Array.isArray(parsedVariations) || parsedVariations.length === 0) {
        return res.status(400).json({ message: 'Product with variations must have at least one variation.' });
      }
      const mainImageFiles = req.files ? req.files.filter(file => file.fieldname === 'images') : [];
      if (mainImageFiles.length > 0) {
        images = mainImageFiles.map(file => file.path);
      } else if (req.body.images) {
        images = parseJsonField(req.body.images, 'images') || [];
      } else if (parsedVariations[0]?.images && parsedVariations[0].images.length > 0) {
        images = parsedVariations[0].images;
      }
    } else if (hasVariants === 'true' && variants) {
      parsedVariants = parseJsonField(variants, 'variants') || [];
      if (req.body.images) {
        images = parseJsonField(req.body.images, 'images') || [];
      }
    } else {
      const mainImageFiles = req.files ? req.files.filter(file => file.fieldname === 'images') : [];
      if (mainImageFiles.length > 0) {
        images = mainImageFiles.map(file => file.path);
      } else if (req.body.images) {
        images = parseJsonField(req.body.images, 'images') || [];
      }
    }

    images = Array.isArray(images) ? images.filter(Boolean) : [];
    if (images.length === 0) {
      return res.status(400).json({ message: 'Product must have at least one image.' });
    }
    if (images.length > 5) {
      return res.status(400).json({ message: 'Product cannot have more than 5 images.' });
    }

    const parsedDetails = parseJsonField(details, 'product details') || {};
    const catFields = await resolveValidatedProductCategoryFields(req.body, parsedDetails);
    const requiredCategoryFields = {
      'Mobile Phone': ['brand', 'model', 'storage', 'ram', 'color', 'screenSize', 'batteryCapacity', 'processor', 'camera', 'operatingSystem'],
      'Preowned Phones': ['brand', 'model', 'condition', 'storage', 'ram', 'color', 'batteryHealth', 'warranty'],
      'Laptops': ['brand', 'model', 'processor', 'ram', 'storage', 'display', 'graphics', 'operatingSystem'],
      'Chargers': ['brand', 'type', 'wattage', 'compatibility', 'color', 'cableLength', 'material'],
      'Smartwatches': ['brand', 'model', 'screenType', 'caseMaterial', 'waterResistance', 'batteryLife', 'operatingSystem'],
      'Phone Covers': ['brand', 'type', 'compatibility', 'color', 'material'],
      'Screen Protectors': ['brand', 'type', 'compatibility', 'features', 'material'],
      'Cables': ['brand', 'type', 'length', 'compatibility', 'color', 'material'],
      'Headphones': ['brand', 'model', 'type', 'connectivity', 'noiseCancellation', 'batteryLife', 'color', 'driverSize'],
      'Earbuds': ['brand', 'model', 'type', 'connectivity', 'noiseCancellation', 'batteryLife', 'color', 'waterResistance'],
      'Other Accessories': ['brand', 'type', 'compatibility', 'color', 'material']
    };
    const categoryFields = requiredCategoryFields[category];
    if (categoryFields) {
      const missingFields = categoryFields.filter(field => !parsedDetails[field]);
      if (missingFields.length > 0) {
        return res.status(400).json({
          message: `Missing required details for ${category}: ${missingFields.join(', ')}`
        });
      }
    }

    if (customProductCode) {
      const codeTaken = await Product.exists({ productCode: customProductCode });
      if (codeTaken) {
        return res.status(409).json({ message: `Product code ${customProductCode} is already in use.` });
      }
    }

    const variationImageMap = extractVariationImageMap(req.files);
    const prepareVariationsForCode = async (productCode) => {
      if (!isVariationsEnabled) {
        return { formattedVariations: [], totalStock: validateNonNegativeIntStock(stock, 'stock') };
      }
      const seenKeys = new Set();
      const usedSkus = new Set();
      const explicitSkus = [];
      const formatted = [];

      for (const variation of parsedVariations) {
        const variationKey = buildCanonicalVariationKey(variation.attributes);
        if (seenKeys.has(variationKey)) {
          throw conflictError('Duplicate variation attribute combinations are not allowed.');
        }
        seenKeys.add(variationKey);

        const varStock = validateNonNegativeIntStock(variation.stock, 'variation stock');
        const varPricePair = validatePricePair({
          price: variation.price,
          discountPrice: variation.discountPrice,
          fallbackRegularPrice: validBasePrice,
          allowUndefinedPrice: true,
        });
        const varIds = validateManufacturerIdentifiers({
          barcode: variation.barcode,
          gtin: variation.gtin,
          mpn: variation.mpn,
        });

        let sku = validateCustomSku(variation.sku);
        if (sku) {
          if (usedSkus.has(sku)) {
            throw conflictError(`Duplicate variation SKU ${sku}.`);
          }
          usedSkus.add(sku);
          explicitSkus.push(sku);
        } else {
          sku = buildUniqueVariationSku(productCode, variation.attributes, usedSkus);
        }

        const variationImages = variation._variationId && variationImageMap[variation._variationId]
          ? variationImageMap[variation._variationId]
          : (Array.isArray(variation.images) ? variation.images.filter(Boolean) : []);

        formatted.push({
          attributes: new Map(Object.entries(variation.attributes || {})),
          stock: varStock,
          price: varPricePair.price,
          discountPrice: varPricePair.discountPrice,
          images: variationImages,
          sku,
          variationKey,
          ...varIds,
          isActive: variation.isActive !== false,
        });
      }

      if (explicitSkus.length > 0) {
        const explicitCollision = await Product.exists({ 'variations.sku': { $in: explicitSkus } });
        if (explicitCollision) {
          throw conflictError('One or more variation SKUs already exist.');
        }
      }
      const autoSkus = formatted.map(v => v.sku).filter(Boolean);
      if (autoSkus.length > 0) {
        const skuCollision = await Product.exists({ 'variations.sku': { $in: autoSkus } });
        if (skuCollision) {
          if (customProductCode) throw conflictError('One or more variation SKUs already exist.');
          const retryErr = new Error('Auto SKU collision');
          retryErr.code = 11000;
          retryErr.keyPattern = { 'variations.sku': 1 };
          throw retryErr;
        }
      }

      return { formattedVariations: formatted, totalStock: computeActiveVariationStock(formatted) };
    };

    const reservedCodes = new Set();
    let savedProduct = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const productCode = customProductCode || await generateNextProductCode(Product, { details: parsedDetails }, { reservedCodes });
      try {
        const { formattedVariations, totalStock } = await prepareVariationsForCode(productCode);
        const newProduct = new Product({
          name: String(name).trim(),
          productCode,
          ...baseIdentifiers,
          requiresSerialTracking: parseBooleanFlag(req.body.requiresSerialTracking),
          isFeatured: parseBooleanFlag(req.body.isFeatured),
          status: 'active',
          isActive: true,
          stockRevision: 0,
          priceRevision: 0,
          category,
          ...(catFields.mainCategory !== undefined ? { mainCategory: catFields.mainCategory } : {}),
          ...(catFields.subcategory !== undefined ? { subcategory: catFields.subcategory } : {}),
          ...(catFields.brand !== undefined ? { brand: catFields.brand } : {}),
          ...(catFields.condition !== undefined ? { condition: catFields.condition } : {}),
          ...(catFields.compatibility !== undefined ? { compatibility: catFields.compatibility } : {}),
          ...(catFields.connectorTypes !== undefined ? { connectorTypes: catFields.connectorTypes } : {}),
          ...(catFields.specifications !== undefined ? { specifications: catFields.specifications } : {}),
          price: validBasePrice,
          discountPrice: validBaseDiscount,
          description: String(description).trim(),
          longDescription,
          images,
          stock: totalStock,
          warrantyPeriod: warrantyPeriod || 'No Warranty',
          details: parsedDetails,
          kokoPay: parseBooleanFlag(kokoPay),
          hasVariations: isVariationsEnabled,
          variations: isVariationsEnabled ? formattedVariations : undefined,
          variants: parsedVariants.length > 0 ? parsedVariants : undefined
        });
        const createSession = await mongoose.startSession();
        try {
          await createSession.withTransaction(async () => {
            newProduct.isNew = true;
            savedProduct = await newProduct.save({ session: createSession });
            await recordCreationHistory(savedProduct, req.admin?._id, createSession);
          });
        } finally {
          await createSession.endSession();
        }
        break;
      } catch (saveErr) {
        const isAutoCodeOrSkuDup =
          !customProductCode &&
          saveErr?.code === 11000 &&
          !saveErr?.keyPattern?.slug &&
          !saveErr?.keyPattern?.productId;
        if (isAutoCodeOrSkuDup && attempt < 4) {
          reservedCodes.add(productCode);
          continue;
        }
        throw saveErr;
      }
    }

    invalidateMetaCatalogFeedCache();
    return res.status(201).json(serializeProduct(savedProduct));
  } catch (error) {
    return handleProductError(res, error, 'Failed to create product. Please check the provided data.');
  }
};

// Update an existing product (metadata/structure only; preserves live stock against concurrent races)
export const updateProduct = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found' });
    }

    const { name, category, price, description, longDescription, details, warrantyPeriod, discountPrice, kokoPay, variations, hasVariations } = req.body;
    const isVariationsEnabled = parseBooleanFlag(hasVariations);

    if (!name || !String(name).trim() || !category || !description || !String(description).trim()) {
      return res.status(400).json({ message: 'Missing required fields: name, category, price, and description are required.' });
    }

    const { price: validBasePrice, discountPrice: validBaseDiscount } = validatePricePair({
      price,
      discountPrice,
    });
    const baseIdentifiers = validateManufacturerIdentifiers({
      barcode: req.body.barcode,
      gtin: req.body.gtin,
      mpn: req.body.mpn,
      modelNumber: req.body.modelNumber,
    });
    const customProductCode = req.body.productCode !== undefined ? validateCustomProductCode(req.body.productCode) : undefined;
    const parsedDetails = parseJsonField(details, 'product details') || {};
    const catFields = await resolveValidatedProductCategoryFields(req.body, parsedDetails);

    let existingImages = [];
    if (req.body.existingImages) {
      const parsedExisting = parseJsonField(req.body.existingImages, 'existingImages');
      existingImages = (Array.isArray(parsedExisting) ? parsedExisting : [parsedExisting]).filter(Boolean);
    }
    const newImages = (req.files && Array.isArray(req.files))
      ? req.files.filter(file => file.fieldname === 'images').map(file => file.path)
      : [];
    let updatedImages = [...existingImages, ...newImages];
    if (updatedImages.length === 0 && req.body.images) {
      const bodyImages = parseJsonField(req.body.images, 'images');
      updatedImages = (Array.isArray(bodyImages) ? bodyImages : [bodyImages]).filter(Boolean);
    }

    if (updatedImages.length === 0) {
      return res.status(400).json({ message: 'Product must have at least one image.' });
    }
    if (updatedImages.length > 5) {
      return res.status(400).json({ message: 'Product cannot have more than 5 images.' });
    }

    let expectedStockRevision;
    if (req.body.expectedStockRevision !== undefined && req.body.expectedStockRevision !== null && req.body.expectedStockRevision !== '') {
      expectedStockRevision = validatePositiveInt(req.body.expectedStockRevision, 'expectedStockRevision');
    }

    let parsedVariations = null;
    if (isVariationsEnabled) {
      parsedVariations = parseJsonField(variations, 'variations');
      if (!Array.isArray(parsedVariations) || parsedVariations.length === 0) {
        return res.status(400).json({ message: 'Product with variations must have at least one variation.' });
      }
      const seenKeys = new Set();
      for (const v of parsedVariations) {
        const key = buildCanonicalVariationKey(v.attributes);
        if (seenKeys.has(key)) {
          return res.status(409).json({ message: 'Duplicate variation attribute combinations are not allowed.' });
        }
        seenKeys.add(key);
        validatePricePair({
          price: v.price,
          discountPrice: v.discountPrice,
          fallbackRegularPrice: validBasePrice,
          allowUndefinedPrice: true,
        });
        validateManufacturerIdentifiers({ barcode: v.barcode, gtin: v.gtin, mpn: v.mpn });
        validateCustomSku(v.sku);
      }
    }

    const variationImageMap = extractVariationImageMap(req.files);
    const normalizeUrl = (url) => {
      if (!url) return '';
      try {
        const urlObj = new URL(url.trim());
        return `${urlObj.origin}${urlObj.pathname}`.replace(/\/$/, '');
      } catch {
        return url.trim().replace(/\/$/, '').split('?')[0].split('#')[0];
      }
    };

    let savedProduct = null;
    let candidateDeleteImages = [];
    let priorPrimaryImage = null;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const liveProduct = await Product.findById(req.params.id).session(session);
        if (!liveProduct) throw notFoundError('Product not found');
        const priceBefore = snapshotPrices(liveProduct);

        const currentRev = liveProduct.stockRevision || 0;
        if (expectedStockRevision !== undefined && currentRev !== expectedStockRevision) {
          throw conflictError('Product stock changed concurrently. Refresh and retry.');
        }

        const priorImages = [...(liveProduct.images || [])];
        priorPrimaryImage = priorImages[0] || null;
        const normalizedUpdatedImages = updatedImages.map(normalizeUrl);
        candidateDeleteImages = priorImages.filter((img) => {
          const norm = normalizeUrl(img);
          return img.startsWith('http') && !normalizedUpdatedImages.includes(norm);
        });

        // Stable productCode: preserve existing code unless absent; enforce uniqueness if custom.
        let nextProductCode = liveProduct.productCode;
        if (customProductCode && customProductCode !== liveProduct.productCode) {
          if (liveProduct.productCode) {
            throw conflictError('Existing productCode cannot be changed once assigned.');
          }
          const dupCode = await Product.exists({ _id: { $ne: liveProduct._id }, productCode: customProductCode }).session(session);
          if (dupCode) throw conflictError(`Product code ${customProductCode} is already in use.`);
          nextProductCode = customProductCode;
        } else if (!nextProductCode) {
          nextProductCode = await generateNextProductCode(Product, { details: parsedDetails }, { session });
        }

        const wasVariations = Boolean(liveProduct.hasVariations);
        if (wasVariations !== isVariationsEnabled) {
          const refs = await findProductHistoricalReferences(liveProduct._id, { session });
          if (refs.hasAnyReference) {
            throw conflictError('Cannot change variation mode for a product referenced by existing orders or sales.');
          }
        }

        let nextVariations;
        let nextStock = liveProduct.stock;

        if (isVariationsEnabled && Array.isArray(parsedVariations)) {
          const existingVars = Array.isArray(liveProduct.variations) ? liveProduct.variations : [];
          const refs = await findProductHistoricalReferences(liveProduct._id, { session });
          const matchedExistingIds = new Set();
          const usedSkus = new Set();

          nextVariations = parsedVariations.map((v) => {
            const variationKey = buildCanonicalVariationKey(v.attributes);
            let existing = v._id ? existingVars.find(ev => String(ev._id) === String(v._id)) : null;
            if (!existing) {
              existing = existingVars.find(ev => (ev.variationKey && ev.variationKey === variationKey) || sameAttributes(ev.attributes, v.attributes));
            }
            if (existing) matchedExistingIds.add(String(existing._id));

            // Preserve existing live stock; newly added variations initialize to 0 until adjusted explicitly.
            const liveVarStock = existing ? Number(existing.stock) || 0 : 0;
            const varPricePair = validatePricePair({
              price: v.price,
              discountPrice: v.discountPrice,
              fallbackRegularPrice: validBasePrice,
              allowUndefinedPrice: true,
            });
            const varIds = validateManufacturerIdentifiers({ barcode: v.barcode, gtin: v.gtin, mpn: v.mpn });

            let sku = validateCustomSku(v.sku) || (existing?.sku ? String(existing.sku).trim().toUpperCase() : undefined);
            if (sku) {
              if (usedSkus.has(sku)) {
                throw conflictError(`Duplicate variation SKU ${sku}.`);
              }
              usedSkus.add(sku);
            } else {
              sku = buildUniqueVariationSku(nextProductCode, v.attributes, usedSkus);
            }

            const variationImages = v._variationId && variationImageMap[v._variationId]
              ? variationImageMap[v._variationId]
              : (Array.isArray(v.images) ? v.images.filter(Boolean) : (existing?.images || []));

            return {
              ...(existing?._id ? { _id: existing._id } : {}),
              attributes: new Map(Object.entries(v.attributes || {})),
              stock: liveVarStock,
              price: varPricePair.price,
              discountPrice: varPricePair.discountPrice,
              images: variationImages,
              sku,
              variationKey,
              barcode: varIds.barcode ?? (req.body.clearVariationIdentifiers ? undefined : existing?.barcode),
              gtin: varIds.gtin ?? (req.body.clearVariationIdentifiers ? undefined : existing?.gtin),
              mpn: varIds.mpn ?? (req.body.clearVariationIdentifiers ? undefined : existing?.mpn),
              isActive: v.isActive !== undefined ? Boolean(v.isActive) : (existing?.isActive !== false),
            };
          });

          // Block removing any existing variation referenced in historical orders/sales.
          for (const ev of existingVars) {
            if (matchedExistingIds.has(String(ev._id))) continue;
            let evKey = ev.variationKey;
            if (!evKey && ev.attributes) {
              try { evKey = buildCanonicalVariationKey(ev.attributes); } catch { evKey = null; }
            }
            if (evKey && refs.referencedVariationKeys.has(evKey)) {
              throw conflictError('Cannot remove a variation referenced by historical orders or sales. Deactivate it instead.');
            }
          }

          const skusToCheck = nextVariations.map(v => v.sku).filter(Boolean);
          if (skusToCheck.length > 0) {
            const skuCollision = await Product.exists({
              _id: { $ne: liveProduct._id },
              'variations.sku': { $in: skusToCheck },
            }).session(session);
            if (skuCollision) {
              throw conflictError('One or more variation SKUs are already assigned to another product.');
            }
          }

          nextStock = computeActiveVariationStock(nextVariations);
        }

        const basePriceChanged = liveProduct.price !== validBasePrice || (liveProduct.discountPrice ?? undefined) !== validBaseDiscount;
        const varPriceChanged = Boolean(nextVariations && JSON.stringify(nextVariations.map(v => [v.variationKey, v.price ?? null, v.discountPrice ?? null])) !== JSON.stringify((liveProduct.variations || []).map(v => [v.variationKey, v.price ?? null, v.discountPrice ?? null])));
        if (basePriceChanged || varPriceChanged) {
          liveProduct.priceRevision = (liveProduct.priceRevision || 0) + 1;
        }

        liveProduct.name = String(name).trim();
        liveProduct.category = category;
        if (catFields.mainCategory !== undefined) liveProduct.mainCategory = catFields.mainCategory;
        if (catFields.subcategory !== undefined) liveProduct.subcategory = catFields.subcategory;
        if (catFields.brand !== undefined) liveProduct.brand = catFields.brand;
        if (catFields.condition !== undefined) liveProduct.condition = catFields.condition;
        if (catFields.compatibility !== undefined) liveProduct.compatibility = catFields.compatibility;
        if (catFields.connectorTypes !== undefined) liveProduct.connectorTypes = catFields.connectorTypes;
        if (catFields.specifications !== undefined) liveProduct.specifications = catFields.specifications;
        liveProduct.price = validBasePrice;
        liveProduct.discountPrice = validBaseDiscount;
        liveProduct.description = String(description).trim();
        liveProduct.longDescription = longDescription;
        liveProduct.images = updatedImages;
        liveProduct.warrantyPeriod = warrantyPeriod || liveProduct.warrantyPeriod || 'No Warranty';
        liveProduct.details = parsedDetails;
        liveProduct.kokoPay = parseBooleanFlag(kokoPay);
        liveProduct.hasVariations = isVariationsEnabled;
        liveProduct.productCode = nextProductCode;
        if (req.body.barcode !== undefined) liveProduct.barcode = baseIdentifiers.barcode;
        if (req.body.gtin !== undefined) liveProduct.gtin = baseIdentifiers.gtin;
        if (req.body.mpn !== undefined) liveProduct.mpn = baseIdentifiers.mpn;
        if (req.body.modelNumber !== undefined) liveProduct.modelNumber = baseIdentifiers.modelNumber;
        if (req.body.requiresSerialTracking !== undefined) {
          liveProduct.requiresSerialTracking = parseBooleanFlag(req.body.requiresSerialTracking);
        }
        if (req.body.isFeatured !== undefined) {
          liveProduct.isFeatured = parseBooleanFlag(req.body.isFeatured);
        }
        if (isVariationsEnabled && nextVariations !== undefined) {
          liveProduct.variations = nextVariations;
          liveProduct.stock = nextStock;
        } else {
          liveProduct.variations = undefined;
          liveProduct.stock = nextStock;
        }

        savedProduct = await liveProduct.save({ session });
        const priceEntries = diffPrices(priceBefore, savedProduct);
        if (priceEntries.length) {
          if (!(basePriceChanged || varPriceChanged)) {
            savedProduct.priceRevision = (savedProduct.priceRevision || 0) + 1;
            savedProduct = await savedProduct.save({ session });
          }
          await insertPriceHistory(priceEntries, {
            product: savedProduct,
            source: 'product_edit',
            actorId: req.admin?._id,
            reason: typeof req.body.priceChangeReason === 'string' ? req.body.priceChangeReason : '',
            revision: savedProduct.priceRevision || 0,
          }, session);
        }
      });
    } finally {
      await session.endSession();
    }

    // Delete replaced Cloudinary assets ONLY after DB commit and ONLY if unreferenced anywhere else.
    if (candidateDeleteImages.length > 0) {
      const refs = await findProductHistoricalReferences(savedProduct._id);
      const normPriorPrimary = priorPrimaryImage ? normalizeUrl(priorPrimaryImage) : '';
      await Promise.all(
        candidateDeleteImages.map(async (imageUrl) => {
          const isHistoricalPrimary = Boolean(normPriorPrimary && normalizeUrl(imageUrl) === normPriorPrimary);
          const referenced = await isImageStillReferenced(imageUrl, savedProduct._id, {
            isHistoricalPrimary,
            hasProductHistory: refs.hasAnyReference,
          });
          if (!referenced) {
            await destroyCloudinaryImageSafely(imageUrl);
          }
        })
      );
    }

    invalidateMetaCatalogFeedCache();
    return res.status(200).json({
      ...serializeProduct(savedProduct),
      stockProtected: true,
    });
  } catch (error) {
    return handleProductError(res, error, 'Failed to update product. Please check the provided data.');
  }
};

// Admin: Quick atomic price/sale-price update without touching stock or stockRevision
export const quickUpdateProductPrice = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found' });
    }
    const { price, discountPrice, variationId, sku, attributes, expectedPriceRevision } = req.body;
    const isVariationTarget = Boolean(variationId || sku || (attributes && Object.keys(attributes).length > 0));

    let expectedPriceRevNum;
    if (expectedPriceRevision !== undefined && expectedPriceRevision !== null && expectedPriceRevision !== '') {
      expectedPriceRevNum = validatePositiveInt(expectedPriceRevision, 'expectedPriceRevision');
    }

    let savedProduct;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const liveProduct = await Product.findById(req.params.id).session(session);
        if (!liveProduct) {
          throw notFoundError('Product not found');
        }

        const currentPriceRev = liveProduct.priceRevision || 0;
        const quickPriceBefore = snapshotPrices(liveProduct);
        if (expectedPriceRevNum !== undefined && currentPriceRev !== expectedPriceRevNum) {
          throw conflictError('Product price changed concurrently. Refresh and retry.');
        }

        if (isVariationTarget) {
          if (!liveProduct.hasVariations) {
            throw badRequestError('Target product does not use variations.');
          }
          const targetVar = findTargetVariation(liveProduct, { variationId, sku, attributes });
          if (!targetVar) {
            throw notFoundError('Target variation not found.');
          }
          const nextVarPriceRaw = price === null ? undefined : (price !== undefined ? price : targetVar.price);
          const nextVarDiscountRaw = discountPrice === null || discountPrice === ''
            ? undefined
            : (discountPrice !== undefined ? discountPrice : targetVar.discountPrice);
          const pair = validatePricePair({
            price: nextVarPriceRaw,
            discountPrice: nextVarDiscountRaw,
            fallbackRegularPrice: liveProduct.price,
            allowUndefinedPrice: true,
          });

          targetVar.price = pair.price;
          targetVar.discountPrice = pair.discountPrice;
        } else {
          const nextBasePrice = price !== undefined ? price : liveProduct.price;
          const nextBaseDiscount = discountPrice === null || discountPrice === ''
            ? undefined
            : (discountPrice !== undefined ? discountPrice : liveProduct.discountPrice);
          const pair = validatePricePair({
            price: nextBasePrice,
            discountPrice: nextBaseDiscount,
          });

          liveProduct.price = pair.price;
          liveProduct.discountPrice = pair.discountPrice;
        }

        liveProduct.priceRevision = currentPriceRev + 1;
        savedProduct = await liveProduct.save({ session });
        // Only genuine price changes create history; a no-op quick edit leaves the ledger untouched.
        await insertPriceHistory(diffPrices(quickPriceBefore, savedProduct), {
          product: savedProduct,
          source: 'quick_price',
          actorId: req.admin?._id,
          reason: typeof req.body.reason === 'string' ? req.body.reason : '',
          revision: savedProduct.priceRevision,
        }, session);
      });
    } finally {
      await session.endSession();
    }

    invalidateMetaCatalogFeedCache();
    return res.status(200).json(serializeProduct(savedProduct));
  } catch (error) {
    return handleProductError(res, error, 'Failed to update product price.');
  }
};

// Admin: Explicit atomic stock adjustment with required reason & concurrency protection
export const adjustProductStock = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found' });
    }
    const {
      delta,
      newStock,
      mode = delta !== undefined ? 'delta' : 'set',
      reason,
      notes = '',
      expectedStockRevision,
      variationId,
      sku,
      attributes,
    } = req.body;

    if (!reason || !STOCK_ADJUSTMENT_REASONS.includes(reason)) {
      return res.status(400).json({
        message: `Valid stock adjustment reason is required: ${STOCK_ADJUSTMENT_REASONS.join(', ')}.`,
      });
    }
    if (typeof notes !== 'string' || notes.length > 500) {
      return res.status(400).json({ message: 'Notes must be at most 500 characters.' });
    }
    if (!['delta', 'set'].includes(mode)) {
      return res.status(400).json({ message: 'Adjustment mode must be delta or set.' });
    }

    let expectedRevNum;
    if (expectedStockRevision !== undefined && expectedStockRevision !== null && expectedStockRevision !== '') {
      expectedRevNum = validatePositiveInt(expectedStockRevision, 'expectedStockRevision');
    }
    if (mode === 'set' && expectedRevNum === undefined) {
      return res.status(400).json({ message: 'expectedStockRevision is required when setting exact stock.' });
    }

    let parsedDelta;
    let parsedTargetStock;
    if (mode === 'delta') {
      const n = Number(delta);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n === 0) {
        return res.status(400).json({ message: 'delta must be a non-zero integer.' });
      }
      parsedDelta = n;
    } else {
      parsedTargetStock = validateNonNegativeIntStock(newStock, 'newStock');
    }

    let savedProduct;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const liveProduct = await Product.findById(req.params.id).session(session);
        if (!liveProduct) throw notFoundError('Product not found');

        const currentRev = liveProduct.stockRevision || 0;
        if (expectedRevNum !== undefined && currentRev !== expectedRevNum) {
          throw conflictError('Product stock changed concurrently. Refresh and retry.');
        }

        let previousStock;
        let nextStock;
        let appliedDelta;
        let variationSku = '';
        let movementVariation = null;

        if (liveProduct.hasVariations) {
          const targetVar = findTargetVariation(liveProduct, { variationId, sku, attributes });
          if (!targetVar) {
            throw badRequestError('Select a valid variation (variationId, sku, or attributes) for stock adjustment.');
          }
          previousStock = Number(targetVar.stock) || 0;
          nextStock = mode === 'delta' ? previousStock + parsedDelta : parsedTargetStock;
          if (nextStock < 0) {
            throw badRequestError(`Resulting variation stock cannot be negative (current: ${previousStock}).`);
          }
          appliedDelta = nextStock - previousStock;
          variationSku = targetVar.sku || '';
          movementVariation = targetVar;
          targetVar.stock = nextStock;
          liveProduct.stock = computeActiveVariationStock(liveProduct.variations);
        } else {
          if (variationId || sku || (attributes && Object.keys(attributes).length > 0)) {
            throw badRequestError('This product does not use variations.');
          }
          previousStock = Number(liveProduct.stock) || 0;
          nextStock = mode === 'delta' ? previousStock + parsedDelta : parsedTargetStock;
          if (nextStock < 0) {
            throw badRequestError(`Resulting stock cannot be negative (current: ${previousStock}).`);
          }
          appliedDelta = nextStock - previousStock;
          liveProduct.stock = nextStock;
        }

        liveProduct.stockRevision = currentRev + 1;
        liveProduct.lastStockAdjustment = {
          at: new Date(),
          by: req.admin?._id || undefined,
          reason,
          notes: notes.trim(),
          delta: appliedDelta,
          previousStock,
          newStock: nextStock,
          variationSku,
        };
        savedProduct = await liveProduct.save({ session });
        await recordInventoryMovement({
          product: savedProduct,
          variation: movementVariation,
          previousQuantity: previousStock,
          resultingQuantity: nextStock,
          movementType: ['correction', 'physical_count'].includes(reason) ? 'inventory_correction' : (appliedDelta > 0 ? 'manual_addition' : 'manual_deduction'),
          reason,
          notes: notes.trim(),
          reference: { type: 'Product', id: savedProduct._id, number: savedProduct.productCode || '' },
          actor: adminActor(req.admin?._id),
          idempotencyKey: `manual:${savedProduct._id}:${movementVariation?._id || 'base'}:rev${savedProduct.stockRevision}`,
        }, session);
      });
    } finally {
      await session.endSession();
    }

    invalidateMetaCatalogFeedCache();
    if (savedProduct?.lastStockAdjustment?.delta > 0 && savedProduct?._id) {
      scheduleRestockNotificationCheck(savedProduct._id);
    }
    return res.status(200).json(serializeProduct(savedProduct));
  } catch (error) {
    return handleProductError(res, error, 'Failed to adjust product stock.');
  }
};

// Admin: Update product visibility lifecycle status ('active' | 'inactive' | 'archived')
export const updateProductStatus = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found' });
    }
    const { status, reason = '' } = req.body;
    if (!['active', 'inactive', 'archived'].includes(status)) {
      return res.status(400).json({ message: 'Status must be active, inactive, or archived.' });
    }
    if (typeof reason !== 'string' || reason.length > 500) {
      return res.status(400).json({ message: 'Reason must be at most 500 characters.' });
    }

    const updateDoc = {
      status,
      isActive: status === 'active',
      archivedAt: status === 'archived' ? new Date() : null,
      archiveReason: status === 'archived' ? reason.trim() : '',
    };
    if (status === 'archived' && req.admin?._id) {
      updateDoc.archivedBy = req.admin._id;
    }

    const updated = await Product.findByIdAndUpdate(
      req.params.id,
      { $set: updateDoc },
      { returnDocument: 'after', runValidators: true }
    );
    if (!updated) {
      return res.status(404).json({ message: 'Product not found' });
    }

    invalidateMetaCatalogFeedCache();
    if (status === 'active' && updated?._id) {
      scheduleRestockNotificationCheck(updated._id);
    }
    return res.status(200).json(serializeProduct(updated));
  } catch (error) {
    return handleProductError(res, error, 'Failed to update product status.');
  }
};

// Admin: Toggle manual Featured promotional flag
export const updateProductFeatured = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found' });
    }
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }
    product.isFeatured = req.body?.isFeatured !== undefined ? Boolean(req.body.isFeatured) : !product.isFeatured;
    const saved = await product.save();
    return res.status(200).json(serializeProduct(saved));
  } catch (error) {
    return handleProductError(res, error, 'Failed to update featured state.');
  }
};

// Admin: Toggle individual variation visibility without touching variation stock or price
export const updateVariationVisibility = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.variationId)) {
      return res.status(404).json({ message: 'Product or variation not found' });
    }
    const { isActive } = req.body;
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ message: 'isActive boolean is required.' });
    }
    let saved;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const liveProduct = await Product.findById(req.params.id).session(session);
        if (!liveProduct || !liveProduct.hasVariations) {
          throw notFoundError('Variation product not found.');
        }
        const target = (liveProduct.variations || []).find((v) => String(v._id) === String(req.params.variationId));
        if (!target) {
          throw notFoundError('Variation not found.');
        }
        target.isActive = isActive;
        liveProduct.stock = computeActiveVariationStock(liveProduct.variations);
        saved = await liveProduct.save({ session });
      });
    } finally {
      await session.endSession();
    }
    invalidateMetaCatalogFeedCache();
    return res.status(200).json(serializeProduct(saved));
  } catch (error) {
    return handleProductError(res, error, 'Failed to update variation visibility.');
  }
};

// Archive a product while preserving historical records and Cloudinary images
export const deleteProduct = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim().slice(0, 500)
      : 'Archived via admin product removal';

    const archived = await Product.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          status: 'archived',
          isActive: false,
          archivedAt: new Date(),
          ...(req.admin?._id ? { archivedBy: req.admin._id } : {}),
          archiveReason: reason,
        },
      },
      { returnDocument: 'after' }
    );
    if (!archived) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    invalidateMetaCatalogFeedCache();
    return res.status(200).json({
      archived: true,
      message: 'Product archived successfully. Historical orders, invoices, and images were preserved.',
      product: serializeProduct(archived),
    });
  } catch (error) {
    return handleProductError(res, error, 'Request could not be completed.');
  }
};


// Get products by category
// Handles both new products (saved with subcategory) and legacy products (saved with parent category)
export const getProductsByCategory = async (req, res) => {
  try {
    const requestedCategory = String(req.params.category || '').trim();
    const requestedLower = requestedCategory.toLowerCase();

    const categoryHierarchy = {
      'Electronics': ['Mobile Phone', 'Laptops', 'Tablets', 'Smartwatches', 'Power Banks', 'Speakers'],
      'Mobile Accessories': ['Chargers', 'Phone Covers', 'Screen Protectors', 'Cables', 'Headphones', 'Earbuds', 'Other Accessories'],
      'Pre-owned Devices': ['Preowned Phones', 'Preowned Laptops', 'Preowned Tablets'],
    };

    const subcategoryDetectors = {
      'Mobile Phone': (d) => d && (d.camera || d.batteryCapacity || d.screenSize),
      'Laptops': (d) => d && (d.graphics || d.display),
      'Smartwatches': (d) => d && (d.caseMaterial || d.bandMaterial),
      'Tablets': (d) => d && d.screenSize && !d.camera && !d.graphics,
      'Power Banks': (d) => d && (d.capacity || d.modelNumber || d.maximumOutputPower),
      'Speakers': (d) => d && (d.driverSize || d.connectivity || d.batteryLife),
      'Preowned Phones': (d) => d && d.batteryHealth,
      'Preowned Laptops': (d) => d && d.condition && d.graphics,
      'Preowned Tablets': (d) => d && d.condition && !d.graphics && !d.batteryHealth,
      'Chargers': (d) => d && d.wattage,
      'Phone Covers': (d) => d && d.material && d.compatibility && !d.wattage && !d.length,
      'Screen Protectors': (d) => d && d.features && d.compatibility,
      'Cables': (d) => d && d.length && d.compatibility,
      'Headphones': (d) => d && d.driverSize,
      'Earbuds': (d) => d && d.noiseCancellation && !d.driverSize,
      'Other Accessories': (d) => d && d.type,
    };

    // 1. Resolve active Category by slug or explicit legacy alias.
    const matchedCategory = await Category.findOne({
      isActive: true,
      $or: [{ archivedAt: null }, { archivedAt: { $exists: false } }],
      $and: [
        {
          $or: [
            { slug: requestedLower },
            { legacyAliases: requestedCategory },
            { legacyAliases: requestedLower },
          ],
        },
      ],
    }).lean();

    let migratedCategoryIds = [];
    if (requestedLower === 'mobile-accessories') {
      const accessoryMains = await Category.find({
        isActive: true,
        $or: [{ archivedAt: null }, { archivedAt: { $exists: false } }],
        slug: { $in: ['charging-power', 'audio', 'cases-protection', 'wearables', 'tech-accessories'] },
      })
        .select('_id')
        .lean();
      migratedCategoryIds = accessoryMains.map((c) => c._id);
    } else if (matchedCategory) {
      migratedCategoryIds = [matchedCategory._id];
    }

    // 2. Legacy fallback ONLY for unmigrated products (mainCategory == null && subcategory == null).
    let parentCategory = null;
    for (const [parent, subs] of Object.entries(categoryHierarchy)) {
      if (subs.includes(requestedCategory)) {
        parentCategory = parent;
        break;
      }
    }

    const legacyNames = new Set([requestedCategory]);
    if (requestedLower === 'mobile-accessories') {
      legacyNames.add('Mobile Accessories');
    }
    if (requestedLower === 'mobile-phones') {
      legacyNames.add('Mobile Phone');
      legacyNames.add('Electronics');
    }
    if (matchedCategory && Array.isArray(matchedCategory.legacyAliases)) {
      for (const alias of matchedCategory.legacyAliases) {
        legacyNames.add(alias);
      }
    }
    if (parentCategory) legacyNames.add(parentCategory);

    const legacyCategoryFilter =
      legacyNames.size === 1 ? [...legacyNames][0] : { $in: [...legacyNames] };
    const unmigratedQuery = {
      mainCategory: null,
      subcategory: null,
      category: legacyCategoryFilter,
    };

    const productQuery =
      migratedCategoryIds.length > 0
        ? {
            ...PUBLIC_PRODUCT_QUERY,
            $or: [
              { mainCategory: { $in: migratedCategoryIds } },
              { subcategory: { $in: migratedCategoryIds } },
              unmigratedQuery,
            ],
          }
        : {
            ...PUBLIC_PRODUCT_QUERY,
            ...unmigratedQuery,
          };

    // One Product.find round trip; preserve hydrated exact-match and lean legacy response behavior.
    const matches = await timeMongo(req, Product.find(productQuery).lean());

    const migratedIdSet = new Set(migratedCategoryIds.map((id) => String(id)));
    const exactMatches = matches
      .filter((p) => {
        const isMigratedMatch =
          (p.mainCategory && migratedIdSet.has(String(p.mainCategory))) ||
          (p.subcategory && migratedIdSet.has(String(p.subcategory)));
        const isUnmigratedExact =
          !p.mainCategory &&
          !p.subcategory &&
          (p.category === requestedCategory ||
            (matchedCategory?.legacyAliases || []).includes(p.category));
        return isMigratedMatch || isUnmigratedExact;
      })
      .map((p) => Product.hydrate(p));

    let products = [...exactMatches];
    if (parentCategory) {
      const parentProducts = matches.filter(
        (p) => !p.mainCategory && !p.subcategory && p.category === parentCategory
      );
      const detector = subcategoryDetectors[requestedCategory];
      if (detector && parentProducts.length > 0) {
        const existingIds = new Set(products.map((p) => p._id.toString()));
        const detected = parentProducts.filter(
          (p) => detector(p.details) && !existingIds.has(p._id.toString())
        );
        products = [...products, ...detected];
      }
    }

    // 3. Normalized category-specific query filters (brand, compatibility, connector, condition, price, stock, spec_*)
    const brandFilter = typeof req.query.brand === 'string' ? req.query.brand.trim().toLowerCase() : '';
    const compatFilter = typeof req.query.compatibility === 'string' ? req.query.compatibility.trim().toLowerCase() : '';
    const connectorFilter = typeof req.query.connector === 'string' ? req.query.connector.trim().toLowerCase() : '';
    const conditionFilter = typeof req.query.condition === 'string' ? req.query.condition.trim().toLowerCase() : '';
    const inStockOnly = req.query.inStock === 'true';
    const minPrice = req.query.minPrice !== undefined && req.query.minPrice !== '' ? Number(req.query.minPrice) : null;
    const maxPrice = req.query.maxPrice !== undefined && req.query.maxPrice !== '' ? Number(req.query.maxPrice) : null;
    const specFilters = Object.entries(req.query || {})
      .filter(([k, v]) => k.startsWith('spec_') && typeof v === 'string' && v.trim() !== '')
      .map(([k, v]) => [k.slice(5), v.trim().toLowerCase()]);

    if (brandFilter || compatFilter || connectorFilter || conditionFilter || inStockOnly || minPrice !== null || maxPrice !== null || specFilters.length > 0) {
      products = products.filter((p) => {
        if (brandFilter) {
          const b = String(p.brand || p.details?.brand || '').trim().toLowerCase();
          if (b !== brandFilter) return false;
        }
        if (compatFilter) {
          const list = Array.isArray(p.compatibility) ? p.compatibility.map((c) => String(c).toLowerCase()) : [];
          if (!list.includes(compatFilter)) return false;
        }
        if (connectorFilter) {
          const list = Array.isArray(p.connectorTypes) ? p.connectorTypes.map((c) => String(c).toLowerCase()) : [];
          if (!list.includes(connectorFilter)) return false;
        }
        if (conditionFilter) {
          if (String(p.condition || '').toLowerCase() !== conditionFilter) return false;
        }
        const activeVars = p.hasVariations && Array.isArray(p.variations)
          ? p.variations.filter((v) => v && v.isActive !== false)
          : [];
        if (activeVars.length > 0) {
          const hasMatchingVar = activeVars.some((v) => {
            if (inStockOnly && Number(v.stock || 0) <= 0) return false;
            const priceVal = Number(v.discountPrice || v.price || p.discountPrice || p.price || 0);
            if (minPrice !== null && Number.isFinite(minPrice) && priceVal < minPrice) return false;
            if (maxPrice !== null && Number.isFinite(maxPrice) && priceVal > maxPrice) return false;
            return true;
          });
          if (!hasMatchingVar) return false;
        } else {
          if (inStockOnly && Number(p.stock || 0) <= 0) return false;
          const priceVal = Number(p.discountPrice || p.price || 0);
          if (minPrice !== null && Number.isFinite(minPrice) && priceVal < minPrice) return false;
          if (maxPrice !== null && Number.isFinite(maxPrice) && priceVal > maxPrice) return false;
        }
        for (const [sKey, sVal] of specFilters) {
          const rawSpec = p.specifications?.[sKey] ?? p.details?.[sKey];
          if (rawSpec === undefined || rawSpec === null) return false;
          if (String(rawSpec).trim().toLowerCase() !== sVal) return false;
        }
        return true;
      });
    }

    const serializedProducts = await attachPublicBestSellerFlag(products.map((product) => serializePublicProduct(product)));
    res.status(200).json(serializedProducts);
  } catch (error) {
    recordCatalogError(req, error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Add a review to a product
export const addReview = async (req, res) => {
  try {
    // Assuming req.user is set by your authentication middleware and contains _id
    if (!req.user || !req.user._id) {
      return res.status(401).json({ message: 'Authentication required to add a review.' });
    }

    const { rating, comment } = req.body;
    const productId = req.params.id;

    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    // Check if the user has purchased this product
    const { default: Order } = await import('../models/Order.js');
    const { default: ToBeShipped } = await import('../models/ToBeShipped.js');
    
    const [userOrders, userShippedOrders] = await Promise.all([
      Order.find({ user: req.user._id }).populate('orderItems.product'),
      ToBeShipped.find({ user: req.user._id }).populate('orderItems.product')
    ]);

    const allOrders = [...userOrders, ...userShippedOrders];

    // Check if any DELIVERED order contains this product (reviews only after delivery)
    const isDelivered = (order) => {
      const status = (order.status || '').toLowerCase();
      return status === 'delivered';
    };

    const hasDeliveredProduct = allOrders.some(order => {
      if (!isDelivered(order)) return false;
      if (order.orderItems && Array.isArray(order.orderItems)) {
        return order.orderItems.some(item => {
          const itemProductId = item.product?._id || item.product;
          return itemProductId && itemProductId.toString() === productId.toString();
        });
      }
      return false;
    });

    if (!hasDeliveredProduct) {
      return res.status(403).json({ message: 'You can only review products after they have been delivered.' });
    }

    // Check if the user has already reviewed this product
    const alreadyReviewed = product.reviews.find(
      (r) => r.user && r.user.toString() === req.user._id.toString()
    );

    if (alreadyReviewed) {
      return res.status(400).json({ message: 'You have already reviewed this product.' });
    }

    const review = {
      user: req.user._id, // User's ObjectId from authentication middleware
      rating: Number(rating), // Ensure rating is a number
      comment,
      date: new Date() // Use `date` field as per your Product schema review subdocument
    };

    product.reviews.push(review);

    // Update product's aggregate review statistics
    product.numReviews = product.reviews.length;
    product.rating = product.reviews.reduce((acc, item) => item.rating + acc, 0) / product.reviews.length;

    await product.save();

    // After saving, re-fetch the product to ensure the newly added review's user data is populated.
    // This provides the frontend with the user's 'name' immediately.
    const savedProductWithPopulatedReviews = await Product.findById(productId).populate({
        path: 'reviews.user',
        select: 'name', // Select only the 'name' field from the User model
        model: userModel // Explicitly specify the User model to populate from
    });

    // Find the newly added review from the fully populated product object
    const newReview = savedProductWithPopulatedReviews.reviews.find(
        (r) => r.user && r.user._id.toString() === req.user._id.toString()
    );

    res.status(201).json({ message: 'Review added successfully', review: newReview });

  } catch (error) {
    console.error('Error adding review:', error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message }); // Mongoose validation errors
    }
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Get all reviews for a product
export const getReviews = async (req, res) => {
  try {
    // Find the product by ID and select only the 'reviews' field, then populate the 'user' field within reviews
    const product = await Product.findById(req.params.id).select('reviews').populate({
      path: 'reviews.user',  // Path to the 'user' field within each review in the 'reviews' array
      select: 'name',        // Select only the 'name' field from the referenced User document
      model: userModel       // Explicitly tell Mongoose to use your userModel for population
    });

    if (!product) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    // Ensure reviews is an array before sending (it should be, but good for robustness)
    res.status(200).json(Array.isArray(product.reviews) ? product.reviews : []);

  } catch (error) {
    console.error('Error fetching reviews:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Get products with stock less than 5 but greater than 0
export const getLowStockProducts = async (req, res) => {
  try {
    const candidates = await Product.find(ACTIVE_ADMIN_STOCK_QUERY);
    const products = candidates.filter((p) => {
      const effectiveStock = p.hasVariations
        ? computeActiveVariationStock(p.variations)
        : Math.max(0, Number(p.stock) || 0);
      return effectiveStock > 0 && effectiveStock < 5;
    });
    res.status(200).json(products.map(serializeProduct));
  } catch (error) {
    console.error('Error fetching low stock products:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Get active products whose effective active stock is 0
export const getOutOfStockProducts = async (req, res) => {
  try {
    const candidates = await Product.find(ACTIVE_ADMIN_STOCK_QUERY);
    const products = candidates.filter((p) => {
      const effectiveStock = p.hasVariations
        ? computeActiveVariationStock(p.variations)
        : Math.max(0, Number(p.stock) || 0);
      return effectiveStock <= 0;
    });
    res.status(200).json(products.map(serializeProduct));
  } catch (error) {
    console.error('Error fetching out of stock products:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Search products by name (case-insensitive, partial match)
export const searchProducts = async (req, res) => {
  try {
    const { query } = req.query;
    if (typeof query !== 'string' || query.length > 100) return res.status(400).json({ message: 'Search must contain at most 100 characters.' });
    if (!query || query.trim() === '') {
      return res.status(200).json([]); // Return empty array if query is empty
    }
    // Use regex for case-insensitive partial matching on publicly visible products only
    const products = await timeMongo(req, Product.find({
      ...PUBLIC_PRODUCT_QUERY,
      name: { $regex: escapeRegex(query.trim()), $options: 'i' }
    }).limit(50).maxTimeMS(2000));
    res.status(200).json(await attachPublicBestSellerFlag(products.map(serializePublicProduct)));
  } catch (error) {
    recordCatalogError(req, error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// ============== NEW ARRIVALS MANAGEMENT ==============

// Get all new arrival products (sorted by newArrivalOrder)
export const getNewArrivals = async (req, res) => {
  try {
    const products = await Product.find({ ...PUBLIC_PRODUCT_QUERY, isNewArrival: true })
      .sort({ newArrivalOrder: 1 });
    res.status(200).json(await attachPublicBestSellerFlag(products.map(serializePublicProduct)));
  } catch (error) {
    console.error('Error fetching new arrivals:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Toggle product as new arrival
export const toggleNewArrival = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await Product.findById(id);
    
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    // Toggle the isNewArrival status
    product.isNewArrival = !product.isNewArrival;
    
    // If adding to new arrivals, set order to end of list
    if (product.isNewArrival) {
      const maxOrder = await Product.findOne({ isNewArrival: true })
        .sort({ newArrivalOrder: -1 })
        .select('newArrivalOrder');
      product.newArrivalOrder = maxOrder ? maxOrder.newArrivalOrder + 1 : 1;
    } else {
      product.newArrivalOrder = 0;
    }

    await product.save();
    res.status(200).json(product);
  } catch (error) {
    console.error('Error toggling new arrival:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Update new arrivals order (bulk update)
export const updateNewArrivalsOrder = async (req, res) => {
  try {
    const { orderedProducts } = req.body; // Array of { id, newArrivalOrder }
    
    if (!Array.isArray(orderedProducts)) {
      return res.status(400).json({ message: 'orderedProducts must be an array' });
    }

    const updatePromises = orderedProducts.map((item, index) => 
      Product.findByIdAndUpdate(item.id, { newArrivalOrder: index + 1 })
    );

    await Promise.all(updatePromises);
    res.status(200).json({ message: 'New arrivals order updated successfully' });
  } catch (error) {
    console.error('Error updating new arrivals order:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// ============== PRODUCT DISPLAY ORDER MANAGEMENT ==============

// Update products display order (bulk update)
export const updateProductsOrder = async (req, res) => {
  try {
    const { orderedProducts } = req.body; // Array of { id, displayOrder }
    
    if (!Array.isArray(orderedProducts)) {
      return res.status(400).json({ message: 'orderedProducts must be an array' });
    }

    const updatePromises = orderedProducts.map((item, index) => 
      Product.findByIdAndUpdate(item.id, { displayOrder: index + 1 })
    );

    await Promise.all(updatePromises);
    res.status(200).json({ message: 'Products order updated successfully' });
  } catch (error) {
    console.error('Error updating products order:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};

// Get all products sorted by display order
export const getProductsSorted = async (req, res) => {
  try {
    const products = await Product.find(PUBLIC_PRODUCT_QUERY)
      .sort({ displayOrder: 1, createdAt: -1 });
    res.status(200).json(await attachPublicBestSellerFlag(products.map(serializePublicProduct)));
  } catch (error) {
    console.error('Error fetching sorted products:', error);
    res.status(500).json({ message: 'Request could not be completed.' });
  }
};
