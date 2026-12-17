import 'dotenv/config';
import mongoose from 'mongoose';
import app from './app.js';
import { expireOrders } from './services/expireOrders.js';
import { processPendingRestockRetries } from './services/restockNotifications.js';
import RestockRequest from './models/RestockRequest.js';
import Category from './models/Category.js';
import LocalSale from './models/LocalSale.js';
import LocalSaleIdempotency from './models/LocalSaleIdempotency.js';
import MetaCapiEvent from './models/MetaCapiEvent.js';
import Order from './models/Order.js';
import OrderIdempotency from './models/OrderIdempotency.js';
import Product from './models/Product.js';
import InventoryMovement from './models/InventoryMovement.js';
import PriceHistory from './models/PriceHistory.js';
import ReturnRequest from './models/ReturnRequest.js';
import ToBeShipped from './models/ToBeShipped.js';
if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
await mongoose.connect(process.env.MONGODB_URI);
MetaCapiEvent.syncIndexes().catch(err => console.error('MetaCapiEvent index sync failed:', err.name));
LocalSaleIdempotency.syncIndexes().catch(err => console.error('LocalSaleIdempotency index sync failed:', err.name));
OrderIdempotency.syncIndexes().catch(err => console.error('OrderIdempotency index sync failed:', err.name));
LocalSale.createIndexes().catch(err => console.error('LocalSale index creation failed:', err.name));
Order.createIndexes().catch(err => console.error('Order index creation failed:', err.name));
Product.createIndexes().catch(err => console.error('Product index creation failed:', err.name));
InventoryMovement.createIndexes().catch(err => console.error('InventoryMovement index creation failed:', err.name));
PriceHistory.createIndexes().catch(err => console.error('PriceHistory index creation failed:', err.name));
ReturnRequest.createIndexes().catch(err => console.error('ReturnRequest index creation failed:', err.name));
ToBeShipped.createIndexes().catch(err => console.error('ToBeShipped index creation failed:', err.name));
RestockRequest.createIndexes().catch(err => console.error('RestockRequest index creation failed:', err.name));
Category.createIndexes().catch(err => console.error('Category index creation failed:', err.name));
const server = app.listen(process.env.PORT || 5001, () => console.log('API server started.'));
let expiring = false;
const timer = setInterval(async () => {
  if (expiring) return;
  expiring = true;
  try { await expireOrders(); } catch (error) { console.error('Reservation cleanup failed:', error.name); }
  try { await processPendingRestockRetries(); } catch (error) { console.error('Restock retry failed:', error.name); }
  finally { expiring = false; }
}, 60000);
timer.unref();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  clearInterval(timer);
  server.close(async () => { await mongoose.disconnect(); process.exit(0); });
});
