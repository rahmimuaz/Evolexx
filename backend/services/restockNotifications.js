import crypto from 'node:crypto';
import Product from '../models/Product.js';
import RestockRequest from '../models/RestockRequest.js';
import { sendEmail } from '../utils/sendEmail.js';

const STOREFRONT_BASE_URL = (
  process.env.STOREFRONT_PUBLIC_URL || 'https://www.evolexx.lk'
).replace(/\/+$/, '');

const STALE_LOCK_MS = 10 * 60 * 1000;
const RETRY_BASE_MS = 5 * 60 * 1000;

export function isRestockEmailEnabled() {
  return process.env.RESTOCK_NOTIFICATIONS_ENABLED === 'true';
}

export function isProductOrVariationAvailable(product, variationId = null) {
  if (!product || product.isActive === false || product.isArchived === true) {
    return false;
  }
  const variations = Array.isArray(product.variations) ? product.variations : [];
  if (variationId) {
    const target = variations.find(
      (v) => v && String(v._id) === String(variationId)
    );
    if (!target || target.isActive === false) return false;
    return Number(target.stock || 0) > 0;
  }
  if (product.hasVariations && variations.length > 0) {
    return variations.some(
      (v) => v && v.isActive !== false && Number(v.stock || 0) > 0
    );
  }
  return Number(product.stock || 0) > 0;
}

export function formatVariationLabel(variation) {
  if (!variation || !variation.attributes) return '';
  const attrs =
    variation.attributes instanceof Map
      ? Object.fromEntries(variation.attributes.entries())
      : variation.attributes;
  return Object.entries(attrs)
    .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== '')
    .map(([k, val]) => `${k}: ${val}`)
    .join(', ');
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildRestockEmailHtml({ product, request }) {
  const productUrl = `${STOREFRONT_BASE_URL}/product/${encodeURIComponent(
    product.slug || String(product._id)
  )}`;
  const safeName = escapeHtml(product.name || request.productName || 'Product');
  const safeVar = request.variationLabel ? escapeHtml(request.variationLabel) : '';

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111827;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">Back in Stock at EVOLEXX</h2>
      <p style="margin: 0 0 12px; line-height: 1.5;">
        Good news! <strong>${safeName}</strong>${safeVar ? ` (${safeVar})` : ''} is now available.
      </p>
      <p style="margin: 20px 0;">
        <a href="${productUrl}" style="display: inline-block; background: #111827; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 6px; font-weight: 600;">
          View Product
        </a>
      </p>
      <p style="margin: 20px 0 0; font-size: 12px; color: #6b7280; line-height: 1.5;">
        You received this one-time transactional alert because you requested a restock notification for this item. Your email was not added to any marketing mailing list.
      </p>
    </div>
  `;
}

async function deliverClaimedRequest(claimed, product, sendEmailFn) {
  const lockToken = claimed.processingLockToken;
  try {
    const subject = `Back in stock: ${product.name}${claimed.variationLabel ? ` (${claimed.variationLabel})` : ''}`;
    const html = buildRestockEmailHtml({ product, request: claimed });
    await sendEmailFn(claimed.email, subject, html, { required: true });

    await RestockRequest.updateOne(
      { _id: claimed._id, processingLockToken: lockToken, status: 'sending' },
      {
        $set: {
          status: 'notified',
          notifiedAt: new Date(),
          lastError: '',
          nextRetryAt: null,
          processingLockToken: null,
          processingStartedAt: null,
        },
      }
    );
    return { ok: true };
  } catch (err) {
    const attempts = Number(claimed.attempts || 1);
    const maxAttempts = Number(claimed.maxAttempts || 3);
    const exhausted = attempts >= maxAttempts;
    const nextRetryAt = exhausted ? null : new Date(Date.now() + RETRY_BASE_MS * attempts);

    await RestockRequest.updateOne(
      { _id: claimed._id, processingLockToken: lockToken, status: 'sending' },
      {
        $set: {
          status: 'failed',
          lastError: String(err?.message || 'Email delivery failed').slice(0, 300),
          nextRetryAt,
          processingLockToken: null,
          processingStartedAt: null,
        },
      }
    );
    return { ok: false, error: err?.message || 'Email delivery failed' };
  }
}

export async function triggerRestockNotificationsForProduct(
  productId,
  { sendEmailFn = sendEmail, forceEnable = false } = {}
) {
  if (!productId) return { skipped: true, reason: 'missing_product', sent: 0, failed: 0 };
  if (!forceEnable && !isRestockEmailEnabled()) {
    return { skipped: true, reason: 'disabled', sent: 0, failed: 0 };
  }

  const product = await Product.findById(productId).lean();
  if (!product || product.isActive === false || product.isArchived === true) {
    return { skipped: true, reason: 'inactive_product', sent: 0, failed: 0 };
  }

  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);
  const candidates = await RestockRequest.find({
    product: product._id,
    $or: [
      { status: 'pending' },
      {
        status: 'failed',
        nextRetryAt: { $ne: null, $lte: now },
        $expr: { $lt: ['$attempts', '$maxAttempts'] },
      },
      {
        status: 'sending',
        processingStartedAt: { $lt: staleBefore },
        $expr: { $lt: ['$attempts', '$maxAttempts'] },
      },
    ],
  })
    .sort({ createdAt: 1 })
    .limit(100)
    .lean();

  let sent = 0;
  let failed = 0;

  for (const candidate of candidates) {
    if (!isProductOrVariationAvailable(product, candidate.variationId)) {
      continue;
    }

    const lockToken = crypto.randomUUID();
    const claimFilter =
      candidate.status === 'pending'
        ? { _id: candidate._id, status: 'pending' }
        : candidate.status === 'failed'
        ? { _id: candidate._id, status: 'failed', attempts: candidate.attempts }
        : {
            _id: candidate._id,
            status: 'sending',
            processingStartedAt: { $lt: staleBefore },
          };

    const claimed = await RestockRequest.findOneAndUpdate(
      claimFilter,
      {
        $set: {
          status: 'sending',
          processingLockToken: lockToken,
          processingStartedAt: new Date(),
        },
        $inc: { attempts: 1 },
      },
      { new: true }
    );

    if (!claimed) continue;

    const result = await deliverClaimedRequest(claimed, product, sendEmailFn);
    if (result.ok) sent += 1;
    else failed += 1;
  }

  return { skipped: false, sent, failed };
}

export async function processPendingRestockRetries({
  sendEmailFn = sendEmail,
  forceEnable = false,
} = {}) {
  if (!forceEnable && !isRestockEmailEnabled()) {
    return { skipped: true, reason: 'disabled', sent: 0, failed: 0 };
  }

  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);

  // Recover any stale 'sending' records that already exhausted maxAttempts.
  await RestockRequest.updateMany(
    {
      status: 'sending',
      processingStartedAt: { $lt: staleBefore },
      $expr: { $gte: ['$attempts', '$maxAttempts'] },
    },
    {
      $set: {
        status: 'failed',
        lastError: 'Interrupted while sending; max attempts reached.',
        nextRetryAt: null,
        processingLockToken: null,
        processingStartedAt: null,
      },
    }
  );

  const productIds = await RestockRequest.distinct('product', {
    $or: [
      { status: 'pending' },
      {
        status: 'failed',
        nextRetryAt: { $ne: null, $lte: now },
        $expr: { $lt: ['$attempts', '$maxAttempts'] },
      },
      {
        status: 'sending',
        processingStartedAt: { $lt: staleBefore },
        $expr: { $lt: ['$attempts', '$maxAttempts'] },
      },
    ],
  });

  let sent = 0;
  let failed = 0;
  for (const pid of productIds) {
    const res = await triggerRestockNotificationsForProduct(pid, {
      sendEmailFn,
      forceEnable,
    });
    sent += res.sent || 0;
    failed += res.failed || 0;
  }
  return { skipped: false, sent, failed };
}

export function scheduleRestockNotificationCheck(productId) {
  if (!productId || !isRestockEmailEnabled()) return;
  setImmediate(() => {
    triggerRestockNotificationsForProduct(productId).catch((err) => {
      console.error('Restock notification processing error:', err?.message || err);
    });
  });
}
