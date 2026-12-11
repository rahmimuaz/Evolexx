import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { ipAddress, next } from '@vercel/functions';

export const config = { matcher: '/api/:path*', runtime: 'nodejs' };
let lastFailureLog = -Infinity;

export default function middleware(request: Request) {
  const started = performance.now();
  const path = new URL(request.url).pathname;
  const catalog = request.method === 'GET' && (path === '/api/products' || path === '/api/products/search' || /^\/api\/products\/category\/[^/]+$/.test(path));
  const secret = process.env.EDGE_PROXY_SECRET;
  const ip = ipAddress(request);
  if (!secret || secret.length < 32 || !ip || !isIP(ip)) {
    const reason = !secret || secret.length < 32 ? 'proxy_config_unavailable' : 'proxy_ip_unavailable';
    if (catalog && Date.now() - lastFailureLog >= 60000) {
      lastFailureLog = Date.now();
      try { console.warn(JSON.stringify({ event: 'catalog_gateway', status: 503, reason })); } catch {}
    }
    return new Response('API gateway unavailable.', { status: 503, headers: { 'Cache-Control': 'no-store', ...(catalog ? { 'X-Catalog-Gateway-Error': reason } : {}) } });
  }
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', secret).update(`${timestamp}\n${ip}\n${request.method}\n${path}`).digest('hex');
  const headers = new Headers(request.headers);
  // Replace, never preserve, client-supplied identity and signature headers.
  headers.set('x-evolexx-client-ip', ip);
  headers.set('x-evolexx-proxy-time', timestamp);
  headers.set('x-evolexx-proxy-signature', signature);
  const response = next({ request: { headers } });
  if (catalog) {
    response.headers.append('Server-Timing', `proxy_sign;dur=${(performance.now() - started).toFixed(1)}`);
    const region = process.env.VERCEL_REGION;
    if (region && /^[a-z]{3}[0-9]$/.test(region)) response.headers.set('X-Catalog-Proxy-Region', region);
  }
  return response;
}
