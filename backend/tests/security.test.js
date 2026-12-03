import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReturnItems } from '../utils/returns.js';
import { email, password, emailHtml, safeHtml, escapeRegex } from '../utils/validation.js';
import { originGuard, rejectOperators } from '../middleware/security.js';
import { uploadBuffer } from '../services/media.js';
const lines = [{ product: 'product', name: 'Phone', quantity: 2, price: 150 }];
test('refund validation rejects duplicates, fractions, negatives, zero, and invalid indexes', () => {
  for (const quantity of [0, -1, 0.5, '1', 3, NaN]) assert.throws(() => validateReturnItems(lines, [{ orderItemIndex: 0, quantity }]));
  for (const orderItemIndex of [-1, 0.5, '0', 1]) assert.throws(() => validateReturnItems(lines, [{ orderItemIndex, quantity: 1 }]));
  assert.throws(() => validateReturnItems(lines, [{ orderItemIndex: 0, quantity: 1 }, { orderItemIndex: 0, quantity: 1 }]));
});
test('previous refunds count against the original purchased quantity', () => {
  const previous = [{ items: [{ orderItemIndex: 0, quantity: 1 }] }];
  assert.throws(() => validateReturnItems(lines, [{ orderItemIndex: 0, quantity: 2 }], previous));
  assert.equal(validateReturnItems(lines, [{ orderItemIndex: 0, quantity: 1 }], previous)[0].price, 150);
});
test('email and password inputs reject operator objects and weak passwords', () => {
  for (const value of [{ $ne: null }, 'invalid', 'x@y.com\r\nBcc: other@x.com']) assert.throws(() => email(value));
  for (const value of ['short', '🦋'.repeat(30), {}]) assert.throws(() => password(value));
  assert.equal(email(' Test@Example.com '), 'test@example.com');
});
test('HTML interpolation escapes user values while allowing explicitly composed safe fragments', () => {
  const fragment = emailHtml`<span>${'<img onerror="bad">'}</span>`;
  assert.equal(emailHtml`<div>${safeHtml(fragment)}</div>`, '<div><span>&lt;img onerror=&quot;bad&quot;&gt;</span></div>');
  assert.equal(new RegExp(escapeRegex('(a+)+$')).test('(a+)+$'), true);
});
test('CSRF protection rejects missing and hostile origins, and operator middleware rejects nested operators', () => {
  const res = { status(n) { this.code = n; return this; }, json() {} };
  for (const origin of [undefined, 'https://attacker.example']) { originGuard({ method: 'POST', headers: { origin } }, res, () => assert.fail()); assert.equal(res.code, 403); }
  let called = false;
  originGuard({ method: 'POST', headers: { origin: 'http://localhost:3000' } }, res, () => { called = true; });
  assert.equal(called, true);
  rejectOperators({ body: { email: { $ne: null } }, query: {} }, res, () => assert.fail());
  assert.equal(res.code, 400);
});
test('disguised HTML cannot be uploaded as a receipt', async () => {
  await assert.rejects(uploadBuffer(Buffer.from('<html>not a png</html>'), ['png'], {}), /Unsupported file contents/);
});
