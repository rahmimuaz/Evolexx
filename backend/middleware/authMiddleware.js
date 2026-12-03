import asyncHandler from 'express-async-handler';
import User from '../models/userModel.js';
import Admin from '../models/Admin.js';
import Session from '../models/Session.js';
import { tokenHash } from '../services/sessions.js';
const authenticate = async (req, res, kind) => {
  const token = req.cookies?.[`evolexx_${kind}`];
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    res.status(401); throw new Error('Not authorized, no token');
  }
  const session = await Session.findOne({ tokenHash: tokenHash(token), kind, expiresAt: { $gt: new Date() } });
  if (!session) { res.status(401); throw new Error('Session expired. Please log in again.'); }
  const actor = await (kind === 'admin' ? Admin : User).findById(session.actor).select('-password');
  if (!actor || (kind === 'admin' && !actor.isActive)) { res.status(401); throw new Error('Not authorized.'); }
  return actor;
};
export const protect = asyncHandler(async (req, res, next) => {
  // A role marker only chooses the cookie; the server authenticates the session.
  const kind = req.headers.authorization === 'Bearer admin-session' ? 'admin' : 'user';
  req.user = await authenticate(req, res, kind);
  req.userType = kind;
  next();
});
export const adminProtect = asyncHandler(async (req, res, next) => {
  req.admin = await authenticate(req, res, 'admin');
  next();
});
export const admin = (req, res, next) => {
  if (req.userType === 'admin') return next();
  res.status(403); next(new Error('Admin access required.'));
};
export const ownerOnly = (req, res, next) => {
  if (req.admin?.role === 'super_admin') return next();
  res.status(403); next(new Error('Only the owner can manage administrators.'));
};
