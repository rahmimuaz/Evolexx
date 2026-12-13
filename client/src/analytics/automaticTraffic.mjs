// Cloudflare Web Analytics counts public page loads without browser identifiers.
// Disable its SPA listener so private routes are never measured after navigation.
const HOSTS = new Set(['evolexx.lk', 'www.evolexx.lk']);
const PUBLIC_PATHS = new Set(['/', '/homepage', '/contact', '/privacy-policy', '/terms', '/refund-policy']);

export const publicTrafficPath = path => PUBLIC_PATHS.has(path)
  || /^\/(?:product|category)\/[a-z0-9-]+\/?$/i.test(path)
  || /^\/products\/[a-f\d]{24}\/?$/i.test(path);

export function createAutomaticTraffic({ win, token = '', deployment = '' }) {
  let started = false;
  const enabled = () => !!win && deployment === 'production'
    && /^[a-f\d]{32}$/i.test(token)
    && win.location.protocol === 'https:'
    && HOSTS.has(win.location.hostname);
  const start = () => {
    try {
      if (started || !enabled() || win.navigator.webdriver || !publicTrafficPath(win.location.pathname)) return false;
      // A full navigation from an account or order page can expose that path
      // through the document referrer even when the destination is public.
      if (win.document.referrer) {
        const origin = win.location.origin || `${win.location.protocol}//${win.location.hostname}`;
        const source = new URL(win.document.referrer);
        if (source.origin === origin && !publicTrafficPath(source.pathname)) return false;
      }
      if (win.document.getElementById('evolexx-traffic-beacon')) return false;
      const script = win.document.createElement('script');
      script.id = 'evolexx-traffic-beacon';
      script.type = 'module';
      script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
      script.dataset.cfBeacon = JSON.stringify({ token, spa: false });
      win.document.head.appendChild(script);
      started = true;
      return true;
    } catch { return false; } // Traffic counts must never affect shopping.
  };
  return { enabled, start };
}
