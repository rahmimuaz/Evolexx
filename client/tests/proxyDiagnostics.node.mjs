import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import middleware from '../middleware.ts';
const secret = 'fixture-only-secret'.repeat(3);
test('public diagnostics preserve signed request and expose only fixed timing and region', () => {
  const oldSecret = process.env.EDGE_PROXY_SECRET, oldRegion = process.env.VERCEL_REGION;
  try {
    process.env.EDGE_PROXY_SECRET = secret; process.env.VERCEL_REGION = 'sin1';
    const response = middleware(new Request('https://example.test/api/products/search?query=private', { headers: { 'x-real-ip': '198.51.100.5' } }));
    assert.match(response.headers.get('server-timing'), /^proxy_sign;dur=\d/);
    assert.equal(response.headers.get('x-catalog-proxy-region'), 'sin1');
    const stamp = response.headers.get('x-middleware-request-x-evolexx-proxy-time');
    assert.equal(response.headers.get('x-middleware-request-x-evolexx-proxy-signature'), createHmac('sha256', secret).update(`${stamp}\n198.51.100.5\nGET\n/api/products/search`).digest('hex'));
    const privateResponse = middleware(new Request('https://example.test/api/users/me', { headers: { 'x-real-ip': '198.51.100.5' } }));
    assert.equal(privateResponse.headers.get('server-timing'), null);
  } finally {
    if (oldSecret === undefined) delete process.env.EDGE_PROXY_SECRET; else process.env.EDGE_PROXY_SECRET = oldSecret;
    if (oldRegion === undefined) delete process.env.VERCEL_REGION; else process.env.VERCEL_REGION = oldRegion;
  }
});
test('gateway failure remains fail-closed with bounded non-sensitive diagnostic logging', () => {
  const saved = process.env.EDGE_PROXY_SECRET, warn = console.warn, logs = [];
  try {
    delete process.env.EDGE_PROXY_SECRET; console.warn = x => logs.push(x);
    for (let i = 0; i < 2; i++) {
      const r = middleware(new Request('https://example.test/api/products/search?query=private-email@example.test'));
      assert.equal(r.status, 503); assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.equal(r.headers.get('x-catalog-gateway-error'), 'proxy_config_unavailable');
    }
    assert.equal(logs.length, 1); assert.doesNotMatch(logs[0], /private|@|query|secret/);
  } finally { console.warn = warn; if (saved === undefined) delete process.env.EDGE_PROXY_SECRET; else process.env.EDGE_PROXY_SECRET = saved; }
});
