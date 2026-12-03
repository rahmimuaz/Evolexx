import { randomBytes, createHash } from 'node:crypto';
import Session from '../models/Session.js';
export const tokenHash = token => createHash('sha256').update(token).digest('hex');
export const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: process.env.SESSION_SAME_SITE === 'none' ? 'none' : 'lax', path: '/api' });
export const issueSession = async (res, actor, kind) => {
  const token = randomBytes(32).toString('hex');
  const maxAge = (kind === 'admin' ? 8 : 24) * 60 * 60 * 1000;
  await Session.create({ tokenHash: tokenHash(token), actor: actor._id, kind, expiresAt: new Date(Date.now() + maxAge) });
  res.cookie(`evolexx_${kind}`, token, { ...cookieOptions(), maxAge });
  // Compatibility marker for existing UI components; this is not a credential.
  return `${kind}-session`;
};
export const logout = kind => async (req, res, next) => {
  try {
    const token = req.cookies?.[`evolexx_${kind}`];
    if (token) await Session.deleteOne({ tokenHash: tokenHash(token), kind });
    res.clearCookie(`evolexx_${kind}`, cookieOptions());
    res.json({ message: 'Logged out.' });
  } catch (error) { next(error); }
};
