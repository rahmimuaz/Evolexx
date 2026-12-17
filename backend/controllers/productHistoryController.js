import mongoose from 'mongoose';
import asyncHandler from 'express-async-handler';
import InventoryMovement, { INVENTORY_MOVEMENT_TYPES } from '../models/InventoryMovement.js';
import PriceHistory from '../models/PriceHistory.js';
import Product from '../models/Product.js';
import { badRequest } from '../utils/productSelection.js';
import { escapeRegex } from '../utils/validation.js';

const COLOMBO_OFFSET = '+05:30';

// Date-only filters are interpreted as Asia/Colombo business days; full ISO timestamps are used as given.
function parseBoundary(value, endOfDay, name) {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}${COLOMBO_OFFSET}`)
    : new Date(raw);
  if (Number.isNaN(date.getTime())) throw badRequest(`Invalid ${name} date.`);
  return date;
}

function pagination(query) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 25));
  return { page, limit, skip: (page - 1) * limit };
}

function dateFilter(query) {
  const from = parseBoundary(query.from, false, 'from');
  const to = parseBoundary(query.to, true, 'to');
  if (from && to && from > to) throw badRequest('from must not be after to.');
  if (!from && !to) return null;
  return { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
}

function searchClause(q, fields, { allowReferenceId = false } = {}) {
  if (typeof q !== 'string' || !q.trim()) return null;
  const term = q.trim().slice(0, 100);
  const rx = new RegExp(escapeRegex(term), 'i');
  const or = fields.map((f) => ({ [f]: rx }));
  if (allowReferenceId && mongoose.Types.ObjectId.isValid(term)) {
    or.push({ 'reference.id': new mongoose.Types.ObjectId(term) });
  }
  return { $or: or };
}

async function requireProduct(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  return Product.findById(id).select('_id name productCode').lean();
}

function envelope(res, items, total, { page, limit }) {
  res.set('Cache-Control', 'no-store');
  res.json({ items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
}

async function runInventoryQuery(req, res, baseFilter) {
  const pg = pagination(req.query);
  const filter = { ...baseFilter };
  if (req.query.movementType) {
    if (!INVENTORY_MOVEMENT_TYPES.includes(req.query.movementType)) throw badRequest('Invalid movementType.');
    filter.movementType = req.query.movementType;
  }
  const range = dateFilter(req.query);
  if (range) filter.createdAt = range;
  const search = searchClause(req.query.q, ['productCode', 'variationSku', 'reference.number'], { allowReferenceId: true });
  if (search) Object.assign(filter, search);
  const [items, total] = await Promise.all([
    InventoryMovement.find(filter).sort({ createdAt: -1, _id: -1 }).skip(pg.skip).limit(pg.limit).lean(),
    InventoryMovement.countDocuments(filter),
  ]);
  envelope(res, items, total, pg);
}

// @route GET /api/products/admin/inventory-history  (admin; all products, searchable)
export const getInventoryHistoryAll = asyncHandler(async (req, res) => runInventoryQuery(req, res, {}));

// @route GET /api/products/admin/:id/inventory-history
export const getProductInventoryHistory = asyncHandler(async (req, res) => {
  const product = await requireProduct(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found' });
  return runInventoryQuery(req, res, { product: product._id });
});

// @route GET /api/products/admin/:id/variations/:variationId/inventory-history
export const getVariationInventoryHistory = asyncHandler(async (req, res) => {
  const product = await requireProduct(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found' });
  if (!mongoose.Types.ObjectId.isValid(req.params.variationId)) return res.status(404).json({ message: 'Variation not found' });
  return runInventoryQuery(req, res, { product: product._id, variationId: new mongoose.Types.ObjectId(req.params.variationId) });
});

async function runPriceQuery(req, res, baseFilter) {
  const pg = pagination(req.query);
  const filter = { ...baseFilter };
  if (req.query.scope) {
    if (!['product', 'variation'].includes(req.query.scope)) throw badRequest('Invalid scope.');
    filter.scope = req.query.scope;
  }
  if (req.query.changeSource) {
    if (!['product_created', 'product_edit', 'quick_price'].includes(req.query.changeSource)) {
      throw badRequest('Invalid changeSource.');
    }
    filter.changeSource = req.query.changeSource;
  }
  if (req.query.variationId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.variationId)) throw badRequest('Invalid variationId.');
    filter.variationId = new mongoose.Types.ObjectId(req.query.variationId);
  }
  const range = dateFilter(req.query);
  if (range) filter.createdAt = range;
  const search = searchClause(req.query.q, ['productCode', 'variationSku']);
  if (search) Object.assign(filter, search);
  const [items, total] = await Promise.all([
    PriceHistory.find(filter).sort({ createdAt: -1, _id: -1 }).skip(pg.skip).limit(pg.limit).lean(),
    PriceHistory.countDocuments(filter),
  ]);
  envelope(res, items, total, pg);
}

// @route GET /api/products/admin/price-history
export const getPriceHistoryAll = asyncHandler(async (req, res) => runPriceQuery(req, res, {}));

// @route GET /api/products/admin/:id/price-history
export const getProductPriceHistory = asyncHandler(async (req, res) => {
  const product = await requireProduct(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found' });
  return runPriceQuery(req, res, { product: product._id });
});
