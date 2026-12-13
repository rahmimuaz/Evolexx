import { createAnalytics, itemFromProduct } from './core.mjs';
import { createAutomaticTraffic } from './automaticTraffic.mjs';
import { getItemPrice } from '../utils/cartSelection';
export { CONSENT_KEY, itemFromProduct } from './core.mjs';
export const analytics = createAnalytics({
  win: typeof window === 'undefined' ? undefined : window,
  measurementId: process.env.REACT_APP_GA_MEASUREMENT_ID,
  production: import.meta.env.PROD,
  deployment: process.env.REACT_APP_DEPLOYMENT_ENV,
  enabled: process.env.REACT_APP_ANALYTICS_ENABLED === 'true',
});
export const automaticTraffic = createAutomaticTraffic({
  win: typeof window === 'undefined' ? undefined : window,
  token: process.env.REACT_APP_CLOUDFLARE_WEB_ANALYTICS_TOKEN,
  deployment: process.env.REACT_APP_DEPLOYMENT_ENV,
});
export const cartAnalyticsItems = (cart = []) => {
  try { return cart.map(item => itemFromProduct(item.product, item.quantity, getItemPrice(item))).filter(Boolean); }
  catch { return []; }
};
