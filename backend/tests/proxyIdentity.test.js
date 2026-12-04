import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { rateLimit } from 'express-rate-limit';
import { verifiedProxyIp, proxyIdentity } from '../middleware/proxyIdentity.js';

const secret = 'test-only-proxy-secret-'.repeat(3);
const signed = (ip = '198.51.100.10', timestamp = Date.now(), path = '/api/test', method = 'GET') => ({
  'x-evolexx-client-ip': ip,
  'x-evolexx-proxy-time': String(timestamp),
  'x-evolexx-proxy-signature': createHmac('sha256', secret).update(`${timestamp}\n${ip}\n${method}\n${path}`).digest('hex'),
});
test('proxy attestation rejects tampered, expired, malformed and misdirected identities', () => {
  const now = Date.now();
  const req = { headers: signed('198.51.100.10', now), originalUrl: '/api/test?sort=new', method: 'GET' };
  assert.equal(verifiedProxyIp(req, secret, now), '198.51.100.10');
  assert.equal(verifiedProxyIp(req, 'other-secret'.repeat(4), now), null);
  assert.equal(verifiedProxyIp(req, secret, now + 60001), null);
  assert.equal(verifiedProxyIp(req, secret, now - 60001), null);
  assert.equal(verifiedProxyIp({ ...req, method: 'POST' }, secret, now), null);
  assert.equal(verifiedProxyIp({ ...req, originalUrl: '/api/admin/login' }, secret, now), null);
  for (const ip of ['198.51.100.11', '198.51.100.10, 1.1.1.1', ['198.51.100.10'], 'invalid']) {
    assert.equal(verifiedProxyIp({ ...req, headers: { ...req.headers, 'x-evolexx-client-ip': ip } }, secret, now), null);
  }
  assert.equal(verifiedProxyIp({ ...req, headers: { 'x-forwarded-for': '198.51.100.10' } }, secret, now), null);
});
test('signed visitors have independent limits; spoofed headers and rotating IPv6 addresses cannot bypass them', async () => {
  const previous = { EDGE_PROXY_SECRET: process.env.EDGE_PROXY_SECRET, REQUIRE_SIGNED_PROXY: process.env.REQUIRE_SIGNED_PROXY };
  process.env.EDGE_PROXY_SECRET = secret;
  process.env.REQUIRE_SIGNED_PROXY = 'true';
  try {
    const app = express();
    app.use(proxyIdentity, rateLimit({ windowMs: 60000, limit: 2, keyGenerator: req => req.rateLimitIdentity }));
    app.get('/api/test', (req, res) => res.json({ ok: true }));
    assert.equal((await request(app).get('/api/test').set('x-forwarded-for', '1.1.1.1')).status, 403);
    for (const spoof of ['1.1.1.1', '2.2.2.2']) {
      assert.equal((await request(app).get('/api/test').set(signed()).set('Forwarded', `for=${spoof}`).set('X-Forwarded-For', spoof)).status, 200);
    }
    assert.equal((await request(app).get('/api/test').set(signed()).set('X-Real-IP', '3.3.3.3')).status, 429);
    assert.equal((await request(app).get('/api/test').set(signed('198.51.100.11'))).status, 200);
    assert.equal((await request(app).get('/api/test').set(signed('2001:db8::1'))).status, 200);
    assert.equal((await request(app).get('/api/test').set(signed('2001:db8::2'))).status, 200);
    assert.equal((await request(app).get('/api/test').set(signed('2001:db8::3'))).status, 429);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
