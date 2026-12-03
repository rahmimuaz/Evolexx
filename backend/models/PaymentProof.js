import mongoose from 'mongoose';
export default mongoose.model('PaymentProof', new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  publicId: { type: String, required: true },
  resourceType: { type: String, required: true },
  format: String,
  usedByOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
}, { timestamps: true }));
