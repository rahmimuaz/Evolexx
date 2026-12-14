import { createAnalytics, itemFromProduct } from './core.mjs';
import { createAutomaticTraffic } from './automaticTraffic.mjs';
import { createMetaPixel, MARKETING_CONSENT_KEY } from './metaPixel.mjs';
import { getItemPrice } from '../utils/cartSelection';

export { CONSENT_KEY, itemFromProduct } from './core.mjs';
export { MARKETING_CONSENT_KEY } from './metaPixel.mjs';

const win = typeof window === 'undefined' ? undefined : window;

export const ga4 = createAnalytics({
  win,
  measurementId: process.env.REACT_APP_GA_MEASUREMENT_ID,
  production: import.meta.env.PROD,
  deployment: process.env.REACT_APP_DEPLOYMENT_ENV,
  enabled: process.env.REACT_APP_ANALYTICS_ENABLED === 'true',
});

export const metaPixel = createMetaPixel({
  win,
  pixelId: process.env.REACT_APP_META_PIXEL_ID,
  production: import.meta.env.PROD,
  deployment: process.env.REACT_APP_DEPLOYMENT_ENV,
  enabled: process.env.REACT_APP_META_PIXEL_ENABLED === 'true',
  consentMode: process.env.REACT_APP_META_PIXEL_CONSENT_MODE,
});

// Dispatch shared storefront triggers independently to GA4 and Meta Pixel.
export const analytics = {
  enabled: () => ga4.enabled(),
  supported: () => ga4.supported(),
  preference: () => ga4.preference(),
  consent: value => ga4.consent(value),
  stop: reload => ga4.stop(reload),
  ready: () => ga4.ready(),
  page: () => {
    const ga = ga4.page();
    const meta = metaPixel.page();
    return ga || meta;
  },
  event: (name, params, once) => {
    const ga = ga4.event(name, params, once);
    const meta = metaPixel.event(name, params, once);
    return ga || meta;
  },
  purchase: (order, status) => {
    const ga = ga4.purchase(order, status);
    const meta = metaPixel.purchase(order, status);
    return ga || meta;
  },
};

export const automaticTraffic = createAutomaticTraffic({
  win,
  token: process.env.REACT_APP_CLOUDFLARE_WEB_ANALYTICS_TOKEN,
  deployment: process.env.REACT_APP_DEPLOYMENT_ENV,
});

export const cartAnalyticsItems = (cart = []) => {
  try { return cart.map(item => itemFromProduct(item.product, item.quantity, getItemPrice(item))).filter(Boolean); }
  catch { return []; }
};
