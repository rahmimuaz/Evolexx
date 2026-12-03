import 'dotenv/config';
import mongoose from 'mongoose';
import { expireOrders } from '../services/expireOrders.js';
try {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Expired ${await expireOrders()} pending reservations.`);
} finally { await mongoose.disconnect(); }
