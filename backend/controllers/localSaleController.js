import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import asyncHandler from 'express-async-handler';
import QRCode from 'qrcode';
import LocalSale from '../models/LocalSale.js';
import LocalSaleIdempotency from '../models/LocalSaleIdempotency.js';
import Product from '../models/Product.js';
import { invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';
import { badRequest, computeActiveVariationStock, resolveSelection, sameAttributes } from '../utils/productSelection.js';
import { buildCanonicalVariationKey } from '../utils/productCodes.js';
import { adminActor, movementKey, recordInventoryMovement, stockOf } from '../services/inventoryMovements.js';
import { text, money, email } from '../utils/validation.js';
import {
  IDEMPOTENCY_TTL_MS,
  STALE_LOCK_MS,
  parseIdempotencyKey,
  computeLocalSaleRequestHash,
  generateClaimToken,
  isUncertainCommitError,
  createLocalSaleIdempotencyIndexVerifier,
} from '../utils/localSaleIdempotency.js';

const LOCAL_PAYMENT_METHODS = Object.freeze(['cash', 'card', 'bank_transfer', 'other']);
const LOCAL_PAYMENT_STATUSES = Object.freeze(['paid', 'partial', 'unpaid']);
const VOID_RESTOCK_DISPOSITIONS = Object.freeze(['sellable', 'damaged', 'lost', 'unreturned']);

const ensureLocalSaleIdempotencyIndex = createLocalSaleIdempotencyIndexVerifier(LocalSaleIdempotency);

export const resetLocalSaleIdempotencyIndexVerification = () => {
  ensureLocalSaleIdempotencyIndex.reset();
};

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const conflict = (message) => httpError(409, message);
const notFound = (message) => httpError(404, message);
const serviceUnavailable = (message) => httpError(503, message);
const manualReconciliationError = (message) =>
  httpError(409, message, { manualReconciliation: true });

const optionalText = (value, name, max = 500) => {
  if (value === undefined || value === null || value === '') return undefined;
  return text(value, name, max);
};

const invoiceUrl = (sale) =>
  `${process.env.CLIENT_URL || 'http://localhost:3000'}/invoice/${sale._id}?token=${sale.shareToken}`;

const loadSaleForReplay = async (saleId, adminId) => {
  if (!saleId) return null;
  const query = { _id: saleId, ...(adminId ? { createdBy: adminId } : {}) };
  return LocalSale.findOne(query).select('+shareToken').lean();
};

const sendIdempotentReplay = async (res, record, adminId) => {
  const existingSale = await loadSaleForReplay(record.localSaleId, adminId);
  if (!existingSale) {
    return res.status(409).json({
      message: 'Previous local sale record could not be loaded. Check Local Sales history before retrying.',
    });
  }
  return res.status(200).set('X-Idempotent-Replayed', 'true').json(existingSale);
};

const buildVariationSnapshotFields = (selection, product) => {
  if (!selection?.variation) {
    return { productCode: product.productCode || undefined };
  }
  let variationKey;
  try {
    variationKey = selection.variation.variationKey || buildCanonicalVariationKey(selection.selectedVariation?.attributes);
  } catch {
    variationKey = undefined;
  }
  return {
    productCode: product.productCode || undefined,
    variationSku: selection.variation.sku || undefined,
    variationKey,
  };
};

const hasAttributesObject = (attributes) => {
  if (!attributes) return false;
  if (attributes instanceof Map) return attributes.size > 0;
  return typeof attributes === 'object' && Object.keys(attributes).length > 0;
};

async function restoreLocalSaleItemUnits(item, sellableQty, session, ctx = {}) {
  if (!Number.isSafeInteger(sellableQty) || sellableQty < 1) return;
  if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || sellableQty > item.quantity) {
    throw manualReconciliationError('Invalid historical local sale quantity; manual reconciliation required.');
  }
  const product = await Product.findById(item.product?._id || item.product).session(session);
  if (!product) {
    throw manualReconciliationError('Product missing; manual inventory reconciliation required.');
  }

  const isVariationItem = Boolean(
    hasAttributesObject(item.selectedVariation?.attributes) || item.variationKey || item.variationSku
  );
  let movementVariation = null;
  let previousQuantity;
  if (isVariationItem) {
    if (!product.hasVariations || !Array.isArray(product.variations)) {
      throw manualReconciliationError('Product variation configuration changed; manual inventory reconciliation required.');
    }
    const variation = product.variations.find((v) => {
      if (item.variationKey && v.variationKey === item.variationKey) return true;
      if (hasAttributesObject(item.selectedVariation?.attributes) && sameAttributes(v.attributes, item.selectedVariation.attributes)) {
        return true;
      }
      return Boolean(item.variationSku && v.sku && v.sku === item.variationSku);
    });
    if (!variation) {
      throw manualReconciliationError('Variation missing; manual inventory reconciliation required.');
    }
    movementVariation = variation;
    previousQuantity = stockOf(product, variation);
    variation.stock += sellableQty;
    product.stock = computeActiveVariationStock(product.variations);
  } else {
    if (product.hasVariations) {
      throw manualReconciliationError('Product converted to variations; manual inventory reconciliation required.');
    }
    previousQuantity = stockOf(product, null);
    product.stock += sellableQty;
  }

  product.stockRevision = (product.stockRevision || 0) + 1;
  await product.save({ session });
  if (ctx.sale) {
    await recordInventoryMovement({
      product,
      variation: movementVariation,
      previousQuantity,
      resultingQuantity: previousQuantity + sellableQty,
      movementType: 'pos_void_restock',
      reason: 'Voided local sale returned as sellable',
      reference: { type: 'LocalSale', id: ctx.sale._id, number: ctx.sale.invoiceNumber || '', itemIndex: ctx.itemIndex },
      actor: adminActor(ctx.adminId),
      idempotencyKey: movementKey('pos_void_restock', 'LocalSale', ctx.sale._id, product, movementVariation, ctx.itemIndex),
    }, session);
  }
}

function buildValidatedRestockPlan(sale, body = {}) {
  const saleItems = Array.isArray(sale.items) ? sale.items : [];
  const rawList = body?.itemDispositions;
  const legacyDisposition = body?.disposition;

  if (Array.isArray(rawList)) {
    if (rawList.length !== saleItems.length) {
      throw badRequest('itemDispositions must inspect every item on the local sale.');
    }
    const seen = new Set();
    const byIndex = new Map();
    for (const entry of rawList) {
      const idx = entry?.itemIndex;
      if (!Number.isInteger(idx) || idx < 0 || idx >= saleItems.length || seen.has(idx)) {
        throw badRequest('Invalid or duplicate itemIndex in itemDispositions.');
      }
      seen.add(idx);
      const item = saleItems[idx];
      const sellableQty = entry?.sellableQty ?? 0;
      const damagedQty = entry?.damagedQty ?? 0;
      const lostQty = entry?.lostQty ?? 0;
      const unreturnedQty = entry?.unreturnedQty ?? 0;
      const counts = [sellableQty, damagedQty, lostQty, unreturnedQty];
      if (!counts.every((n) => Number.isSafeInteger(n) && n >= 0)) {
        throw badRequest('All disposition quantities must be non-negative whole numbers.');
      }
      const total = sellableQty + damagedQty + lostQty + unreturnedQty;
      if (total !== item.quantity) {
        throw badRequest(
          `Disposition quantities for item #${idx + 1} must sum to sold quantity (${item.quantity}).`
        );
      }
      byIndex.set(idx, {
        sellableQty,
        damagedQty,
        lostQty,
        unreturnedQty,
        notes: optionalText(entry?.notes, 'item restock notes', 500) || '',
      });
    }
    return byIndex;
  }

  if (!VOID_RESTOCK_DISPOSITIONS.includes(legacyDisposition)) {
    throw badRequest(
      `Provide either itemDispositions or a disposition from: ${VOID_RESTOCK_DISPOSITIONS.join(', ')}.`
    );
  }
  const byIndex = new Map();
  saleItems.forEach((item, idx) => {
    byIndex.set(idx, {
      sellableQty: legacyDisposition === 'sellable' ? item.quantity : 0,
      damagedQty: legacyDisposition === 'damaged' ? item.quantity : 0,
      lostQty: legacyDisposition === 'lost' ? item.quantity : 0,
      unreturnedQty: legacyDisposition === 'unreturned' ? item.quantity : 0,
      notes: '',
    });
  });
  return byIndex;
}

function summarizeRestockPlan(byIndex) {
  const summary = {
    sellableQty: 0,
    damagedQty: 0,
    lostQty: 0,
    unreturnedQty: 0,
    restockedQty: 0,
  };
  for (const plan of byIndex.values()) {
    summary.sellableQty += plan.sellableQty;
    summary.damagedQty += plan.damagedQty;
    summary.lostQty += plan.lostQty;
    summary.unreturnedQty += plan.unreturnedQty;
    summary.restockedQty += plan.sellableQty;
  }
  const nonSellable = summary.damagedQty + summary.lostQty + summary.unreturnedQty;
  let restockDisposition = 'mixed_no_restock';
  if (summary.sellableQty > 0 && nonSellable === 0) {
    restockDisposition = 'sellable_restocked';
  } else if (summary.sellableQty > 0) {
    restockDisposition = 'partial_restocked';
  } else if (summary.damagedQty > 0 && summary.lostQty === 0 && summary.unreturnedQty === 0) {
    restockDisposition = 'damaged';
  } else if (summary.lostQty > 0 && summary.damagedQty === 0 && summary.unreturnedQty === 0) {
    restockDisposition = 'lost';
  } else if (summary.unreturnedQty > 0 && summary.damagedQty === 0 && summary.lostQty === 0) {
    restockDisposition = 'unreturned';
  }
  return { summary, restockDisposition };
}

// @desc    Create a local POS sale with server-side idempotency and transactional stock deduction
// @route   POST /api/local-sales
// @access  Private/Admin
export const createLocalSale = asyncHandler(async (req, res) => {
  const idempotencyKey = parseIdempotencyKey(req);
  const { items, paymentMethod = 'cash' } = req.body;
  const paymentStatus = String(req.body.paymentStatus ?? 'paid').trim().toLowerCase();

  if (!LOCAL_PAYMENT_METHODS.includes(paymentMethod)) {
    throw badRequest(`Invalid payment method. Allowed: ${LOCAL_PAYMENT_METHODS.join(', ')}.`);
  }
  if (!LOCAL_PAYMENT_STATUSES.includes(paymentStatus)) {
    throw badRequest(`Invalid payment status. Allowed: ${LOCAL_PAYMENT_STATUSES.join(', ')}.`);
  }
  const hasExplicitCollected =
    req.body.collectedAmount !== undefined &&
    req.body.collectedAmount !== null &&
    req.body.collectedAmount !== '';
  const parsedCollectedAmount = hasExplicitCollected
    ? money(Number(req.body.collectedAmount), 'collected amount')
    : null;
  if (!Array.isArray(items) || !items.length || items.length > 50) {
    throw badRequest('Select 1–50 items.');
  }

  for (const item of items) {
    if (!item?.product || !mongoose.Types.ObjectId.isValid(item.product)) {
      throw badRequest('Each sale item must reference a valid product.');
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw badRequest('Quantity must be a positive whole number.');
    }
    const parsedUnitPrice = money(Number(item.unitPrice), 'unit price');
    if (parsedUnitPrice <= 0) {
      throw badRequest('Unit price must be greater than 0.');
    }
  }

  const customerName = text(req.body.customerName, 'customer name', 100);
  const customerPhone = text(req.body.customerPhone, 'phone', 40);
  const customerEmail = req.body.customerEmail ? email(req.body.customerEmail) : '';
  const customerAddress = req.body.customerAddress ? text(req.body.customerAddress, 'address', 500) : '';
  const notes = req.body.notes ? text(req.body.notes, 'notes', 2000) : '';
  const tax = money(req.body.tax ?? 0, 'tax');
  const discount = money(req.body.discount ?? 0, 'discount');

  const preSubtotal = money(
    items.reduce((sum, item) => sum + money(Number(item.unitPrice) * item.quantity, 'line total'), 0),
    'subtotal'
  );
  if (discount > preSubtotal + tax) {
    throw badRequest('Discount cannot exceed subtotal plus tax.');
  }

  let claim = null;
  let claimToken = null;
  let requestHash = null;

  if (idempotencyKey) {
    const indexReady = await ensureLocalSaleIdempotencyIndex();
    if (!indexReady) {
      throw serviceUnavailable('Local sale idempotency protection is not ready. Please try again shortly.');
    }

    requestHash = computeLocalSaleRequestHash({
      customerName,
      customerPhone,
      customerEmail,
      customerAddress,
      paymentMethod,
      paymentStatus,
      collectedAmount: parsedCollectedAmount,
      notes,
      tax,
      discount,
      items,
    });

    const now = new Date();
    const staleCutoff = new Date(now.getTime() - STALE_LOCK_MS);
    const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

    let existing = await LocalSaleIdempotency.findOne({
      admin: req.admin._id,
      key: idempotencyKey,
    }).lean();

    if (existing) {
      if (existing.status === 'completed') {
        if (existing.requestHash !== requestHash) {
          throw conflict('This Idempotency-Key was already used for a different local sale payload.');
        }
        return await sendIdempotentReplay(res, existing, req.admin._id);
      }
      if (existing.requestHash !== requestHash) {
        throw conflict('This Idempotency-Key is already in use for a different local sale payload.');
      }
      if (existing.lockedAt && new Date(existing.lockedAt) > staleCutoff) {
        return res
          .status(409)
          .set('Retry-After', '2')
          .json({ message: 'This local sale submission is currently being processed. Please wait a moment.' });
      }
      claimToken = generateClaimToken();
      const reclaimed = await LocalSaleIdempotency.findOneAndUpdate(
        {
          _id: existing._id,
          status: 'in_progress',
          lockedAt: { $lte: staleCutoff },
        },
        { $set: { lockedAt: now, expiresAt, claimToken } },
        { returnDocument: 'after' }
      ).lean();
      if (!reclaimed) {
        const refreshed = await LocalSaleIdempotency.findById(existing._id).lean();
        if (refreshed?.status === 'completed' && refreshed.requestHash === requestHash) {
          return await sendIdempotentReplay(res, refreshed, req.admin._id);
        }
        return res
          .status(409)
          .set('Retry-After', '2')
          .json({ message: 'This local sale submission is currently being processed. Please wait a moment.' });
      }
      claim = reclaimed;
    } else {
      try {
        claimToken = generateClaimToken();
        const createdClaim = await LocalSaleIdempotency.create({
          admin: req.admin._id,
          key: idempotencyKey,
          requestHash,
          status: 'in_progress',
          claimToken,
          lockedAt: now,
          expiresAt,
        });
        claim = createdClaim.toObject();
      } catch (err) {
        if (err?.code !== 11000) throw err;
        existing = await LocalSaleIdempotency.findOne({
          admin: req.admin._id,
          key: idempotencyKey,
        }).lean();
        if (existing?.status === 'completed') {
          if (existing.requestHash !== requestHash) {
            throw conflict('This Idempotency-Key was already used for a different local sale payload.');
          }
          return await sendIdempotentReplay(res, existing, req.admin._id);
        }
        return res
          .status(409)
          .set('Retry-After', '2')
          .json({ message: 'This local sale submission is currently being processed. Please wait a moment.' });
      }
    }
  }

  const session = await mongoose.startSession();
  let sale;
  try {
    await session.withTransaction(async () => {
      const validated = [];
      const pendingMovements = [];
      const saleId = new mongoose.Types.ObjectId();
      for (const item of items) {
        const product = await Product.findById(item.product).session(session);
        const selection = resolveSelection(product, item.selectedVariation, item.quantity);
        const unitPrice = money(Number(item.unitPrice), 'unit price');
        if (unitPrice <= 0) {
          throw badRequest('Unit price must be greater than 0.');
        }
        const totalPrice = money(unitPrice * item.quantity, 'line total');
        validated.push({
          product: product._id,
          productName: product.name,
          ...buildVariationSnapshotFields(selection, product),
          quantity: item.quantity,
          unitPrice,
          totalPrice,
          selectedVariation: selection.selectedVariation,
        });
        const quantityBefore = stockOf(product, selection.variation);
        if (selection.variation) {
          selection.variation.stock -= item.quantity;
          product.stock = computeActiveVariationStock(product.variations);
        } else {
          product.stock -= item.quantity;
        }
        product.stockRevision = (product.stockRevision || 0) + 1;
        await product.save({ session });
        pendingMovements.push({ product, variation: selection.variation, quantityBefore, quantity: item.quantity, itemIndex: pendingMovements.length });
      }

      const subtotal = money(
        validated.reduce((sum, item) => sum + item.totalPrice, 0),
        'subtotal'
      );
      if (discount > subtotal + tax) {
        throw badRequest('Discount cannot exceed subtotal plus tax.');
      }
      const totalAmount = money(subtotal + tax - discount, 'total amount');
      let resolvedCollectedAmount = totalAmount;
      if (paymentStatus === 'paid') {
        if (parsedCollectedAmount !== null && Math.abs(parsedCollectedAmount - totalAmount) > 0.009) {
          throw badRequest(`Paid local sales must have collectedAmount equal to total (LKR ${totalAmount}).`);
        }
        resolvedCollectedAmount = totalAmount;
      } else if (paymentStatus === 'unpaid') {
        if (parsedCollectedAmount !== null && parsedCollectedAmount > 0.009) {
          throw badRequest('Unpaid local sales cannot record collectedAmount greater than 0.');
        }
        resolvedCollectedAmount = 0;
      } else if (paymentStatus === 'partial') {
        if (parsedCollectedAmount === null || parsedCollectedAmount <= 0 || parsedCollectedAmount >= totalAmount - 0.009) {
          throw badRequest(`Partial local sales require collectedAmount strictly between 0 and LKR ${totalAmount}.`);
        }
        resolvedCollectedAmount = parsedCollectedAmount;
      }
      const outstandingAmount = money(Math.max(0, totalAmount - resolvedCollectedAmount), 'outstanding amount');

      [sale] = await LocalSale.create(
        [
          {
            _id: saleId,
            customerName,
            customerPhone,
            customerEmail,
            customerAddress,
            notes,
            items: validated,
            subtotal,
            tax,
            discount,
            totalAmount,
            paymentStatus,
            collectedAmount: resolvedCollectedAmount,
            outstandingAmount,
            status: 'completed',
            refundRequired: false,
            refundStatus: 'none',
            restockResolved: false,
            restockDisposition: 'none',
            paymentMethod,
            createdBy: req.admin._id,
            shareToken: randomBytes(32).toString('hex'),
          },
        ],
        { session }
      );
      sale.qrCodeUrl = await QRCode.toDataURL(invoiceUrl(sale));
      await sale.save({ session });
      for (const m of pendingMovements) {
        await recordInventoryMovement({
          product: m.product,
          variation: m.variation,
          previousQuantity: m.quantityBefore,
          resultingQuantity: m.quantityBefore - m.quantity,
          movementType: 'local_sale',
          reason: 'Local sale / POS',
          reference: { type: 'LocalSale', id: sale._id, number: sale.invoiceNumber || '', itemIndex: m.itemIndex },
          actor: adminActor(req.admin?._id),
          idempotencyKey: movementKey('local_sale', 'LocalSale', sale._id, m.product, m.variation, m.itemIndex),
        }, session);
      }

      if (claim) {
        const completion = await LocalSaleIdempotency.updateOne(
          { _id: claim._id, status: 'in_progress', claimToken },
          {
            $set: {
              status: 'completed',
              localSaleId: sale._id,
              invoiceNumber: sale.invoiceNumber,
              completedAt: new Date(),
            },
            $unset: { claimToken: '' },
          },
          { session }
        );
        if (completion.modifiedCount !== 1) {
          throw conflict('This local sale submission was superseded by a newer attempt.', {
            idempotencyFenced: true,
          });
        }
      }
    });
  } catch (txError) {
    if (claim) {
      let persisted = null;
      let lookupFailed = false;
      try {
        persisted = await LocalSaleIdempotency.findById(claim._id).lean();
      } catch {
        lookupFailed = true;
      }
      if (txError?.idempotencyFenced) {
        return res
          .status(409)
          .set('Retry-After', '2')
          .json({ message: 'This local sale submission was superseded by a newer attempt.' });
      }
      if (persisted?.status === 'completed' && persisted.requestHash === requestHash) {
        return await sendIdempotentReplay(res, persisted, req.admin._id);
      }
      if (
        !lookupFailed &&
        !isUncertainCommitError(txError) &&
        persisted?.status === 'in_progress' &&
        persisted?.claimToken === claimToken
      ) {
        await LocalSaleIdempotency.deleteOne({
          _id: claim._id,
          status: 'in_progress',
          claimToken,
        }).catch(() => {});
      }
    }
    throw txError;
  } finally {
    await session.endSession();
  }

  try {
    invalidateMetaCatalogFeedCache();
  } catch {
    /* Cache invalidation must not fail POS sale creation. */
  }
  res.status(201).json(sale);
});

// @desc    Recover or inspect a local sale idempotency attempt after uncertain response
// @route   GET /api/local-sales/idempotency/:key
// @access  Private/Admin
export const getLocalSaleIdempotencyStatus = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const indexReady = await ensureLocalSaleIdempotencyIndex();
  if (!indexReady) {
    throw serviceUnavailable('Local sale idempotency protection is not ready. Please try again shortly.');
  }
  const key = parseIdempotencyKey({ headers: { 'idempotency-key': req.params.key } });
  if (!key) throw badRequest('Invalid Idempotency-Key.');

  const record = await LocalSaleIdempotency.findOne({ admin: req.admin._id, key }).lean();
  if (!record) return res.status(404).json({ status: 'not_found' });
  if (record.status === 'in_progress') return res.status(202).json({ status: 'in_progress' });

  const sale = await loadSaleForReplay(record.localSaleId, req.admin._id);
  if (!sale) return res.status(404).json({ status: 'not_found' });
  return res.status(200).json({ status: 'completed', sale });
});

export const getLocalSales = asyncHandler(async (req, res) => {
  res.json(
    await LocalSale.find()
      .select('+shareToken')
      .populate('items.product', 'name images productCode status isActive')
      .populate('createdBy', 'email username')
      .sort({ createdAt: -1 })
      .lean()
  );
});

export const getLocalSaleById = asyncHandler(async (req, res) => {
  const token = req.query.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    return res.status(404).json({ message: 'Invoice not found.' });
  }
  const sale = await LocalSale.findOne({ _id: req.params.id, shareToken: token }).lean();
  if (!sale) return res.status(404).json({ message: 'Invoice not found.' });

  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  // A share link grants access only to non-sensitive invoice & void/refund status details.
  const isVoided = sale.status === 'voided';
  res.json({
    _id: sale._id,
    invoiceNumber: sale.invoiceNumber,
    saleDate: sale.saleDate,
    customerName: sale.customerName,
    items: (sale.items || []).map(({ product, productName, productCode, variationSku, quantity, unitPrice, totalPrice, selectedVariation }) => ({
      product,
      productName,
      productCode,
      variationSku,
      quantity,
      unitPrice,
      totalPrice,
      selectedVariation,
    })),
    subtotal: sale.subtotal,
    tax: sale.tax,
    discount: sale.discount,
    totalAmount: sale.totalAmount,
    paymentMethod: sale.paymentMethod,
    paymentStatus: sale.paymentStatus || 'paid',
    collectedAmount:
      sale.collectedAmount !== undefined && sale.collectedAmount !== null
        ? sale.collectedAmount
        : sale.totalAmount,
    outstandingAmount: sale.outstandingAmount || 0,
    status: isVoided ? 'voided' : 'completed',
    isVoided,
    ...(isVoided ? { voidedAt: sale.voidedAt || null } : {}),
    refundStatus: sale.refundStatus || 'none',
    ...(sale.refundStatus === 'issued'
      ? { refundedAmount: sale.refundedAmount || 0, refundedAt: sale.refundedAt || null }
      : {}),
  });
});

export const rotateInvoiceLink = asyncHandler(async (req, res) => {
  const sale = await LocalSale.findById(req.params.id).select('+shareToken');
  if (!sale) return res.status(404).json({ message: 'Invoice not found.' });
  sale.shareToken = randomBytes(32).toString('hex');
  sale.qrCodeUrl = await QRCode.toDataURL(invoiceUrl(sale));
  await sale.save();
  res.json(sale);
});

// @desc    Void a completed Local Sale without automatically restoring inventory or issuing refund
// @route   POST /api/local-sales/:id/void
// @access  Private/Admin
export const voidLocalSale = asyncHandler(async (req, res) => {
  const reason = text(req.body?.reason, 'void reason', 500);
  const sale = await LocalSale.findById(req.params.id).select('+shareToken').lean();
  if (!sale) throw notFound('Local sale not found.');
  if (sale.status === 'voided') {
    throw conflict('This local sale has already been voided.');
  }

  const collected =
    sale.collectedAmount !== undefined && sale.collectedAmount !== null
      ? Number(sale.collectedAmount) || 0
      : Number(sale.totalAmount) || 0;
  const refundRequired =
    req.body?.refundRequired !== undefined ? Boolean(req.body.refundRequired) : collected > 0;
  if (refundRequired && collected <= 0) {
    throw badRequest('Refund obligation requires collected funds greater than zero.');
  }

  const now = new Date();
  const updated = await LocalSale.findOneAndUpdate(
    { _id: sale._id, status: { $ne: 'voided' } },
    {
      $set: {
        status: 'voided',
        collectedAmount: collected,
        outstandingAmount: 0,
        voidedAt: now,
        voidedBy: req.admin._id,
        voidReason: reason,
        refundRequired,
        refundRequiredAt: refundRequired ? now : null,
        refundStatus: refundRequired ? 'required' : 'none',
        stockRestored: false,
        restockResolved: false,
        restockDisposition: 'pending_inspection',
      },
    },
    { returnDocument: 'after' }
  )
    .select('+shareToken')
    .lean();

  if (!updated) {
    throw conflict('Local sale was voided concurrently. Please refresh and try again.');
  }
  res.status(200).json(updated);
});

// @desc    Record physical inspection disposition & optionally restock voided local sale items
// @route   PATCH /api/local-sales/:id/restock
// @access  Private/Admin
export const resolveLocalSaleRestock = asyncHandler(async (req, res) => {
  const notes = optionalText(req.body?.notes, 'restock notes', 500) || '';

  const session = await mongoose.startSession();
  let updated = null;
  let stockChanged = false;
  try {
    try {
      await session.withTransaction(async () => {
        const current = await LocalSale.findById(req.params.id).session(session);
        if (!current) throw notFound('Local sale not found.');
        if (current.status !== 'voided') {
          throw badRequest('Only voided local sales can record a physical restock disposition.');
        }
        if (current.restockResolved || current.stockRestored) {
          throw conflict('Inventory disposition has already been resolved for this voided sale.');
        }

        const planByIndex = buildValidatedRestockPlan(current, req.body);
        const { summary, restockDisposition } = summarizeRestockPlan(planByIndex);

        const locked = await LocalSale.findOneAndUpdate(
          {
            _id: current._id,
            status: 'voided',
            restockResolved: { $ne: true },
            stockRestored: { $ne: true },
          },
          { $set: { restockResolved: true } },
          { session, returnDocument: 'before' }
        );
        if (!locked) {
          throw conflict('Inventory disposition was already resolved concurrently.');
        }

        const now = new Date();
        const updatedItems = (locked.items || []).map((rawItem, idx) => {
          const itemObj = typeof rawItem.toObject === 'function' ? rawItem.toObject() : { ...rawItem };
          const plan = planByIndex.get(idx);
          return {
            ...itemObj,
            restockInspection: {
              sellableQty: plan.sellableQty,
              damagedQty: plan.damagedQty,
              lostQty: plan.lostQty,
              unreturnedQty: plan.unreturnedQty,
              restockedQty: plan.sellableQty,
              manualReconciliationRequired: false,
              notes: plan.notes,
              inspectedAt: now,
            },
          };
        });

        for (let idx = 0; idx < (locked.items || []).length; idx += 1) {
          const plan = planByIndex.get(idx);
          if (plan && plan.sellableQty > 0) {
            await restoreLocalSaleItemUnits(locked.items[idx], plan.sellableQty, session, { sale: locked, itemIndex: idx, adminId: req.admin?._id });
            stockChanged = true;
          }
        }

        updated = await LocalSale.findByIdAndUpdate(
          locked._id,
          {
            $set: {
              items: updatedItems,
              stockRestored: summary.restockedQty > 0,
              restockResolved: true,
              restockDisposition,
              restockSummary: summary,
              restockedAt: now,
              restockedBy: req.admin._id,
              restockNotes: notes,
              manualReconciliationRequired: false,
              manualReconciliationReason: '',
            },
          },
          { session, returnDocument: 'after' }
        ).select('+shareToken');
      });
    } catch (txError) {
      if (txError?.manualReconciliation) {
        await LocalSale.updateOne(
          { _id: req.params.id, status: 'voided' },
          {
            $set: {
              manualReconciliationRequired: true,
              manualReconciliationReason: txError.message,
              restockDisposition: 'manual_reconciliation',
              restockResolved: false,
              stockRestored: false,
            },
          }
        ).catch(() => {});
      }
      throw txError;
    }
  } finally {
    await session.endSession();
  }

  if (stockChanged) {
    try {
      invalidateMetaCatalogFeedCache();
    } catch {
      /* Cache invalidation must not fail restock response. */
    }
  }
  res.status(200).json(updated);
});

// @desc    Record a verified refund for a voided Local Sale separately from voiding/restocking
// @route   PATCH /api/local-sales/:id/refund
// @access  Private/Admin
export const recordLocalSaleRefund = asyncHandler(async (req, res) => {
  const refundReference = text(req.body?.refundReference, 'refund reference', 120);
  const refundNotes = optionalText(req.body?.refundNotes, 'refund notes', 500) || '';

  const current = await LocalSale.findById(req.params.id).lean();
  if (!current) throw notFound('Local sale not found.');
  if (current.status !== 'voided') {
    throw badRequest('Refunds can only be recorded for voided local sales.');
  }
  if (!current.refundRequired) {
    throw badRequest('Only voided sales flagged as refundRequired can record a refund.');
  }
  if (current.refundStatus === 'issued') {
    throw conflict('A refund has already been recorded for this voided local sale.');
  }

  const maxRefundable =
    Math.round(
      ((current.collectedAmount !== undefined && current.collectedAmount !== null
        ? Number(current.collectedAmount)
        : Number(current.totalAmount)) || 0) * 100
    ) / 100;
  if (maxRefundable <= 0) {
    throw badRequest('No collected amount is available to refund.');
  }
  if (req.body?.refundedAmount !== undefined && req.body?.refundedAmount !== null && req.body?.refundedAmount !== '') {
    const requested = Number(req.body.refundedAmount);
    if (!Number.isFinite(requested) || requested <= 0) {
      throw badRequest(`Refund amount must equal LKR ${maxRefundable}.`);
    }
    const rounded = Math.round(requested * 100) / 100;
    if (rounded > maxRefundable + 0.009) {
      throw badRequest(`Refund amount cannot exceed collected total of LKR ${maxRefundable}.`);
    }
    if (Math.abs(rounded - maxRefundable) > 0.009) {
      throw badRequest(`Partial refunds are not supported; refund amount must equal collected total of LKR ${maxRefundable}.`);
    }
  }

  const updated = await LocalSale.findOneAndUpdate(
    {
      _id: current._id,
      status: 'voided',
      refundRequired: true,
      refundStatus: { $ne: 'issued' },
    },
    {
      $set: {
        refundStatus: 'issued',
        refundedAmount: maxRefundable,
        refundedAt: new Date(),
        refundedBy: req.admin._id,
        refundReference,
        refundNotes,
      },
    },
    { returnDocument: 'after' }
  )
    .select('+shareToken')
    .lean();

  if (!updated) {
    throw conflict('Refund was already recorded concurrently.');
  }
  res.status(200).json(updated);
});

export const deleteLocalSale = asyncHandler(async (req, res) => {
  if (String(process.env.ALLOW_LOCAL_SALE_HARD_DELETE || '').toLowerCase() !== 'true') {
    const err = new Error('Destructive local sale deletion is disabled to preserve invoices and financial records. Use Void Sale instead.');
    err.statusCode = 403;
    throw err;
  }
  const deleted = await LocalSale.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: 'Sale not found.' });
  res.json({ message: 'Local sale deleted successfully' });
});
