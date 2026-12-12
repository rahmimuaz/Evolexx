import { randomInt, timingSafeEqual } from 'node:crypto';
import AuthChallenge from '../models/AuthChallenge.js';
import { tokenHash } from './sessions.js';
import { sendEmail } from '../utils/sendEmail.js';
import { badRequest } from '../utils/productSelection.js';
export const sendChallenge = async (actor, kind) => {
  if (await AuthChallenge.countDocuments({ actor: actor._id, kind, expiresAt: { $gt: new Date() } }) >= 3) throw Object.assign(new Error('Please use the latest verification code or try again in 10 minutes.'), { statusCode: 429 });
  const code = String(randomInt(100000, 1000000));
  const challenge = new AuthChallenge({ actor: actor._id, kind, codeHash: 'pending', expiresAt: new Date(Date.now() + 10 * 60 * 1000) });
  challenge.codeHash = tokenHash(`${challenge._id}:${code}`);
  await challenge.save();
  try {
    await sendEmail(actor.email, 'Evolexx verification code', `<p>Your verification code is <strong>${code}</strong>. It expires in 10 minutes.</p>`, { required: true });
  } catch (error) { await AuthChallenge.deleteOne({ _id: challenge._id }); throw error; }
  return String(challenge._id);
};
export const verifyChallenge = async (id, code, actor, kind) => {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id) || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw badRequest('Invalid verification code.');
  const challenge = await AuthChallenge.findOneAndUpdate({ _id: id, actor, kind, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } }, { returnDocument: 'after' });
  if (!challenge || !timingSafeEqual(Buffer.from(challenge.codeHash), Buffer.from(tokenHash(`${id}:${code}`)))) throw badRequest('Invalid or expired verification code.');
  const consumed = await AuthChallenge.deleteOne({ _id: id });
  if (!consumed.deletedCount) throw badRequest('Verification code already used.');
};
