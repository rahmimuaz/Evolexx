const STORAGE_KEY = 'evolexx.checkout-attempt.v1';
const ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000;
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input ?? ''));
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }

  return Array.from(h, val => val.toString(16).padStart(8, '0')).join('');
}

export function generateIdempotencyKey() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function canonicalizeAttributes(attributes) {
  if (!attributes || typeof attributes !== 'object') return [];
  const entries =
    attributes instanceof Map
      ? Array.from(attributes.entries())
      : Object.entries(attributes);
  return entries
    .map(([key, value]) => [String(key).trim(), String(value ?? '').trim()])
    .filter(([key]) => key.length > 0)
    .sort(([aKey, aVal], [bKey, bVal]) =>
      aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey)
    );
}

function canonicalizeItems(items = []) {
  return (Array.isArray(items) ? items : []).map(item => ({
    product: String(item?.product?._id || item?.product || '').trim(),
    quantity: Number(item?.quantity) || 0,
    attributes: canonicalizeAttributes(item?.selectedVariation?.attributes),
  }));
}

export function computeCartFingerprint(cartItems = []) {
  return sha256Hex(JSON.stringify(canonicalizeItems(cartItems)));
}

export function computeCheckoutIntentHash({
  shippingAddress = {},
  paymentMethod = '',
  bankTransferProof = null,
  orderItems = [],
}) {
  const normalized = {
    shippingAddress: {
      fullName: String(shippingAddress.fullName || '').trim(),
      email: String(shippingAddress.email || '').trim().toLowerCase(),
      address: String(shippingAddress.address || '').trim(),
      city: String(shippingAddress.city || '').trim(),
      postalCode: String(shippingAddress.postalCode || '').trim(),
      phone: String(shippingAddress.phone || '').trim(),
    },
    paymentMethod: String(paymentMethod || '').trim(),
    bankTransferProof:
      paymentMethod === 'bank_transfer' && bankTransferProof
        ? String(bankTransferProof).trim()
        : null,
    items: canonicalizeItems(orderItems),
  };
  return sha256Hex(JSON.stringify(normalized));
}

export function saveCheckoutAttempt(storage, attempt) {
  if (!storage || !attempt?.userId || !KEY_PATTERN.test(String(attempt?.key || ''))) {
    return null;
  }
  const safeRecord = {
    version: 1,
    userId: String(attempt.userId),
    key: String(attempt.key),
    cartFingerprint: String(attempt.cartFingerprint || ''),
    intentHash: String(attempt.intentHash || ''),
    proofId:
      typeof attempt.proofId === 'string' && /^[a-f0-9]{24}$/i.test(attempt.proofId)
        ? attempt.proofId
        : null,
    paymentMethod: attempt.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cod',
    state: ['draft', 'in_flight', 'uncertain'].includes(attempt.state) ? attempt.state : 'uncertain',
    updatedAt: Number.isFinite(attempt.updatedAt) ? attempt.updatedAt : Date.now(),
  };
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(safeRecord));
  } catch {
    /* Ignore storage quota or private-mode write failures. */
  }
  return safeRecord;
}

export function loadCheckoutAttempt(storage, userId, currentCartFingerprint = null, now = Date.now()) {
  if (!storage || !userId) return null;
  let parsed;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    parsed = JSON.parse(raw);
  } catch {
    clearCheckoutAttempt(storage);
    return null;
  }

  if (
    !parsed ||
    parsed.version !== 1 ||
    String(parsed.userId) !== String(userId) ||
    !KEY_PATTERN.test(String(parsed.key || '')) ||
    !Number.isFinite(parsed.updatedAt) ||
    now - parsed.updatedAt > ATTEMPT_TTL_MS
  ) {
    clearCheckoutAttempt(storage);
    return null;
  }

  const cartChanged =
    Boolean(currentCartFingerprint) &&
    Boolean(parsed.cartFingerprint) &&
    parsed.cartFingerprint !== currentCartFingerprint;

  if (parsed.state === 'draft' && cartChanged) {
    clearCheckoutAttempt(storage);
    return null;
  }

  return {
    ...parsed,
    state: parsed.state === 'in_flight' ? 'uncertain' : parsed.state,
    cartChanged,
  };
}

export function clearCheckoutAttempt(storage) {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    /* Ignore storage removal errors. */
  }
}

export function clearMismatchedCheckoutAttempt(storage, userId) {
  if (!storage || !userId) return;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1 || String(parsed.userId) !== String(userId)) {
      clearCheckoutAttempt(storage);
    }
  } catch {
    clearCheckoutAttempt(storage);
  }
}

export { STORAGE_KEY as CHECKOUT_ATTEMPT_STORAGE_KEY };
