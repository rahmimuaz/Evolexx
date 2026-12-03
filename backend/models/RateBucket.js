import mongoose from 'mongoose';
export default mongoose.model('RateBucket', new mongoose.Schema({
  _id: String, totalHits: { type: Number, default: 0 }, resetTime: { type: Date, expires: 0 },
}));
