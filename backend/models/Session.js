import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  actor: { type: mongoose.Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['user', 'admin'], required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});
export default mongoose.model('Session', schema);
