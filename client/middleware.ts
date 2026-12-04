import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { ipAddress, next } from '@vercel/functions';

export const config = { matcher: '/api/:path*', runtime: 'nodejs' };

export default function middleware(request: Request) {
  const secret = process.env.EDGE_PROXY_SECRET;
  const ip = ipAddress(request);
  if (!secret || secret.length < 32 || !ip || !isIP(ip)) {
    return new Response('API gateway unavailable.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const timestamp = String(Date.now());
  const path = new URL(request.url).pathname;
  const signature = createHmac('sha256', secret).update(`${timestamp}\n${ip}\n${request.method}\n${path}`).digest('hex');
  const headers = new Headers(request.headers);
  // Replace, never preserve, client-supplied identity and signature headers.
  headers.set('x-evolexx-client-ip', ip);
  headers.set('x-evolexx-proxy-time', timestamp);
  headers.set('x-evolexx-proxy-signature', signature);
  return next({ request: { headers } });
}
