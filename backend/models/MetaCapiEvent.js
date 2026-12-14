import mongoose from 'mongoose';

const metaCapiEventSchema = new mongoose.Schema(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    eventName: {
      type: String,
      required: true,
      enum: ['Purchase'],
      default: 'Purchase',
    },
    status: {
      type: String,
      enum: ['pending', 'sent', 'failed'],
      default: 'pending',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    lastAttemptAt: {
      type: Date,
    },
    sentAt: {
      type: Date,
    },
    lastErrorCode: {
      type: String,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      expires: 30 * 86400,
    },
  },
  { versionKey: false }
);

const MetaCapiEvent = mongoose.models.MetaCapiEvent || mongoose.model('MetaCapiEvent', metaCapiEventSchema);

export default MetaCapiEvent;
