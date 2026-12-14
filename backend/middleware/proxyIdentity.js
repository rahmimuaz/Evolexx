import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { ipKeyGenerator } from 'express-rate-limit';

// Only our Vercel middleware can attest a visitor IP. Never trust public
// Forwarded/X-Forwarded-For headers or a fixed number of infrastructure hops.
export const verifiedProxyIp = (req, secret, now = Date.now()) => {
  const ip = req.headers['x-evolexx-client-ip'];
  const timestamp = req.headers['x-evolexx-proxy-time'];
  const signature = req.headers['x-evolexx-proxy-signature'];
  if (!secret || secret.length < 32 || typeof ip !== 'string' || !isIP(ip)
    || typeof timestamp !== 'string' || !/^\d{13}$/.test(timestamp)
    || Math.abs(now - Number(timestamp)) > 60_000
    || typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const path = req.originalUrl.split('?')[0];
  const expected = createHmac('sha256', secret).update(`${timestamp}\n${ip}\n${req.method}\n${path}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex')) ? ip : null;
};

export const proxyIdentity = (req, res, next) => {
  const secret = process.env.EDGE_PROXY_SECRET;
  const ip = verifiedProxyIp(req, secret);
  if (ip) {
    req.verifiedProxyTime = Number(req.headers['x-evolexx-proxy-time']);
    req.verifiedClientIp = ip;
  }
  if (process.env.REQUIRE_SIGNED_PROXY === 'true' && !ip) {
    return res.status(403).set('Cache-Control', 'no-store').json({ message: 'Use the storefront or admin website to access this API.' });
  }
  // During a staged rollout, unsigned production traffic shares one bucket.
  // Rotating proxy peers cannot create unlimited fresh buckets.
  req.rateLimitIdentity = ip ? ipKeyGenerator(ip) : process.env.NODE_ENV === 'production'
    ? 'unsigned-proxy' : ipKeyGenerator(req.socket.remoteAddress || '127.0.0.1');
  next();
};
