import { MongoRateStore } from '../services/rateStore.js';
import { rateLimit } from 'express-rate-limit';
export const allowedOrigins = () => (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://localhost:3001').split(',').map(s => s.trim()).filter(Boolean);
export const originGuard = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // All browser writes require an explicit trusted Origin, including login (login CSRF).
  if (!allowedOrigins().includes(req.headers.origin)) return res.status(403).json({ message: 'Untrusted request origin.' });
  next();
};
const limiter = (prefix, limit, windowMs) => rateLimit({ store: new MongoRateStore(prefix), keyGenerator: req => req.rateLimitIdentity, limit, windowMs, standardHeaders: 'draft-8', legacyHeaders: false, message: { message: 'Too many requests. Please try again later.' } });
export const apiLimit = limiter('api', 300, 60000);
export const authLimit = limiter('auth', 15, 15 * 60000);
export const uploadLimit = limiter('upload', 10, 60 * 60000);
export const orderLimit = limiter('order', 10, 60 * 60000);
export const rejectOperators = (req, res, next) => {
  const inspect = (v, depth = 0) => {
    if (depth > 15) return false;
    if (!v || typeof v !== 'object') return true;
    return Object.entries(v).every(([k, value]) => !k.startsWith('$') && !['__proto__', 'constructor', 'prototype'].includes(k) && inspect(value, depth + 1));
  };
  if (!inspect(req.body) || !inspect(req.query)) return res.status(400).json({ message: 'Invalid request structure.' });
  next();
};
