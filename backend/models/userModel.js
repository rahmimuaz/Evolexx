import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = mongoose.Schema(
  {
    emailVerified: { type: Boolean, default: false },
    googleId: { type: String, sparse: true, unique: true },
    securityRevision: { type: Number, default: 0 },
    name: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/,
    },
    password: {
      type: String,
      required: true,
    },
    isAdmin: {
      type: Boolean,
      required: true,
      default: false,
    },
    marketingConsent: {
      status: { type: String, enum: ['granted', 'denied'] },
      updatedAt: { type: Date },
    },
    cart: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Product',
          required: true,
        },
        quantity: {
          type: Number,
          required: true,
          default: 1,
        },
        // Selected variation attributes (e.g., { storage: '128GB', color: 'Black' })
        selectedVariation: {
          attributes: {
            type: Map,
            of: String
          },
          stock: Number,
          price: Number,
          discountPrice: Number,
          images: [String] // Variation-specific images
        }
      },
    ],
  },
  {
    timestamps: true,
  }
);

// Hash password before saving
userSchema.pre('save', async function () {
  if (!this.isModified('password')) {
    return;
  }
  if (this.password.length < 12 || Buffer.byteLength(this.password) > 72) throw new Error('Password must be 12–72 bytes.');
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare password method
userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

const User = mongoose.model('User', userSchema);

export default User; 