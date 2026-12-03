import 'dotenv/config';
import mongoose from 'mongoose';
import app from './app.js';
import { expireOrders } from './services/expireOrders.js';
if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
await mongoose.connect(process.env.MONGODB_URI);
const server = app.listen(process.env.PORT || 5001, () => console.log('API server started.'));
let expiring = false;
const timer = setInterval(async () => {
  if (expiring) return;
  expiring = true;
  try { await expireOrders(); } catch (error) { console.error('Reservation cleanup failed:', error.name); }
  finally { expiring = false; }
}, 60000);
timer.unref();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  clearInterval(timer);
  server.close(async () => { await mongoose.disconnect(); process.exit(0); });
});
