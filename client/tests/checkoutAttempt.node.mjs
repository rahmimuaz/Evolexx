import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECKOUT_ATTEMPT_STORAGE_KEY,
  clearCheckoutAttempt,
  clearMismatchedCheckoutAttempt,
  computeCartFingerprint,
  computeCheckoutIntentHash,
  generateIdempotencyKey,
  loadCheckoutAttempt,
  saveCheckoutAttempt,
} from '../src/utils/checkoutAttempt.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  };
}

test('computeCheckoutIntentHash normalizes variation attribute order and ignores empty noise', () => {
  const a = computeCheckoutIntentHash({
    shippingAddress: {
      fullName: ' Private Shopper ',
      email: 'PRIVATE@Example.com',
      address: '12 Main St',
      city: 'Colombo',
      postalCode: '00100',
      phone: '0771234567',
    },
    paymentMethod: 'cod',
    orderItems: [
      {
        product: 'prod-1',
        quantity: 2,
        selectedVariation: { attributes: { color: 'Black', storage: '128GB' } },
      },
    ],
  });
  const b = computeCheckoutIntentHash({
    shippingAddress: {
      fullName: 'Private Shopper',
      email: 'private@example.com',
      address: '12 Main St',
      city: 'Colombo',
      postalCode: '00100',
      phone: '0771234567',
    },
    paymentMethod: 'cod',
    orderItems: [
      {
        product: 'prod-1',
        quantity: 2,
        selectedVariation: { attributes: { storage: '128GB', color: 'Black' } },
      },
    ],
  });
  assert.equal(a, b);
  assert.match(a, /^[a-f0-9]{64}$/);
});

test('saveCheckoutAttempt persists zero PII and scopes strictly by userId', () => {
  const storage = memoryStorage();
  const key = generateIdempotencyKey();
  const cartFp = computeCartFingerprint([{ product: { _id: 'p1' }, quantity: 1 }]);
  const intentHash = computeCheckoutIntentHash({
    shippingAddress: {
      fullName: 'Sensitive Name',
      email: 'sensitive@example.com',
      address: '99 Secret Lane',
      city: 'Kandy',
      postalCode: '20000',
      phone: '0779998887',
    },
    paymentMethod: 'bank_transfer',
    bankTransferProof: '6975ca688bfcea629f5f52f8',
    orderItems: [{ product: 'p1', quantity: 1 }],
  });

  saveCheckoutAttempt(storage, {
    userId: 'user-1',
    key,
    cartFingerprint: cartFp,
    intentHash,
    proofId: '6975ca688bfcea629f5f52f8',
    paymentMethod: 'bank_transfer',
    state: 'in_flight',
  });

  const raw = storage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY);
  for (const pii of ['Sensitive Name', 'sensitive@example.com', 'Secret Lane', '0779998887']) {
    assert.equal(raw.includes(pii), false);
  }

  // User-2 must never inherit User-1's attempt
  assert.equal(loadCheckoutAttempt(storage, 'user-2', cartFp), null);

  // Save again for User-1 and verify refresh promotes in_flight -> uncertain while keeping key & proofId
  saveCheckoutAttempt(storage, {
    userId: 'user-1',
    key,
    cartFingerprint: cartFp,
    intentHash,
    proofId: '6975ca688bfcea629f5f52f8',
    paymentMethod: 'bank_transfer',
    state: 'in_flight',
  });
  const loaded = loadCheckoutAttempt(storage, 'user-1', cartFp);
  assert.equal(loaded.key, key);
  assert.equal(loaded.proofId, '6975ca688bfcea629f5f52f8');
  assert.equal(loaded.state, 'uncertain');
  assert.equal(loaded.cartChanged, false);

  // If cart changed while uncertain, attempt is preserved (never silently rotated) and flagged
  const changedCartFp = computeCartFingerprint([{ product: { _id: 'p1' }, quantity: 2 }]);
  const withChangedCart = loadCheckoutAttempt(storage, 'user-1', changedCartFp);
  assert.equal(withChangedCart.key, key);
  assert.equal(withChangedCart.cartChanged, true);

  clearCheckoutAttempt(storage);
  assert.equal(loadCheckoutAttempt(storage, 'user-1', cartFp), null);

  // Account switching cleanup preserves same-user attempt and clears mismatched user attempt
  saveCheckoutAttempt(storage, {
    userId: 'user-1',
    key,
    cartFingerprint: cartFp,
    intentHash,
    proofId: null,
    paymentMethod: 'cod',
    state: 'uncertain',
  });
  clearMismatchedCheckoutAttempt(storage, 'user-1');
  assert.ok(storage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY));
  clearMismatchedCheckoutAttempt(storage, 'user-2');
  assert.equal(storage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY), null);
});
