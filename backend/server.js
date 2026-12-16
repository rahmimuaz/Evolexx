import 'dotenv/config';
import mongoose from 'mongoose';
import app from './app.js';
import { expireOrders } from './services/expireOrders.js';
import MetaCapiEvent from './models/MetaCapiEvent.js';
import Order from './models/Order.js';
import OrderIdempotency from './models/OrderIdempotency.js';
import ToBeShipped from './models/ToBeShipped.js';
if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
await mongoose.connect(process.env.MONGODB_URI);
MetaCapiEvent.syncIndexes().catch(err => console.error('MetaCapiEvent index sync failed:', err.name));
OrderIdempotency.syncIndexes().catch(err => console.error('OrderIdempotency index sync failed:', err.name));
Order.createIndexes().catch(err => console.error('Order index creation failed:', err.name));
ToBeShipped.createIndexes().catch(err => console.error('ToBeShipped index creation failed:', err.name));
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
