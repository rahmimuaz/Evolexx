import mongoose from 'mongoose';

const specTemplateSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ['text', 'number', 'select', 'boolean', 'multiselect'],
      default: 'text',
    },
    options: [{ type: String, trim: true }],
    filterable: { type: Boolean, default: true },
    required: { type: Boolean, default: false },
    unit: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function normalizeCategorySlug(value = '') {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const categorySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      validate: {
        validator: (v) => SLUG_RE.test(v),
        message: 'Category slug must contain lowercase letters, numbers, and hyphens only.',
      },
    },
    parent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      default: null,
      index: true,
    },
    level: {
      type: Number,
      enum: [0, 1],
      default: 0,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000,
    },
    image: {
      type: String,
      trim: true,
      default: '',
    },
    icon: {
      type: String,
      trim: true,
      default: '',
    },
    displayOrder: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    googleProductCategory: {
      type: String,
      trim: true,
      default: '',
    },
    specTemplates: {
      type: [specTemplateSchema],
      default: [],
    },
    variationAttributes: {
      type: [String],
      default: [],
    },
    legacyAliases: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

categorySchema.index({ parent: 1, displayOrder: 1, name: 1 });
categorySchema.index({ isActive: 1, archivedAt: 1, level: 1, displayOrder: 1 });
categorySchema.index({ legacyAliases: 1 }, { sparse: true });

const Category = mongoose.models.Category || mongoose.model('Category', categorySchema);

export default Category;
