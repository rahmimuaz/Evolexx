import { performance } from 'node:perf_hooks';

// Only public catalog routes. Never retain URLs, query strings, IPs or identities.
const state = Symbol('catalogTiming');
const routeLabel = req => req.method !== 'GET' ? null
  : req.path === '/products' ? 'catalog'
  : req.path === '/products/search' ? 'search'
  : /^\/products\/category\/[^/]+$/.test(req.path) ? 'category' : null;
const errorNames = new Set(['MongoNetworkError', 'MongoServerSelectionError', 'MongoServerError', 'MongooseError', 'CastError']);

export function createApiDiagnostics({ log = entry => console.warn(JSON.stringify(entry)), now = Date.now } = {}) {
  let lastLog = -Infinity;
  return (req, res, next) => {
    const route = routeLabel(req);
    if (!route) return next();
    const data = req[state] = { start: performance.now(), received: now(), mongo: 0, queries: 0, error: null };
    const writeHead = res.writeHead;
    res.writeHead = function (...args) {
      const backend = performance.now() - data.start;
      const metrics = [`backend;dur=${backend.toFixed(1)}`, `mongo;dur=${data.mongo.toFixed(1)}`, `processing;dur=${Math.max(0, backend - data.mongo).toFixed(1)}`];
      // Signed timestamp only; clock skew and network transit are included.
      const hop = data.received - req.verifiedProxyTime;
      if (Number.isFinite(hop) && hop >= 0 && hop <= 60000) metrics.push(`proxy_hop;dur=${hop.toFixed(1)}`);
      res.append('Server-Timing', metrics.join(', '));
      return writeHead.apply(this, args);
    };
    res.once('finish', () => {
      const backend = performance.now() - data.start;
      if ((res.statusCode >= 500 || backend >= 1000) && now() - lastLog >= 60000) {
        lastLog = now();
        // Diagnostics must never affect a completed response.
        try { log({ event: 'catalog_api', route, status: res.statusCode, backendMs: Math.round(backend), mongoMs: Math.round(data.mongo), queries: data.queries, error: data.error }); } catch {}
      }
    });
    next();
  };
}

export async function timeMongo(req, query) {
  const start = performance.now();
  try { return await query; }
  finally {
    if (req[state]) {
      req[state].mongo += performance.now() - start;
      req[state].queries++;
    }
  }
}

export function recordCatalogError(req, error) {
  if (req[state]) req[state].error = errorNames.has(error?.name) ? error.name : 'OtherError';
}
