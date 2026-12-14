import { itemFromProduct, safeSearch } from './core.mjs';

export const MARKETING_CONSENT_KEY = 'evolexx.marketing-consent.v1';
export const META_PURCHASE_KEY = 'evolexx.meta-orders.v1';

const HOSTS = new Set(['evolexx.lk', 'www.evolexx.lk']);
const PUBLIC_PATHS = new Set([
  '/',
  '/homepage',
  '/contact',
  '/privacy-policy',
  '/terms',
  '/refund-policy',
  '/cart',
  '/checkout',
  '/register',
]);
const UTM_SOURCES = new Set(['google', 'instagram', 'facebook', 'tiktok', 'whatsapp', 'newsletter']);
const UTM_MEDIUMS = new Set(['organic', 'social', 'paid_social', 'cpc', 'email', 'referral', 'messaging']);
const ALLOWED_QUERY_KEYS = new Set(['fbclid', 'utm_source', 'utm_medium']);

const round = value => Math.round(value * 100) / 100;
const orderId = value => (typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) ? value : undefined);
const safe = fn => (...args) => { try { return fn(...args); } catch { return false; } };

const MAX_META_GET_URL = 1900;
const META_GET_BASE_OVERHEAD = 750;
const MAX_PENDING_EVENTS = 50;

export const estimateMetaGetLength = (win, payload = {}) => {
  let len = META_GET_BASE_OVERHEAD
    + encodeURIComponent(String(win?.location?.href || '')).length
    + encodeURIComponent(String(win?.document?.referrer || '')).length;
  for (const [key, val] of Object.entries(payload || {})) {
    if (val === undefined) continue;
    const raw = typeof val === 'string' ? val : JSON.stringify(val);
    len += encodeURIComponent(`cd[${key}]`).length + encodeURIComponent(raw).length + 2;
  }
  return len;
};

// Keep oversized multi-item events on Meta's CSP-allowed GET image transport without dropping order totals or falsifying subsets.
export const fitMetaPayload = (win, payload = {}) => {
  if (!payload || typeof payload !== 'object' || estimateMetaGetLength(win, payload) < MAX_META_GET_URL) {
    return payload;
  }
  if ('contents' in payload) {
    const withoutContents = { ...payload };
    delete withoutContents.contents;
    if (estimateMetaGetLength(win, withoutContents) < MAX_META_GET_URL) {
      return withoutContents;
    }
  }
  const summaryOnly = { ...payload };
  delete summaryOnly.contents;
  delete summaryOnly.content_ids;
  delete summaryOnly.content_type;
  return summaryOnly;
};

export const safeMetaPath = (path = '/') => {
  if (typeof path !== 'string' || /^\/admin(?:\/|$)/i.test(path)) return false;
  return PUBLIC_PATHS.has(path)
    || /^\/(?:product|category)\/[a-z0-9-]+\/?$/i.test(path)
    || /^\/products\/[a-f\d]{24}\/?$/i.test(path);
};

export const safeMetaQuery = (search = '') => {
  if (!search || search === '?') return true;
  if (typeof search !== 'string') return false;
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    for (const [key, value] of params.entries()) {
      if (!ALLOWED_QUERY_KEYS.has(key)) return false;
      if (key === 'fbclid' && !/^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9_-]{16,256}$/.test(value)) return false;
      if (key === 'utm_source' && !UTM_SOURCES.has(value)) return false;
      if (key === 'utm_medium' && !UTM_MEDIUMS.has(value)) return false;
    }
    return true;
  } catch {
    return false;
  }
};

export const safeMetaContext = (win) => {
  if (!win?.location) return false;
  if (!safeMetaPath(win.location.pathname) || !safeMetaQuery(win.location.search || '') || win.location.hash) {
    return false;
  }
  if (win.document?.referrer) {
    try {
      const origin = win.location.origin || `${win.location.protocol}//${win.location.hostname}`;
      const source = new URL(win.document.referrer);
      if (source.origin === origin) {
        if (!safeMetaPath(source.pathname) || !safeMetaQuery(source.search || '') || source.hash) return false;
      }
    } catch {
      return false;
    }
  }
  return true;
};

const toMetaContents = (items = []) => {
  const cleaned = Array.isArray(items)
    ? items.slice(0, 50).map(item => itemFromProduct({
        _id: item?.item_id,
        name: item?.item_name,
        brand: item?.item_brand,
        category: item?.item_category,
        price: item?.price,
      }, item?.quantity)).filter(Boolean)
    : [];
  if (!cleaned.length) return null;
  return {
    cleaned,
    content_ids: cleaned.map(i => i.item_id),
    contents: cleaned.map(i => ({ id: i.item_id, quantity: i.quantity, item_price: i.price })),
    num_items: cleaned.reduce((sum, i) => sum + i.quantity, 0),
    value: round(cleaned.reduce((sum, i) => sum + i.price * i.quantity, 0)),
    currency: 'LKR',
  };
};

export function createMetaPixel({ win, pixelId = '', production = false, deployment = '', enabled = false, consentMode = 'opt-in' }) {
  const mode = consentMode === 'opt-out' ? 'opt-out' : 'opt-in';
  let scriptStarted = false;
  let scriptLoading = false;
  let loaded = false;
  let initialized = false;
  let revoked = false;
  let failed = false;
  let consentGranted = false;
  let loadSeq = 0;
  let currentPath;
  let lastPage;
  let pending = [];
  const seen = new Set();

  const active = () => !!enabled && /^\d{10,20}$/.test(String(pixelId));
  const supported = () => !!win
    && production
    && deployment === 'production'
    && active()
    && win.location.protocol === 'https:'
    && HOSTS.has(win.location.hostname);

  const readPreferenceRecord = () => {
    try {
      const value = JSON.parse(win.localStorage.getItem(MARKETING_CONSENT_KEY));
      if (value?.version === 1
        && Date.now() - value.time < 180 * 86400000
        && value.time <= Date.now()
        && ['granted', 'denied'].includes(value.value)) {
        return { value: value.value, time: value.time };
      }
    } catch { /* Missing or blocked storage means unset preference. */ }
    return null;
  };

  const preference = () => readPreferenceRecord()?.value || null;

  const checkoutPreference = () => {
    const record = readPreferenceRecord();
    return {
      version: 1,
      mode,
      status: record?.value || 'unset',
      updatedAt: record?.time ?? null,
    };
  };

  const consented = () => (mode === 'opt-out' ? preference() !== 'denied' : preference() === 'granted');

  const allowed = () => !revoked
    && !failed
    && supported()
    && consented()
    && !win.navigator?.webdriver
    && safeMetaContext(win);

  const syncPath = () => {
    if (currentPath !== win.location.pathname) {
      currentPath = win.location.pathname;
      seen.clear();
      pending = pending.filter(entry => entry.path === currentPath);
    }
  };

  const isPurchaseRecorded = (id) => {
    try {
      const previous = JSON.parse(win.localStorage.getItem(META_PURCHASE_KEY) || '[]');
      return !Array.isArray(previous) || previous.includes(id);
    } catch {
      return false;
    }
  };

  const recordPurchase = (id) => {
    const previous = JSON.parse(win.localStorage.getItem(META_PURCHASE_KEY) || '[]');
    if (!Array.isArray(previous) || previous.includes(id)) return false;
    win.localStorage.setItem(META_PURCHASE_KEY, JSON.stringify([...previous.slice(-199), id]));
    return true;
  };

  const ensureInitialized = () => {
    if (!loaded || typeof win.fbq?.callMethod !== 'function' || !allowed()) return false;
    if (!initialized) {
      win.fbq('set', 'autoConfig', false, String(pixelId));
      win.fbq('init', String(pixelId));
      initialized = true;
      consentGranted = true;
    } else if (!consentGranted) {
      win.fbq('consent', 'grant');
      consentGranted = true;
    }
    return true;
  };

  const dispatchNow = (entry) => {
    if (!loaded || !allowed() || entry.path !== win.location.pathname) return false;
    if (!ensureInitialized()) return false;
    if (entry.purchaseOrderId && !recordPurchase(entry.purchaseOrderId)) return false;
    const fitted = fitMetaPayload(win, entry.payload);
    if (entry.options) win.fbq('track', entry.eventName, fitted, entry.options);
    else win.fbq('track', entry.eventName, fitted);
    return true;
  };

  const flushPending = () => {
    const queued = pending;
    pending = [];
    for (const entry of queued) {
      if (!allowed()) {
        guardInactive(false);
        break;
      }
      if (entry.path !== win.location.pathname) continue;
      dispatchNow(entry);
    }
  };

  const ensureScript = () => {
    if (!allowed()) return false;
    if (loaded || scriptLoading) return true;
    if (win.fbq
      || win.document.getElementById('evolexx-meta-pixel')
      || win.document.querySelector('script[src*="connect.facebook.net"]')) {
      return false;
    }

    const fbq = function () {
      if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
      else fbq.queue.push(arguments);
    };
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    // Prevent Meta's SPA history listener from firing unfiltered PageViews on private routes,
    // while allowing our pathname-deduplicated manual PageView calls across SPA route transitions.
    fbq.disablePushState = true;
    fbq.allowDuplicatePageViews = true;
    win.fbq = fbq;
    if (!win._fbq) win._fbq = fbq;

    const seq = ++loadSeq;
    const script = win.document.createElement('script');
    script.id = 'evolexx-meta-pixel';
    script.async = true;
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    script.onload = () => {
      if (seq !== loadSeq) return;
      scriptLoading = false;
      if (typeof win.fbq?.callMethod !== 'function') {
        failed = true;
        pending = [];
        return;
      }
      loaded = true;
      if (!allowed()) {
        pending = [];
        guardInactive(false);
        return;
      }
      flushPending();
    };
    script.onerror = () => {
      if (seq !== loadSeq) return;
      scriptLoading = false;
      failed = true;
      consentGranted = false;
      pending = [];
    };

    scriptStarted = true;
    scriptLoading = true;
    win.document.head.appendChild(script);
    return true;
  };

  const enforceContext = () => {
    if (!safeMetaContext(win)) {
      pending = [];
      seen.clear();
      lastPage = undefined;
      if (Array.isArray(win.fbq?.queue)) win.fbq.queue.length = 0;
      if (loaded && initialized && consentGranted && typeof win.fbq?.callMethod === 'function') {
        consentGranted = false;
        try { win.fbq('consent', 'revoke'); } catch { /* Ignore cleanup failure. */ }
      }
    }
  };

  function guardInactive(reloadOnExpiry = false) {
    if (scriptStarted && !consented()) {
      stop(reloadOnExpiry);
      return;
    }
    enforceContext();
  }

  const track = (eventName, payload = {}, options, purchaseOrderId) => {
    if (!allowed()) { guardInactive(false); return false; }
    syncPath();
    if (!ensureScript()) return false;
    const entry = { path: win.location.pathname, eventName, payload, options, purchaseOrderId };
    if (loaded) return dispatchNow(entry);
    if (purchaseOrderId && (isPurchaseRecorded(purchaseOrderId) || pending.some(item => item.purchaseOrderId === purchaseOrderId))) {
      return false;
    }
    if (pending.length >= MAX_PENDING_EVENTS) pending.shift();
    pending.push(entry);
    return true;
  };

  const page = () => {
    if (!allowed()) {
      guardInactive(true);
      return false;
    }
    syncPath();
    if (lastPage === currentPath) return false;
    if (!track('PageView', {})) return false;
    lastPage = currentPath;
    return true;
  };

  const event = (name, params = {}, once = false) => {
    if (!allowed()) {
      guardInactive(false);
      return false;
    }
    syncPath();
    let metaName;
    let payload;

    if (name === 'view_item') {
      const mapped = toMetaContents(params.items);
      if (!mapped) return false;
      const first = mapped.cleaned[0];
      metaName = 'ViewContent';
      payload = {
        content_ids: mapped.content_ids,
        content_type: 'product',
        ...(first.item_name ? { content_name: first.item_name } : {}),
        ...(first.item_category ? { content_category: first.item_category } : {}),
        value: mapped.value,
        currency: 'LKR',
      };
    } else if (name === 'view_search_results') {
      metaName = 'Search';
      const term = safeSearch(params.search_term);
      payload = term ? { search_string: term } : {};
    } else if (name === 'add_to_cart') {
      const mapped = toMetaContents(params.items);
      if (!mapped) return false;
      metaName = 'AddToCart';
      payload = {
        content_ids: mapped.content_ids,
        contents: mapped.contents,
        content_type: 'product',
        value: mapped.value,
        currency: 'LKR',
      };
    } else if (name === 'begin_checkout') {
      const mapped = toMetaContents(params.items);
      if (!mapped) return false;
      metaName = 'InitiateCheckout';
      payload = {
        content_ids: mapped.content_ids,
        contents: mapped.contents,
        content_type: 'product',
        num_items: mapped.num_items,
        value: mapped.value,
        currency: 'LKR',
      };
    } else if (name === 'add_payment_info') {
      const mapped = toMetaContents(params.items);
      if (!mapped) return false;
      metaName = 'AddPaymentInfo';
      payload = {
        content_ids: mapped.content_ids,
        contents: mapped.contents,
        content_type: 'product',
        value: mapped.value,
        currency: 'LKR',
      };
    } else if (name === 'sign_up') {
      if (!['email', 'google'].includes(params.method)) return false;
      metaName = 'CompleteRegistration';
      payload = { status: true };
    } else if (name === 'whatsapp_click' || name === 'contact_click') {
      if (name === 'contact_click' && !['phone', 'email', 'contact_page'].includes(params.method)) return false;
      metaName = 'Contact';
      payload = {};
    } else {
      return false;
    }

    const key = JSON.stringify([metaName, payload]);
    if (once && seen.has(key)) return false;
    if (!track(metaName, payload)) return false;
    if (once) {
      if (seen.size >= 200) seen.delete(seen.values().next().value);
      seen.add(key);
    }
    return true;
  };

  const purchase = (order, status) => {
    const id = orderId(order?._id);
    if (!allowed()) { guardInactive(false); return false; }
    if (status !== 201 || !id || !['cod', 'bank_transfer'].includes(order?.paymentMethod)) return false;
    if (typeof order.totalPrice !== 'number' || !Number.isFinite(order.totalPrice) || order.totalPrice < 0 || order.totalPrice > 1e9) return false;

    const items = (order.orderItems || []).map(item => itemFromProduct(item.product, item.quantity, item.price)).filter(Boolean);
    if (!items.length || items.length !== order.orderItems.length) return false;
    if (isPurchaseRecorded(id)) return false;

    return track(
      'Purchase',
      {
        content_ids: items.map(i => i.item_id),
        contents: items.map(i => ({ id: i.item_id, quantity: i.quantity, item_price: i.price })),
        content_type: 'product',
        num_items: items.reduce((sum, i) => sum + i.quantity, 0),
        value: round(order.totalPrice),
        currency: 'LKR',
      },
      { eventID: `purchase_${id}` },
      id,
    );
  };

  function stop(reload = true) {
    if (!win) return;
    loadSeq += 1;
    revoked = true;
    scriptLoading = false;
    consentGranted = false;
    pending = [];
    lastPage = undefined;
    const el = win.document.getElementById('evolexx-meta-pixel');
    if (el) {
      el.onload = null;
      el.onerror = null;
      el.remove();
    }
    if (Array.isArray(win.fbq?.queue)) win.fbq.queue.length = 0;
    if (loaded && initialized && typeof win.fbq?.callMethod === 'function') {
      try { win.fbq('consent', 'revoke'); } catch { /* Ignore cleanup failure. */ }
    }
    for (const cookie of win.document.cookie.split(';')) {
      const name = cookie.split('=')[0].trim();
      if (name !== '_fbp' && name !== '_fbc') continue;
      for (const domain of ['', `;domain=${win.location.hostname}`, ';domain=.evolexx.lk']) {
        win.document.cookie = `${name}=;Max-Age=0;path=/${domain};SameSite=Lax;Secure`;
      }
    }
    if (scriptStarted && reload) win.location.reload();
  }

  const consent = (value, options = {}) => {
    if (!['granted', 'denied'].includes(value)) return false;
    const { reload = true } = options;
    let saved = false;
    try {
      win.localStorage.setItem(MARKETING_CONSENT_KEY, JSON.stringify({ version: 1, value, time: Date.now() }));
      saved = true;
    } catch { /* Withdrawal still stops Meta on this page if storage fails. */ }
    if (value === 'denied') stop(saved && reload);
    else if (saved) {
      const wasStopped = revoked || failed;
      revoked = false;
      if (scriptStarted && wasStopped) {
        if (reload) win.location.reload();
      } else {
        page();
      }
    }
    return saved;
  };

  return Object.fromEntries(
    Object.entries({
      enabled: active,
      supported,
      consentMode: () => mode,
      preference,
      checkoutPreference,
      consented,
      consent,
      page,
      event,
      purchase,
      stop,
      ready: () => loaded,
    }).map(([key, fn]) => [key, safe(fn)]),
  );
}
