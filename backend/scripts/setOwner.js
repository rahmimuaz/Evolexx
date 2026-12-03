import 'dotenv/config';
import mongoose from 'mongoose';
import Admin from '../models/Admin.js';
import Session from '../models/Session.js';
import { email } from '../utils/validation.js';
// Run only by an operator with database access, with the intended owner's email.
try {
  const ownerEmail = email(process.env.OWNER_ADMIN_EMAIL);
  await mongoose.connect(process.env.MONGODB_URI);
  const owner = await Admin.findOne({ email: ownerEmail, isActive: true });
  if (!owner) throw new Error('Active administrator not found.');
  owner.role = 'super_admin';
  await owner.save();
  await Session.deleteMany({ actor: owner._id, kind: 'admin' });
  console.log('Owner role assigned; existing sessions revoked.');
} finally { await mongoose.disconnect(); }
