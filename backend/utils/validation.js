import { badRequest } from './productSelection.js';
export const text = (value, name, max = 200) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw badRequest(`Invalid ${name}.`);
  return value.trim();
};
export const email = value => {
  const result = text(value, 'email', 254).toLowerCase();
  if (!/^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/.test(result)) throw badRequest('Invalid email.');
  return result;
};
export const password = value => {
  if (typeof value !== 'string' || value.length < 12 || Buffer.byteLength(value) > 72) throw badRequest('Password must have at least 12 characters and at most 72 bytes.');
  return value;
};
export const money = (value, name) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e9) throw badRequest(`Invalid ${name}.`);
  return Math.round(value * 100) / 100;
};
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const trustedHtml = Symbol('trustedHtml');
export const safeHtml = html => ({ [trustedHtml]: String(html) });
export const emailHtml = (parts, ...values) => parts.reduce((out, part, i) => out + part + (i < values.length ? (values[i]?.[trustedHtml] ?? escapeHtml(values[i])) : ''), '');
export const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const loginPassword = value => {
  if (typeof value !== 'string' || !value.length || Buffer.byteLength(value) > 72) throw badRequest('Invalid password.');
  return value;
};
