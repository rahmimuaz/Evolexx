// GA4 boundary: only explicit, allowlisted fields may leave this module.
export const CONSENT_KEY = 'evolexx.analytics-consent.v1';
const PURCHASE_KEY = 'evolexx.analytics-orders.v1';
const HOSTS = ['evolexx.lk', 'www.evolexx.lk'];
const DENIED = { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
const ecommerce = new Set(['view_item_list', 'select_item', 'view_item', 'add_to_cart', 'remove_from_cart', 'view_cart', 'begin_checkout', 'add_shipping_info', 'add_payment_info']);
const lists = new Set(['catalog', 'category', 'new_arrivals', 'related', 'search']);
const money = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e9;
const round = value => Math.round(value * 100) / 100;
const id = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value) ? value : undefined;
const label = value => typeof value === 'string' && value.length <= 100 && !/[@<>:/\\]|\d{7,}/.test(value) ? value : undefined;
const safe = fn => (...args) => { try { return fn(...args); } catch { return false; } };

export const itemFromProduct = safe((product, quantity = 1, price) => {
  if (!product || !id(product._id)) return null;
  const amount = price ?? product.discountPrice ?? product.price;
  if (!money(amount) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) return null;
  return Object.fromEntries(Object.entries({
    item_id: id(product._id), item_name: label(product.name),
    item_brand: label(product.details?.brand || product.brand),
    item_category: label(product.category), price: round(amount), quantity,
  }).filter(([, value]) => value !== undefined));
});
const cleanItems = items => Array.isArray(items) ? items.slice(0, 50).map(item => itemFromProduct({
  _id: item?.item_id, name: item?.item_name, brand: item?.item_brand, category: item?.item_category,
  price: item?.price,
}, item?.quantity)).filter(Boolean) : [];
const totals = items => ({ currency: 'LKR', value: round(items.reduce((sum, item) => sum + item.price * item.quantity, 0)), items });

// Never infer safety from a PII regex alone: raw input must match this small vocabulary.
export function safeSearch(value) {
  if (typeof value !== 'string' || value.length > 60) return undefined;
  const normalized = value.trim().toLowerCase().replace(/\s+/g, ' ');
  const words = new Set('apple iphone ipad macbook samsung galaxy google pixel xiaomi redmi oppo vivo nokia huawei honor sony jbl anker phone phones mobile laptop laptops tablet tablets charger chargers cable cables case cases cover covers headphones earbuds speaker speakers smartwatch smartwatches watch pro max plus mini ultra air se used preowned accessories power bank banks screen protector protectors'.split(' '));
  const tokens = normalized.split(' ');
  return tokens.length <= 8 && tokens.some(word => words.has(word)) && tokens.filter(word => /^\d+$/.test(word)).length <= 2 && tokens.every(word => words.has(word) || /^(?:[1-9]|[1-9]\d)$/.test(word)) ? normalized : undefined;
}
export function safePage(path = '/') {
  if (/^\/admin(?:\/|$)/i.test(path)) return null;
  if (/^\/(product|products)\/[^/]+\/?$/.test(path)) return '/product/item';
  if (/^\/category\/[^/]+\/?$/.test(path)) return '/category/list';
  if (/^\/order\/[^/]+\/?$/.test(path)) return '/order/confirmation';
  if (['/', '/homepage', '/cart', '/checkout', '/login', '/register', '/contact', '/privacy-policy', '/terms', '/refund-policy'].includes(path)) return path === '/homepage' ? '/' : path;
  return '/private'; // No IDs, tokens, slugs, query strings or fragments.
}

export function safeCampaign(href) {
  let params;
  try { params = new URL(href).searchParams; } catch { params = new URLSearchParams(); }
  const source = params.get('utm_source');
  const medium = params.get('utm_medium');
  // Explicit overrides also prevent GA from falling back to unsanitized UTM values.
  return {
    campaign_source: ['google', 'instagram', 'facebook', 'tiktok', 'whatsapp', 'newsletter'].includes(source) ? source : '(not set)',
    campaign_medium: ['organic', 'social', 'paid_social', 'cpc', 'email', 'referral', 'messaging'].includes(medium) ? medium : '(not set)',
    campaign_name: '(not set)', campaign_id: '(not set)', campaign_term: '(not set)', campaign_content: '(not set)',
  };
}

export function createAnalytics({ win, measurementId = '', production = false, deployment = '', enabled = false }) {
  let started = false, loaded = false, revoked = false, currentPath, lastPage;
  const seen = new Set();
  const active = () => !!enabled && /^G-[A-Z0-9]+$/.test(measurementId);
  const supported = () => !!win && production && deployment === 'production' && active() && win.location.protocol === 'https:' && HOSTS.includes(win.location.hostname);
  const preference = () => {
    try {
      const value = JSON.parse(win.localStorage.getItem(CONSENT_KEY));
      if (value?.version === 1 && Date.now() - value.time < 180 * 86400000 && value.time <= Date.now() && ['granted', 'denied'].includes(value.value)) return value.value;
    } catch { /* Missing/blocked storage means denied. */ }
    return null;
  };
  const allowed = () => !revoked && supported() && preference() === 'granted' && safePage(win.location.pathname) !== null && !win.navigator.webdriver;
  const pageFields = () => ({ page_location: `https://www.evolexx.lk${safePage(win.location.pathname) || '/private'}`, page_title: `EVOLEXX ${safePage(win.location.pathname) || '/private'}`, page_referrer: '' });
  const gtag = (...args) => win.gtag(...args);
  const start = () => {
    if (!allowed()) return false;
    if (started) return true;
    // Refuse to coexist with another tag installation (prevents duplicate collection).
    if (win.gtag || win.document.querySelector('script[src*="googletagmanager.com"]')) return false;
    win.dataLayer = win.dataLayer || [];
    win.gtag = function () { win.dataLayer.push(arguments); };
    win[`ga-disable-${measurementId}`] = false;
    gtag('consent', 'default', DENIED);
    gtag('set', 'ads_data_redaction', true);
    gtag('consent', 'update', { ...DENIED, analytics_storage: 'granted' });
    gtag('js', new Date());
    gtag('config', measurementId, {
      send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false,
      ...safeCampaign(win.location.href),
      cookie_flags: 'SameSite=Lax;Secure', cookie_expires: 15552000, cookie_update: false,
      ...pageFields(),
    });
    const script = win.document.createElement('script');
    script.id = 'evolexx-ga4'; script.async = true;
    script.referrerPolicy = 'origin';
    script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
    script.onload = () => { loaded = true; };
    script.onerror = () => { win[`ga-disable-${measurementId}`] = true; };
    started = true;
    win.document.head.appendChild(script);
    return true;
  };
  const syncPage = () => {
    if (currentPath !== win.location.pathname) {
      currentPath = win.location.pathname;
      seen.clear();
    }
    if (started) gtag('set', pageFields());
  };
  const send = (name, params) => {
    if (!allowed() || !start() || win[`ga-disable-${measurementId}`]) return false;
    syncPage();
    gtag('event', name, { ...params, ...pageFields(), send_to: measurementId });
    return true;
  };
  const page = () => {
    if (!allowed()) { if (started) stop(); return false; }
    syncPage();
    if (lastPage === currentPath) return false;
    if (!send('page_view', {})) return false;
    lastPage = currentPath;
    return true;
  };
  const event = (name, params = {}, once = false) => {
    if (!allowed()) return false;
    syncPage();
    let payload;
    if (ecommerce.has(name)) {
      const items = cleanItems(params.items);
      if (!items.length) return false;
      payload = totals(items);
      if (lists.has(params.item_list_id)) payload.item_list_id = params.item_list_id;
      if (name === 'add_payment_info' && ['cod', 'bank_transfer'].includes(params.payment_type)) payload.payment_type = params.payment_type;
      if (name === 'add_shipping_info') payload.shipping_tier = 'Standard delivery';
    } else if (name === 'login' || name === 'sign_up') {
      if (!['email', 'google'].includes(params.method)) return false;
      payload = { method: params.method };
    } else if (name === 'view_search_results') {
      payload = { result_count: Number.isInteger(params.result_count) ? Math.max(0, Math.min(10000, params.result_count)) : 0 };
      const term = safeSearch(params.search_term);
      if (term) payload.search_term = term;
      payload.search_term_redacted = !term;
    } else if (name === 'whatsapp_click') payload = {};
    else if (name === 'contact_click' && ['phone', 'email', 'contact_page'].includes(params.method)) payload = { method: params.method };
    else return false; // Unknown events and arbitrary parameters are never forwarded.
    const key = JSON.stringify([name, payload]);
    if (once && seen.has(key)) return false;
    if (!send(name, payload)) return false;
    if (once) { if (seen.size >= 200) seen.delete(seen.values().next().value); seen.add(key); }
    return true;
  };
  const purchase = (order, status) => {
    if (status !== 201 || !allowed() || !id(order?._id) || !['cod', 'bank_transfer'].includes(order.paymentMethod)) return false;
    const items = (order.orderItems || []).map(item => itemFromProduct(item.product, item.quantity, item.price)).filter(Boolean);
    if (!items.length || items.length !== order.orderItems.length || !money(order.totalPrice)) return false;
    const payload = totals(items);
    // GA4 value is net merchandise, not the payable total (which may include fees).
    // Current checkout has zero shipping/no separate tax. Only map explicit numeric
    // charges if a successful order response supplies them; never infer a fee or
    // discount from a difference in totals or from today's catalog prices.
    if (money(order.shippingPrice)) payload.shipping = round(order.shippingPrice);
    if (money(order.taxPrice)) payload.tax = round(order.taxPrice);
    // Atomic within one tab. Fail closed if persistent storage is unavailable.
    const previous = JSON.parse(win.localStorage.getItem(PURCHASE_KEY) || '[]');
    if (!Array.isArray(previous) || previous.includes(order._id) || !start()) return false;
    win.localStorage.setItem(PURCHASE_KEY, JSON.stringify([...previous.slice(-199), order._id]));
    return send('purchase', { ...payload, transaction_id: order._id, payment_type: order.paymentMethod, order_stage: 'placed' });
  };
  const stop = (reload = true) => {
    if (!win) return;
    revoked = true;
    win[`ga-disable-${measurementId}`] = true;
    // Do not send a denied-consent ping: basic mode stops the tag entirely.
    win.document.getElementById('evolexx-ga4')?.remove();
    for (const cookie of win.document.cookie.split(';')) {
      const name = cookie.split('=')[0].trim();
      if (!/^_ga(?:_|$)/.test(name)) continue;
      for (const domain of ['', `;domain=${win.location.hostname}`, ';domain=.evolexx.lk']) {
        win.document.cookie = `${name}=;Max-Age=0;path=/${domain};SameSite=Lax;Secure`;
      }
    }
    if (started) {
      win.dataLayer.length = 0;
      // Removing a script does not unload executed JS; reload to stop its timers/listeners.
      if (reload) win.location.reload();
    }
  };
  const consent = value => {
    if (!['granted', 'denied'].includes(value)) return false;
    let saved = false;
    try {
      win.localStorage.setItem(CONSENT_KEY, JSON.stringify({ version: 1, value, time: Date.now() }));
      saved = true;
    } catch { /* Revocation still takes effect in this document if storage fails. */ }
    if (value === 'denied') stop(saved);
    else if (saved) {
      revoked = false;
      if (started && win[`ga-disable-${measurementId}`]) win.location.reload();
      else page();
    }
    return saved;
  };
  return Object.fromEntries(Object.entries({ enabled: active, supported, preference, consent, page, event, purchase, stop, ready: () => loaded }).map(([key, fn]) => [key, safe(fn)]));
}
