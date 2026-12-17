import mongoose from 'mongoose';

const generateProductId = () => {
  return 'PID-' + Math.random().toString(36).substr(2, 5).toUpperCase();
};

// Generate URL-friendly slug from product name
const generateSlug = (name) => {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '') // Remove special characters
    .replace(/\s+/g, '-') // Replace spaces with hyphens
    .replace(/-+/g, '-') // Replace multiple hyphens with single
    .replace(/^-+|-+$/g, ''); // Remove leading/trailing hyphens
};

const mobilePhoneSchema = new mongoose.Schema({
  brand: { type: String, required: true },
  model: { type: String, required: true },
  storage: { type: String, required: true },
  ram: { type: String, required: true },
  color: { type: String, required: true },
  screenSize: { type: String, required: true },
  batteryCapacity: { type: String, required: true },
  processor: { type: String, required: true },
  camera: { type: String, required: true },
  operatingSystem: { type: String, required: true }
});

const mobileAccessoriesSchema = new mongoose.Schema({
  brand: { type: String, required: true },
  type: { type: String, required: true },
  compatibility: { type: String, required: true },
  color: { type: String, required: true },
  material: { type: String, required: true }
});

const preownedPhoneSchema = new mongoose.Schema({
  brand: { type: String, required: true },
  model: { type: String, required: true },
  condition: { type: String, required: true },
  storage: { type: String, required: true },
  ram: { type: String, required: true },
  color: { type: String, required: true },
  batteryHealth: { type: String, required: true },
  warranty: { type: String, required: true }
});

const laptopSchema = new mongoose.Schema({
  brand: { type: String, required: true },
  model: { type: String, required: true },
  processor: { type: String, required: true },
  ram: { type: String, required: true },
  storage: { type: String, required: true },
  display: { type: String, required: true },
  graphics: { type: String, required: true },
  operatingSystem: { type: String, required: true }
});

const productSchema = new mongoose.Schema({
  productId: {
    type: String,
    default: generateProductId,
    unique: true,
    required: true
  },
  productCode: {
    type: String,
    trim: true,
    set: (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : undefined)
  },
  barcode: {
    type: String,
    trim: true
  },
  gtin: {
    type: String,
    trim: true
  },
  mpn: {
    type: String,
    trim: true
  },
  modelNumber: {
    type: String,
    trim: true
  },
  requiresSerialTracking: {
    type: Boolean,
    default: false
  },
  status: {
    type: String,
    enum: ['active', 'inactive', 'archived'],
    default: 'active',
    index: true
  },
  isActive: {
    type: Boolean,
    default: true,
    index: true
  },
  archivedAt: {
    type: Date,
    default: null
  },
  archivedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Admin'
  },
  archiveReason: {
    type: String,
    default: ''
  },
  stockRevision: {
    type: Number,
    default: 0
  },
  priceRevision: {
    type: Number,
    default: 0
  },
  lastStockAdjustment: {
    at: Date,
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    reason: String,
    notes: String,
    delta: Number,
    previousStock: Number,
    newStock: Number,
    variationSku: String
  },
  name: {
    type: String,
    required: true
  },
  slug: {
    type: String,
    unique: true,
    index: true
  },
  category: {
    type: String,
    required: true,
    enum: ['Electronics', 'Mobile Accessories', 'Pre-owned Devices', 'Other', 'Mobile Phone', 'Preowned Phones', 'Laptops', 'Phone Covers', 'Chargers', 'Headphones', 'Earbuds', 'Smartwatches', 'Tablets', 'Power Banks', 'Speakers', 'Screen Protectors', 'Cables', 'Other Accessories', 'Preowned Laptops', 'Preowned Tablets']
  },
  mainCategory: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    default: null,
    index: true
  },
  subcategory: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    default: null,
    index: true
  },
  brand: {
    type: String,
    trim: true,
    default: '',
    index: true
  },
  condition: {
    type: String,
    enum: ['new', 'pre_owned', 'refurbished', ''],
    default: ''
  },
  compatibility: {
    type: [String],
    default: []
  },
  connectorTypes: {
    type: [String],
    default: []
  },
  specifications: {
    type: Map,
    of: mongoose.Schema.Types.Mixed,
    default: undefined
  },
  price: {
    type: Number,
    required: true
  },
  discountPrice: {
    type: Number
  },
  description: {
    type: String,
    required: true
  },
  longDescription: {
    type: String
  },
  images: [{
    type: String,
    required: true
  }],
  // Product variations (e.g., storage, color combinations)
  variations: [{
    // Variation attributes (e.g., { storage: '128GB', color: 'Black' })
    attributes: {
      type: Map,
      of: String,
      required: true
    },
    // Stock for this specific variation
    stock: {
      type: Number,
      required: true,
      default: 0
    },
    // Optional price override for this variation (if different from base price)
    price: {
      type: Number
    },
    // Optional discount price override for this variation
    discountPrice: {
      type: Number
    },
    // Optional images specific to this variation
    images: [{
      type: String
    }],
    // SKU for this variation (optional)
    sku: {
      type: String,
      trim: true,
      set: (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : undefined)
    },
    variationKey: {
      type: String,
      trim: true
    },
    barcode: {
      type: String,
      trim: true
    },
    gtin: {
      type: String,
      trim: true
    },
    mpn: {
      type: String,
      trim: true
    },
    isActive: {
      type: Boolean,
      default: true
    }
  }],
  // Legacy color variants (kept for backward compatibility)
  variants: [{
    color: {
      type: String,
      required: true
    },
    images: [{
      type: String,
      required: true
    }],
    stock: {
      type: Number,
      default: 0
    }
  }],
  // Flag to indicate if product has variations
  hasVariations: {
    type: Boolean,
    default: false
  },
  stock: {
    type: Number,
    required: true,
    default: 0
  },
  warrantyPeriod: {
    type: String,
    default: 'No Warranty'
  },
  reviews: [
    {
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      rating: { type: Number, min: 1, max: 5 },
      comment: String,
      date: { type: Date, default: Date.now }
    }
  ],
  createdAt: {
    type: Date,
    default: Date.now
  },
  // Category-specific details
  details: {
    type: mongoose.Schema.Types.Mixed,
    required: true
  },
  kokoPay: {
    type: Boolean,
    default: false
  },
  // New Arrivals feature
  isNewArrival: {
    type: Boolean,
    default: false
  },
  isFeatured: {
    type: Boolean,
    default: false
  },
  newArrivalOrder: {
    type: Number,
    default: 0
  },
  // General display order for product listing
  displayOrder: {
    type: Number,
    default: 0
  }
});

// Pre-save hook to generate slug from product name only when missing (preserves existing URLs)
productSchema.pre('save', async function () {
  if (!this.slug && this.name) {
    let baseSlug = generateSlug(this.name);
    let slug = baseSlug;
    let counter = 1;

    // Check for existing slugs and make unique if necessary
    while (true) {
      const existingQuery = mongoose.model('Product').findOne({
        slug: slug,
        _id: { $ne: this._id }
      });
      const sess = typeof this.$session === 'function' ? this.$session() : null;
      if (sess) existingQuery.session(sess);
      const existingProduct = await existingQuery;

      if (!existingProduct) {
        break;
      }

      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    this.slug = slug;
  }
});

productSchema.index(
  { productCode: 1 },
  { unique: true, partialFilterExpression: { productCode: { $type: 'string', $gt: '' } } }
);
productSchema.index(
  { 'variations.sku': 1 },
  { unique: true, partialFilterExpression: { 'variations.sku': { $type: 'string', $gt: '' } } }
);
productSchema.index({ barcode: 1 }, { sparse: true });
productSchema.index({ 'variations.barcode': 1 }, { sparse: true });
productSchema.index({ status: 1, isActive: 1, displayOrder: 1, createdAt: -1 });
productSchema.index({ mainCategory: 1, subcategory: 1, status: 1, isActive: 1 });
productSchema.index({ brand: 1, status: 1, isActive: 1 });

const Product = mongoose.models.Product || mongoose.model('Product', productSchema);

export default Product;