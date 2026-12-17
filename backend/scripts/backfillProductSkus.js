import 'dotenv/config';
import dns from 'node:dns';
import mongoose from 'mongoose';
import { runProductSkuBackfill } from '../services/skuBackfill.js';

const apply = process.argv.includes('--apply');

if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is required.');
  process.exit(1);
}

if (process.env.DNS_SERVERS) {
  dns.setServers(process.env.DNS_SERVERS.split(',').map(s => s.trim()).filter(Boolean));
}

await mongoose.connect(process.env.MONGODB_URI);
try {
  const result = await runProductSkuBackfill({ dryRun: !apply });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await mongoose.disconnect();
}
