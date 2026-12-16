import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import MetaCapiEvent from '../models/MetaCapiEvent.js';
import Order from '../models/Order.js';
import ToBeShipped from '../models/ToBeShipped.js';
import User from '../models/userModel.js';

const APPROVED_HOSTS = new Set(['evolexx.lk', 'www.evolexx.lk']);
const CONSENT_TTL_MS = 180 * 86400000;
const DEFAULT_API_VERSION = 'v26.0';
export const SUPPORTED_API_VERSIONS = Object.freeze(['v24.0', 'v25.0', 'v26.0', 'v27.0']);
const SUPPORTED_API_VERSION_SET = new Set(SUPPORTED_API_VERSIONS);
const DEFAULT_RETRY_DELAYS_MS = [1000, 3000];
const DEFAULT_SITE_ORIGIN = 'https://www.evolexx.lk';

const roundMoney = value => Math.round(value * 100) / 100;
const isObjectId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

const boundedInt = (raw, fallback, min, max) => {
  const num = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(num) && num >= min && num <= max ? num : fallback;
};

const normalizeSiteOrigin = (rawOrigin) => {
  try {
    const parsed = new URL(rawOrigin || DEFAULT_SITE_ORIGIN);
    if (parsed.protocol === 'https:' && APPROVED_HOSTS.has(parsed.hostname)) {
      return `https://${parsed.hostname}`;
    }
  } catch { /* Fall back to canonical storefront origin. */ }
  return DEFAULT_SITE_ORIGIN;
};

/**
 * Parse and validate Meta Conversions API environment configuration.
 * Access tokens remain strictly in-memory and are never emitted in logs.
 */
export function getCapiConfig(env = process.env) {
  const enabled = env.META_CAPI_ENABLED === 'true';
  const pixelId = typeof env.META_PIXEL_ID === 'string' && /^\d{10,20}$/.test(env.META_PIXEL_ID.trim())
    ? env.META_PIXEL_ID.trim()
    : '';
  const accessToken = typeof env.META_CAPI_ACCESS_TOKEN === 'string' && env.META_CAPI_ACCESS_TOKEN.trim().length >= 20
    ? env.META_CAPI_ACCESS_TOKEN.trim()
    : '';
  const rawVersion = (env.META_CAPI_API_VERSION || DEFAULT_API_VERSION).trim();
  const apiVersion = SUPPORTED_API_VERSION_SET.has(rawVersion) ? rawVersion : '';
  const rawTestCode = typeof env.META_CAPI_TEST_EVENT_CODE === 'string' ? env.META_CAPI_TEST_EVENT_CODE.trim() : '';
  const testEventCode = /^[A-Za-z0-9_-]{4,64}$/.test(rawTestCode) ? rawTestCode : '';
  const testAllowedUserIds = new Set(
    String(env.META_CAPI_TEST_ALLOWED_USER_IDS || '')
      .split(',')
      .map(v => v.trim())
      .filter(isObjectId),
  );
  const testAllowedEmails = new Set(
    String(env.META_CAPI_TEST_ALLOWED_EMAILS || '')
      .split(',')
      .map(normalizeEmail)
      .filter(Boolean),
  );

  return {
    enabled,
    pixelId,
    accessToken,
    apiVersion,
    allowOptOutDefault: env.META_CAPI_ALLOW_OPT_OUT_DEFAULT === 'true',
    testEventCode,
    testAllowedUserIds,
    testAllowedEmails,
    siteOrigin: normalizeSiteOrigin(env.SITE_URL),
    timeoutMs: boundedInt(env.META_CAPI_TIMEOUT_MS, 5000, 1000, 15000),
    maxAttempts: boundedInt(env.META_CAPI_MAX_ATTEMPTS, 3, 1, 3),
    valid: Boolean(pixelId && accessToken && apiVersion),
  };
}

export const sha256Hex = (value) => {
  if (typeof value !== 'string' || !value) return undefined;
  return createHash('sha256').update(value, 'utf8').digest('hex');
};

export const normalizeEmail = (value) => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return undefined;
  return trimmed;
};

export const normalizePhone = (value) => {
  if (typeof value !== 'string') return undefined;
  let digits = value.replace(/\D+/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  // Convert Sri Lanka local 10-digit numbers (0XXXXXXXXX) into E.164 digits without '+'.
  if (/^0[1-9]\d{8}$/.test(digits)) digits = `94${digits.slice(1)}`;
  if (!/^\d{7,15}$/.test(digits)) return undefined;
  return digits;
};

export const sanitizeFbp = (value) => (
  typeof value === 'string' && /^fb\.\d+\.\d{10,16}\.\d{5,20}$/.test(value.trim()) ? value.trim() : undefined
);

export const sanitizeFbc = (value) => (
  typeof value === 'string' && /^fb\.\d+\.\d{10,16}\.[A-Za-z0-9_-]{8,256}$/.test(value.trim()) ? value.trim() : undefined
);

export const sanitizeClientIp = (ip) => (
  typeof ip === 'string' && isIP(ip.trim()) !== 0 ? ip.trim() : undefined
);

export const sanitizeUserAgent = (ua) => {
  if (typeof ua !== 'string') return undefined;
  const cleaned = ua.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 512);
  return cleaned || undefined;
};

/**
 * Enforce an explicit account allowlist whenever META_CAPI_TEST_EVENT_CODE is configured
 * so real customer orders are never transmitted into Meta Test Events.
 */
export function isAllowedTestOrder(order, config) {
  if (!config?.testEventCode) return true;
  const hasAllowlist = (config.testAllowedUserIds?.size || 0) > 0 || (config.testAllowedEmails?.size || 0) > 0;
  if (!hasAllowlist) return false;
  const rawUserId = order?.user?._id ? String(order.user._id) : order?.user ? String(order.user) : '';
  if (isObjectId(rawUserId) && config.testAllowedUserIds?.has(rawUserId)) return true;
  const normalizedEmail = normalizeEmail(order?.shippingAddress?.email);
  if (normalizedEmail && config.testAllowedEmails?.has(normalizedEmail)) return true;
  return false;
}

/**
 * Validate visitor marketing preference against the backend's configured policy
 * and any server-persisted account withdrawal. Missing or malformed preferences fail closed.
 */
export function validateMarketingPreference(pref, { now = Date.now(), allowOptOutDefault = false, serverConsent = null } = {}) {
  if (serverConsent?.status === 'denied') {
    const deniedAt = serverConsent.updatedAt ? new Date(serverConsent.updatedAt).getTime() : NaN;
    if (!pref || pref.status !== 'granted' || !Number.isFinite(deniedAt) || typeof pref.updatedAt !== 'number' || deniedAt >= pref.updatedAt) {
      return { allowed: false, reason: 'marketing_withdrawn_on_account' };
    }
  }
  if (!pref || typeof pref !== 'object' || Array.isArray(pref)) {
    return { allowed: false, reason: 'missing_preference' };
  }
  if (pref.status === 'denied') {
    return { allowed: false, reason: 'marketing_declined' };
  }
  if (pref.version !== 1) {
    return { allowed: false, reason: 'unsupported_preference_version' };
  }
  if (!['opt-in', 'opt-out'].includes(pref.mode)) {
    return { allowed: false, reason: 'invalid_preference_mode' };
  }
  if (!['granted', 'denied', 'unset'].includes(pref.status)) {
    return { allowed: false, reason: 'invalid_preference_status' };
  }
  if (pref.status === 'granted') {
    const updatedAt = pref.updatedAt;
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt > now + 60_000 || now - updatedAt >= CONSENT_TTL_MS) {
      return { allowed: false, reason: 'invalid_or_expired_timestamp' };
    }
    return { allowed: true, basis: 'explicit_opt_in' };
  }
  // Enforce backend policy independently of client mode: opt-out default stays disabled unless explicitly approved.
  if (allowOptOutDefault !== true) {
    return {
      allowed: false,
      reason: pref.mode === 'opt-out' ? 'opt_out_default_not_enabled' : 'no_explicit_consent',
    };
  }
  if (pref.mode === 'opt-in') {
    return { allowed: false, reason: 'no_explicit_consent' };
  }
  return { allowed: true, basis: 'opt_out_default' };
}

/**
 * Build a minimized, deduplication-matched Meta CAPI Purchase event from verified server order data.
 */
export function buildPurchaseEvent({ order, requestContext = {}, siteOrigin = DEFAULT_SITE_ORIGIN, now = Date.now() }) {
  const orderId = order?._id ? String(order._id) : '';
  if (!isObjectId(orderId)) return null;
  if (!['cod', 'bank_transfer'].includes(order?.paymentMethod)) return null;
  if (['declined', 'denied'].includes(order?.status)) return null;
  if (typeof order?.totalPrice !== 'number' || !Number.isFinite(order.totalPrice) || order.totalPrice < 0 || order.totalPrice > 1e9) {
    return null;
  }
  if (!Array.isArray(order?.orderItems) || order.orderItems.length === 0 || order.orderItems.length > 50) {
    return null;
  }

  const contents = [];
  const contentIds = [];
  let numItems = 0;

  for (const item of order.orderItems) {
    const productId = item?.product?._id ? String(item.product._id) : item?.product ? String(item.product) : '';
    const quantity = item?.quantity;
    const price = item?.price;
    if (!isObjectId(productId)
      || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000
      || typeof price !== 'number' || !Number.isFinite(price) || price < 0 || price > 1e9) {
      return null;
    }
    const roundedPrice = roundMoney(price);
    contentIds.push(productId);
    contents.push({ id: productId, quantity, item_price: roundedPrice });
    numItems += quantity;
  }

  const createdMs = order?.createdAt ? new Date(order.createdAt).getTime() : now;
  const eventTime = Number.isFinite(createdMs) && createdMs > 0
    ? Math.floor(createdMs / 1000)
    : Math.floor(now / 1000);

  const normalizedEmail = normalizeEmail(order?.shippingAddress?.email);
  const rawUserId = order?.user?._id ? String(order.user._id) : order?.user ? String(order.user) : '';

  const userData = {};
  if (normalizedEmail) userData.em = [sha256Hex(normalizedEmail)];
  if (isObjectId(rawUserId)) userData.external_id = [sha256Hex(rawUserId)];

  const fbp = sanitizeFbp(requestContext.fbp);
  const fbc = sanitizeFbc(requestContext.fbc);
  const clientIp = sanitizeClientIp(requestContext.clientIp);
  const userAgent = sanitizeUserAgent(requestContext.userAgent);
  if (fbp) userData.fbp = fbp;
  if (fbc) userData.fbc = fbc;
  if (clientIp) userData.client_ip_address = clientIp;
  if (userAgent) userData.client_user_agent = userAgent;

  return {
    event_name: 'Purchase',
    event_time: eventTime,
    event_id: `purchase_${orderId}`,
    action_source: 'website',
    event_source_url: `${normalizeSiteOrigin(siteOrigin)}/checkout`,
    user_data: userData,
    custom_data: {
      currency: 'LKR',
      value: roundMoney(order.totalPrice),
      content_ids: contentIds,
      contents,
      content_type: 'product',
      num_items: numItems,
      order_stage: 'placed',
      payment_method: order.paymentMethod,
      payment_status: ['pending', 'completed', 'failed'].includes(order?.paymentStatus) ? order.paymentStatus : 'pending',
    },
  };
}

const hasUniqueEventIdIndex = indexes => Array.isArray(indexes)
  && indexes.some(idx => idx?.unique === true && idx?.key?.eventId === 1 && Object.keys(idx.key).length === 1);

const defaultStore = {
  async ensureUniqueIndex() {
    if (typeof MetaCapiEvent.collection?.indexes !== 'function') return false;
    let indexes = await MetaCapiEvent.collection.indexes();
    if (hasUniqueEventIdIndex(indexes)) return true;
    if (typeof MetaCapiEvent.syncIndexes === 'function') {
      await MetaCapiEvent.syncIndexes();
      indexes = await MetaCapiEvent.collection.indexes();
      if (hasUniqueEventIdIndex(indexes)) return true;
    }
    return false;
  },
  async claim({ eventId, orderId }) {
    try {
      await MetaCapiEvent.create({ eventId, orderId, eventName: 'Purchase', status: 'pending', attempts: 0 });
      return { claimed: true, duplicate: false };
    } catch (error) {
      if (error?.code === 11000) return { claimed: false, duplicate: true };
      throw error;
    }
  },
  async markAttempt({ eventId, attempts }) {
    await MetaCapiEvent.updateOne({ eventId }, { $set: { attempts, lastAttemptAt: new Date() } });
  },
  async markSent({ eventId, attempts }) {
    await MetaCapiEvent.updateOne(
      { eventId },
      { $set: { status: 'sent', attempts, sentAt: new Date() }, $unset: { lastErrorCode: '' } },
    );
  },
  async markFailed({ eventId, attempts, errorCode }) {
    await MetaCapiEvent.updateOne(
      { eventId },
      { $set: { status: 'failed', attempts, lastErrorCode: errorCode } },
    );
  },
};

export const defaultIsOrderEligible = async (orderId) => {
  if (!isObjectId(orderId)) return false;
  const [orderDoc, shipmentDoc] = await Promise.all([
    Order.exists({ _id: orderId, status: { $nin: ['declined', 'denied'] } }),
    ToBeShipped.exists({ orderId, status: { $nin: ['cancelled', 'failed_delivery'] } }),
  ]);
  return Boolean(orderDoc || shipmentDoc);
};

const defaultGetUserMarketingConsent = async (userId) => {
  if (!isObjectId(userId)) return null;
  const query = User.findById(userId);
  if (!query) return null;
  const doc = typeof query.select === 'function'
    ? await query.select('marketingConsent').lean()
    : await query;
  return doc?.marketingConsent || null;
};

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const classifyHttpError = (status) => ({
  retryable: status === 429 || status >= 500,
  errorCode: `http_${Number.isInteger(status) ? status : 'unknown'}`,
});

const classifyException = (err) => {
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return { retryable: true, errorCode: 'timeout' };
  }
  return { retryable: true, errorCode: 'network_error' };
};

export function createMetaCapiService({
  env = process.env,
  fetchImpl,
  store = defaultStore,
  sleep = defaultSleep,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  logger = console,
  isOrderEligible = defaultIsOrderEligible,
  getUserMarketingConsent = defaultGetUserMarketingConsent,
  now = () => Date.now(),
} = {}) {
  const httpFetch = fetchImpl || ((...args) => globalThis.fetch(...args));
  let uniqueIndexVerified = false;
  const safeLog = (level, details) => {
    try {
      logger?.[level]?.(JSON.stringify({ service: 'meta_capi', ...details }));
    } catch { /* Logging must never interrupt delivery. */ }
  };

  const extractRequestContext = (req) => ({
    clientIp: req?.verifiedClientIp,
    userAgent: req?.headers?.['user-agent'],
    fbp: req?.cookies?._fbp,
    fbc: req?.cookies?._fbc,
  });

  const sendPurchase = async ({ order, req, marketingPreference } = {}) => {
    const requestContext = extractRequestContext(req);
    const rawPreference = marketingPreference !== undefined ? marketingPreference : req?.body?.marketingPreference;
    const orderId = order?._id ? String(order._id) : undefined;
    const eventId = isObjectId(orderId) ? `purchase_${orderId}` : undefined;

    try {
      const config = getCapiConfig(env);
      if (!config.enabled) {
        return { sent: false, status: 'disabled', eventId };
      }
      if (!config.valid || typeof httpFetch !== 'function') {
        safeLog('warn', { event: 'Purchase', status: 'misconfigured', eventId });
        return { sent: false, status: 'misconfigured', eventId };
      }
      if (!isAllowedTestOrder(order, config)) {
        safeLog('info', { event: 'Purchase', status: 'skipped', eventId, reason: 'test_mode_non_test_user', testMode: true });
        return { sent: false, status: 'skipped', eventId, reason: 'test_mode_non_test_user' };
      }

      const rawUserId = order?.user?._id ? String(order.user._id) : order?.user ? String(order.user) : '';
      const serverConsent = await getUserMarketingConsent(rawUserId);
      const prefCheck = validateMarketingPreference(rawPreference, {
        now: now(),
        allowOptOutDefault: config.allowOptOutDefault,
        serverConsent,
      });
      if (!prefCheck.allowed) {
        safeLog('info', { event: 'Purchase', status: 'skipped', eventId, reason: prefCheck.reason });
        return { sent: false, status: 'skipped', eventId, reason: prefCheck.reason };
      }

      const event = buildPurchaseEvent({
        order,
        requestContext,
        siteOrigin: config.siteOrigin,
        now: now(),
      });
      if (!event) {
        safeLog('warn', { event: 'Purchase', status: 'invalid_order', eventId });
        return { sent: false, status: 'invalid_order', eventId };
      }

      if (!uniqueIndexVerified && typeof store.ensureUniqueIndex === 'function') {
        const indexReady = await store.ensureUniqueIndex();
        if (!indexReady) {
          safeLog('warn', { event: 'Purchase', status: 'misconfigured', reason: 'dedup_index_missing', eventId: event.event_id });
          return { sent: false, status: 'misconfigured', reason: 'dedup_index_missing', eventId: event.event_id };
        }
        uniqueIndexVerified = true;
      }

      const claim = await store.claim({ eventId: event.event_id, orderId });
      if (!claim?.claimed) {
        safeLog('info', { event: 'Purchase', status: 'duplicate', eventId: event.event_id });
        return { sent: false, status: 'duplicate', eventId: event.event_id };
      }

      const endpoint = `https://graph.facebook.com/${config.apiVersion}/${config.pixelId}/events`;
      let lastErrorCode = 'unknown_error';

      for (let attempt = 1; attempt <= config.maxAttempts; attempt += 1) {
        if (attempt > 1) {
          const delay = retryDelaysMs[Math.min(attempt - 2, retryDelaysMs.length - 1)] ?? 1000;
          if (delay > 0) await sleep(delay);

          const freshConfig = getCapiConfig(env);
          const freshServerConsent = await getUserMarketingConsent(rawUserId);
          const freshPref = validateMarketingPreference(rawPreference, {
            now: now(),
            allowOptOutDefault: freshConfig.allowOptOutDefault,
            serverConsent: freshServerConsent,
          });
          const stillEligible = await isOrderEligible(orderId);
          if (!freshConfig.enabled || !freshPref.allowed || !stillEligible || !isAllowedTestOrder(order, freshConfig)) {
            const cancelCode = freshPref.reason === 'marketing_withdrawn_on_account' ? 'marketing_withdrawn' : 'cancelled_before_retry';
            await store.markFailed({ eventId: event.event_id, attempts: attempt - 1, errorCode: cancelCode });
            safeLog('info', { event: 'Purchase', status: 'cancelled', eventId: event.event_id, errorCode: cancelCode, attempts: attempt - 1 });
            return { sent: false, status: 'cancelled', eventId: event.event_id, errorCode: cancelCode, attempts: attempt - 1 };
          }
        }

        await store.markAttempt({ eventId: event.event_id, attempts: attempt });

        try {
          const body = {
            data: [event],
            access_token: config.accessToken,
            ...(config.testEventCode ? { test_event_code: config.testEventCode } : {}),
          };
          const response = await httpFetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(config.timeoutMs) : undefined,
          });

          if (response?.ok) {
            const payload = typeof response.json === 'function' ? await response.json().catch(() => null) : null;
            const eventsReceived = Number(payload?.events_received);
            if (Number.isInteger(eventsReceived) && eventsReceived >= 1) {
              await store.markSent({ eventId: event.event_id, attempts: attempt });
              safeLog('info', {
                event: 'Purchase',
                status: 'sent',
                eventId: event.event_id,
                attempts: attempt,
                eventsReceived,
                ...(config.testEventCode ? { testMode: true } : {}),
              });
              return { sent: true, status: 'sent', eventId: event.event_id, attempts: attempt, eventsReceived };
            }
            lastErrorCode = 'unexpected_meta_response';
            await store.markFailed({ eventId: event.event_id, attempts: attempt, errorCode: lastErrorCode });
            safeLog('warn', { event: 'Purchase', status: 'failed', eventId: event.event_id, errorCode: lastErrorCode, attempts: attempt });
            return { sent: false, status: 'failed', eventId: event.event_id, errorCode: lastErrorCode, attempts: attempt };
          }

          const { retryable, errorCode } = classifyHttpError(response?.status);
          lastErrorCode = errorCode;
          if (!retryable || attempt === config.maxAttempts) {
            await store.markFailed({ eventId: event.event_id, attempts: attempt, errorCode: lastErrorCode });
            safeLog('warn', { event: 'Purchase', status: 'failed', eventId: event.event_id, errorCode: lastErrorCode, attempts: attempt });
            return { sent: false, status: 'failed', eventId: event.event_id, errorCode: lastErrorCode, attempts: attempt };
          }
        } catch (err) {
          const { errorCode } = classifyException(err);
          lastErrorCode = errorCode;
          if (attempt === config.maxAttempts) {
            await store.markFailed({ eventId: event.event_id, attempts: attempt, errorCode: lastErrorCode });
            safeLog('warn', { event: 'Purchase', status: 'failed', eventId: event.event_id, errorCode: lastErrorCode, attempts: attempt });
            return { sent: false, status: 'failed', eventId: event.event_id, errorCode: lastErrorCode, attempts: attempt };
          }
        }
      }

      return { sent: false, status: 'failed', eventId: event.event_id, errorCode: lastErrorCode, attempts: config.maxAttempts };
    } catch (err) {
      const errorCode = err?.name || 'internal_error';
      safeLog('warn', { event: 'Purchase', status: 'failed', eventId, errorCode });
      return { sent: false, status: 'failed', eventId, errorCode };
    }
  };

  return { sendPurchase };
}

const defaultService = createMetaCapiService();
export const sendOrderPurchaseCapi = (...args) => defaultService.sendPurchase(...args);
