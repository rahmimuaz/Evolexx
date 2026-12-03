import 'dotenv/config';
import mongoose from 'mongoose';
import Admin from '../models/Admin.js';

// One-time local setup; never expose a public bootstrap endpoint.
const { MONGODB_URI, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_USERNAME, BOOTSTRAP_ADMIN_PASSWORD } = process.env;
try {
  if (!MONGODB_URI || !BOOTSTRAP_ADMIN_EMAIL || !BOOTSTRAP_ADMIN_USERNAME || !BOOTSTRAP_ADMIN_PASSWORD) {
    throw new Error('Set MONGODB_URI and BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_USERNAME, BOOTSTRAP_ADMIN_PASSWORD.');
  }
  if (BOOTSTRAP_ADMIN_PASSWORD.length < 12) throw new Error('Use a password of at least 12 characters.');
  await mongoose.connect(MONGODB_URI);
  if (await Admin.exists({})) throw new Error('An admin already exists. Use authenticated admin registration.');
  await Admin.create({
    email: BOOTSTRAP_ADMIN_EMAIL,
    username: BOOTSTRAP_ADMIN_USERNAME,
    password: BOOTSTRAP_ADMIN_PASSWORD,
    role: 'super_admin',
  });
  console.log('Initial admin created. Remove the bootstrap variables from your environment.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
