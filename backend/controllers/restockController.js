import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import RestockRequest from '../models/RestockRequest.js';
import Session from '../models/Session.js';
import { tokenHash } from '../services/sessions.js';
import {
  formatVariationLabel,
  isProductOrVariationAvailable,
  isRestockEmailEnabled,
  triggerRestockNotificationsForProduct,
} from '../services/restockNotifications.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function resolveOptionalUserId(req) {
  try {
    const token = req.cookies?.evolexx_user;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    const session = await Session.findOne({
      tokenHash: tokenHash(token),
      kind: 'user',
      expiresAt: { $gt: new Date() },
    })
      .select('actor')
      .lean();
    return session?.actor || null;
  } catch {
    return null;
  }
}

function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const createRestockRequest = async (req, res) => {
  try {
    const { productId, variationId = null, email } = req.body || {};
    if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: 'Valid productId is required.' });
    }

    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_RE.test(normalizedEmail)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }

    const product = await Product.findById(productId).lean();
    if (!product) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    if (product.isActive === false || product.isArchived === true) {
      return res.status(400).json({
        message: 'This product is not currently available for restock notifications.',
      });
    }

    const variations = Array.isArray(product.variations) ? product.variations : [];
    const activeVariations = variations.filter((v) => v && v.isActive !== false);
    let targetVariation = null;

    if (variationId !== null && variationId !== undefined && variationId !== '') {
      if (!mongoose.Types.ObjectId.isValid(variationId)) {
        return res.status(400).json({ message: 'Invalid variationId.' });
      }
      targetVariation = variations.find((v) => v && String(v._id) === String(variationId));
      if (!targetVariation || targetVariation.isActive === false) {
        return res.status(400).json({
          message: 'Selected variation is not available for restock notifications.',
        });
      }
    } else if (product.hasVariations && activeVariations.length > 0) {
      return res.status(400).json({
        message: 'Please select a variation before requesting a restock notification.',
      });
    }

    if (isProductOrVariationAvailable(product, targetVariation?._id || null)) {
      return res.status(400).json({
        message: 'This item is already in stock.',
      });
    }

    const variationKey = targetVariation?._id ? String(targetVariation._id) : 'base';
    const existing = await RestockRequest.findOne({
      product: product._id,
      variationKey,
      email: normalizedEmail,
      status: { $in: ['pending', 'sending'] },
    }).lean();

    if (existing) {
      return res.status(200).json({
        message: 'You will be notified by email when this item is back in stock.',
        status: 'pending',
      });
    }

    const userId = await resolveOptionalUserId(req);
    const rawCancelToken = crypto.randomBytes(32).toString('hex');
    const cancelTokenHash = crypto.createHash('sha256').update(rawCancelToken).digest('hex');

    await RestockRequest.create({
      product: product._id,
      productName: product.name || 'Product',
      productCode: product.productCode || '',
      productSlug: product.slug || '',
      variationId: targetVariation?._id || null,
      variationKey,
      variationSku: targetVariation?.sku || '',
      variationLabel: formatVariationLabel(targetVariation),
      email: normalizedEmail,
      user: userId,
      status: 'pending',
      consentNote: 'back_in_stock_only',
      cancelTokenHash,
    });

    return res.status(200).json({
      message: 'You will be notified by email when this item is back in stock.',
      status: 'pending',
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(200).json({
        message: 'You will be notified by email when this item is back in stock.',
        status: 'pending',
      });
    }
    return res.status(500).json({ message: 'Failed to submit restock request.' });
  }
};

export const cancelCustomerRestockRequest = async (req, res) => {
  try {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const { productId, variationId = null } = req.body || {};

    if (rawToken) {
      if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
        return res.status(400).json({ message: 'Valid cancellation token is required.' });
      }
      const cancelTokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      const updated = await RestockRequest.findOneAndUpdate(
        { cancelTokenHash, status: { $in: ['pending', 'failed'] } },
        {
          $set: {
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledBy: 'customer',
            nextRetryAt: null,
            processingLockToken: null,
            processingStartedAt: null,
          },
        },
        { new: true }
      )
        .select('status cancelledAt')
        .lean();

      if (!updated) {
        return res.status(404).json({
          message: 'Restock notification request not found or already processed.',
        });
      }

      return res.status(200).json({
        message: 'Your restock notification request has been cancelled.',
        status: updated.status,
      });
    }

    const userId = await resolveOptionalUserId(req);
    if (!userId) {
      return res.status(401).json({
        message: 'Authentication or a valid cancellation token is required.',
      });
    }

    if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: 'Valid productId is required.' });
    }

    const variationKey =
      variationId && mongoose.Types.ObjectId.isValid(variationId)
        ? String(variationId)
        : 'base';

    const updated = await RestockRequest.findOneAndUpdate(
      {
        product: productId,
        variationKey,
        user: userId,
        status: { $in: ['pending', 'failed'] },
      },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: 'customer',
          nextRetryAt: null,
          processingLockToken: null,
          processingStartedAt: null,
        },
      },
      { new: true }
    )
      .select('status cancelledAt')
      .lean();

    if (!updated) {
      return res.status(404).json({
        message: 'Restock notification request not found or already processed.',
      });
    }

    return res.status(200).json({
      message: 'Your restock notification request has been cancelled.',
      status: updated.status,
    });
  } catch {
    return res.status(500).json({ message: 'Failed to cancel restock request.' });
  }
};

export const listAdminRestockRequests = async (req, res) => {
  try {
    const status = String(req.query.status || 'all').trim();
    const search = String(req.query.search || '').trim();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));

    const filter = {};
    if (status && status !== 'all') {
      filter.status = status;
    }
    if (search) {
      const re = new RegExp(escapeRegex(search), 'i');
      filter.$or = [
        { productName: re },
        { productCode: re },
        { variationSku: re },
        { email: re },
      ];
    }

    const [items, total, statusBuckets, activeGroupCounts] = await Promise.all([
      RestockRequest.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      RestockRequest.countDocuments(filter),
      RestockRequest.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      RestockRequest.aggregate([
        { $match: { status: { $in: ['pending', 'sending', 'failed'] } } },
        {
          $group: {
            _id: { product: '$product', variationKey: '$variationKey' },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const countsMap = { pending: 0, sending: 0, notified: 0, failed: 0, cancelled: 0 };
    for (const row of statusBuckets) {
      if (row?._id && Object.prototype.hasOwnProperty.call(countsMap, row._id)) {
        countsMap[row._id] = row.count;
      }
    }
    const totalAll = Object.values(countsMap).reduce((s, n) => s + n, 0);

    const requestCountMap = new Map();
    for (const g of activeGroupCounts) {
      if (g?._id?.product) {
        requestCountMap.set(
          `${String(g._id.product)}:${g._id.variationKey || 'base'}`,
          g.count
        );
      }
    }

    const enriched = items.map((item) => ({
      ...item,
      requestCount:
        requestCountMap.get(`${String(item.product)}:${item.variationKey || 'base'}`) || 1,
    }));

    return res.status(200).json({
      items: enriched,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      counts: { ...countsMap, total: totalAll },
      emailNotificationsEnabled: isRestockEmailEnabled(),
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to load restock requests.' });
  }
};

export const getAdminRestockSummary = async (req, res) => {
  try {
    const [pendingCount, failedCount, notifiedCount] = await Promise.all([
      RestockRequest.countDocuments({ status: 'pending' }),
      RestockRequest.countDocuments({ status: 'failed' }),
      RestockRequest.countDocuments({ status: 'notified' }),
    ]);

    return res.status(200).json({
      pendingCount,
      failedCount,
      notifiedCount,
      emailNotificationsEnabled: isRestockEmailEnabled(),
    });
  } catch {
    return res.status(500).json({ message: 'Failed to load restock summary.' });
  }
};

export const cancelAdminRestockRequest = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid restock request id.' });
    }

    const updated = await RestockRequest.findOneAndUpdate(
      { _id: id, status: { $in: ['pending', 'failed'] } },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: 'admin',
          nextRetryAt: null,
          processingLockToken: null,
          processingStartedAt: null,
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      const existing = await RestockRequest.findById(id).lean();
      if (!existing) {
        return res.status(404).json({ message: 'Restock request not found.' });
      }
      return res.status(400).json({
        message: `Cannot cancel a request with status '${existing.status}'.`,
      });
    }

    return res.status(200).json({
      message: 'Restock notification request cancelled.',
      request: updated,
    });
  } catch {
    return res.status(500).json({ message: 'Failed to cancel restock request.' });
  }
};

export const retryAdminRestockRequest = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid restock request id.' });
    }

    const updated = await RestockRequest.findOneAndUpdate(
      { _id: id, status: 'failed' },
      {
        $set: {
          status: 'pending',
          nextRetryAt: null,
          lastError: '',
          attempts: 0,
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      const existing = await RestockRequest.findById(id).lean();
      if (!existing) {
        return res.status(404).json({ message: 'Restock request not found.' });
      }
      return res.status(400).json({
        message: `Only failed requests can be retried (current status: '${existing.status}').`,
      });
    }

    const dispatch = await triggerRestockNotificationsForProduct(updated.product);
    const refreshed = await RestockRequest.findById(id).lean();

    return res.status(200).json({
      message: dispatch.skipped
        ? 'Request queued as pending (restock email sending is currently disabled).'
        : 'Restock notification retry processed.',
      request: refreshed || updated,
      dispatch,
    });
  } catch {
    return res.status(500).json({ message: 'Failed to retry restock request.' });
  }
};
