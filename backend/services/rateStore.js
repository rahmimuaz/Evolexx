import { createHash } from 'node:crypto';
import RateBucket from '../models/RateBucket.js';
// Fixed-window counters are shared across API processes and survive restarts.
export class MongoRateStore {
  constructor(prefix) { this.prefix = prefix; this.localKeys = false; }
  init(options) { this.windowMs = options.windowMs; }
  bucket(key) {
    const now = Date.now();
    return { id: `${this.prefix}:${Math.floor(now / this.windowMs)}:${createHash('sha256').update(key).digest('hex')}`, resetTime: new Date((Math.floor(now / this.windowMs) + 1) * this.windowMs) };
  }
  async increment(key) {
    const { id, resetTime } = this.bucket(key);
    let row;
    try { row = await RateBucket.findOneAndUpdate({ _id: id }, { $inc: { totalHits: 1 }, $setOnInsert: { resetTime } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false }); }
    catch (error) {
      if (error.code !== 11000) throw error;
      row = await RateBucket.findOneAndUpdate({ _id: id }, { $inc: { totalHits: 1 } }, { returnDocument: 'after' });
    }
    return { totalHits: row.totalHits, resetTime: row.resetTime };
  }
  async decrement(key) { await RateBucket.updateOne({ _id: this.bucket(key).id, totalHits: { $gt: 0 } }, { $inc: { totalHits: -1 } }); }
  async resetKey(key) { await RateBucket.deleteOne({ _id: this.bucket(key).id }); }
}
