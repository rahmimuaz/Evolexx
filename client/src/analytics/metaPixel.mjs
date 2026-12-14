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

export function createMetaPixel({ win, pixelId = '', production = false, deployment = '', enabled = false }) {
  let started = false;
  let loaded = false;
  let revoked = false;
  let failed = false;
  let consentGranted = false;
  let currentPath;
  let lastPage;
  const seen = new Set();

  const active = () => !!enabled && /^\d{10,20}$/.test(String(pixelId));
  const supported = () => !!win
    && production
    && deployment === 'production'
    && active()
    && win.location.protocol === 'https:'
    && HOSTS.has(win.location.hostname);

  const preference = () => {
    try {
      const value = JSON.parse(win.localStorage.getItem(MARKETING_CONSENT_KEY));
      if (value?.version === 1
        && Date.now() - value.time < 180 * 86400000
        && value.time <= Date.now()
        && ['granted', 'denied'].includes(value.value)) {
        return value.value;
      }
    } catch { /* Missing or blocked storage means not opted in. */ }
    return null;
  };

  const allowed = () => !revoked
    && !failed
    && supported()
    && preference() === 'granted'
    && !win.navigator?.webdriver
    && safeMetaContext(win);

  const start = () => {
    if (!allowed()) return false;
    if (started) return true;
    if (win.fbq
      || win.document.getElementById('evolexx-meta-pixel')
      || win.document.querySelector('script[src*="connect.facebook.net"]')) {
      return false;
    }

    const fbq = function (...args) {
      if (fbq.callMethod) fbq.callMethod.apply(fbq, args);
      else fbq.queue.push(args);
    };
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    // Prevent Meta's SPA history listener from firing unfiltered PageViews on private routes.
    fbq.disablePushState = true;
    win.fbq = fbq;
    if (!win._fbq) win._fbq = fbq;

    // Revoke and disable automatic config/advanced matching before initializing the pixel.
    fbq('consent', 'revoke');
    fbq('set', 'autoConfig', false, String(pixelId));
    fbq('init', String(pixelId));
    fbq('consent', 'grant');
    consentGranted = true;

    const script = win.document.createElement('script');
    script.id = 'evolexx-meta-pixel';
    script.async = true;
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    script.onload = () => { loaded = true; };
    script.onerror = () => {
      failed = true;
      consentGranted = false;
      try { win.fbq?.('consent', 'revoke'); } catch { /* Ignore cleanup failure. */ }
    };
    started = true;
    win.document.head.appendChild(script);
    return true;
  };

  const syncPath = () => {
    if (currentPath !== win.location.pathname) {
      currentPath = win.location.pathname;
      seen.clear();
    }
  };

  const enforceContext = () => {
    if (started && !safeMetaContext(win)) {
      lastPage = undefined;
      if (consentGranted) {
        consentGranted = false;
        try { win.fbq?.('consent', 'revoke'); } catch { /* Ignore cleanup failure. */ }
      }
    }
  };

  const guardInactive = (reloadOnExpiry = false) => {
    if (started && preference() !== 'granted') {
      stop(reloadOnExpiry);
      return;
    }
    enforceContext();
  };

  const track = (eventName, payload = {}, options) => {
    if (!allowed()) { guardInactive(false); return false; }
    if (!start()) return false;
    syncPath();
    if (!consentGranted) {
      win.fbq('consent', 'grant');
      consentGranted = true;
    }
    if (options) win.fbq('track', eventName, payload, options);
    else win.fbq('track', eventName, payload);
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

    const previous = JSON.parse(win.localStorage.getItem(META_PURCHASE_KEY) || '[]');
    if (!Array.isArray(previous) || previous.includes(id) || !start()) return false;
    win.localStorage.setItem(META_PURCHASE_KEY, JSON.stringify([...previous.slice(-199), id]));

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
    );
  };

  const stop = (reload = true) => {
    if (!win) return;
    revoked = true;
    consentGranted = false;
    const el = win.document.getElementById('evolexx-meta-pixel');
    if (el) {
      el.onload = null;
      el.onerror = null;
      el.remove();
    }
    if (Array.isArray(win.fbq?.queue)) win.fbq.queue.length = 0;
    try { win.fbq?.('consent', 'revoke'); } catch { /* Ignore cleanup failure. */ }
    for (const cookie of win.document.cookie.split(';')) {
      const name = cookie.split('=')[0].trim();
      if (name !== '_fbp' && name !== '_fbc') continue;
      for (const domain of ['', `;domain=${win.location.hostname}`, ';domain=.evolexx.lk']) {
        win.document.cookie = `${name}=;Max-Age=0;path=/${domain};SameSite=Lax;Secure`;
      }
    }
    if (started && reload) win.location.reload();
  };

  const consent = (value) => {
    if (!['granted', 'denied'].includes(value)) return false;
    let saved = false;
    try {
      win.localStorage.setItem(MARKETING_CONSENT_KEY, JSON.stringify({ version: 1, value, time: Date.now() }));
      saved = true;
    } catch { /* Withdrawal still stops Meta on this page if storage fails. */ }
    if (value === 'denied') stop(saved);
    else if (saved) {
      revoked = false;
      if (started) win.location.reload();
      else page();
    }
    return saved;
  };

  return Object.fromEntries(
    Object.entries({
      enabled: active,
      supported,
      preference,
      consent,
      page,
      event,
      purchase,
      stop,
      ready: () => loaded,
    }).map(([key, fn]) => [key, safe(fn)]),
  );
}
