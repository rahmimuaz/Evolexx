import mongoose from 'mongoose';
import Category, { normalizeCategorySlug } from '../models/Category.js';
import Product from '../models/Product.js';
import { PUBLIC_PRODUCT_QUERY } from '../utils/productSelection.js';
import { invalidateMetaCatalogFeedCache } from '../services/metaCatalogFeed.js';

const ALLOWED_SPEC_TYPES = new Set(['text', 'number', 'select', 'boolean', 'multiselect']);

function sanitizeSpecTemplates(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    if (!key || !label || seen.has(key)) continue;
    seen.add(key);
    const type = ALLOWED_SPEC_TYPES.has(item.type) ? item.type : 'text';
    const options = Array.isArray(item.options)
      ? item.options.map((o) => String(o || '').trim()).filter(Boolean)
      : [];
    out.push({
      key,
      label,
      type,
      options,
      filterable: item.filterable !== false,
      required: Boolean(item.required),
      unit: typeof item.unit === 'string' ? item.unit.trim() : '',
    });
  }
  return out;
}

function sanitizeStringArray(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((v) => String(v || '').trim()).filter(Boolean))];
}

// Public: GET /api/categories
// Excludes empty future categories by default unless includeEmpty=true.
export const getPublicCategories = async (req, res) => {
  try {
    const includeEmpty = req.query.includeEmpty === 'true';
    const flat = req.query.flat === 'true';

    const categories = await Category.find({
      isActive: true,
      $or: [{ archivedAt: null }, { archivedAt: { $exists: false } }],
    })
      .sort({ level: 1, displayOrder: 1, name: 1 })
      .lean();

    const [mainCounts, subCounts] = await Promise.all([
      Product.aggregate([
        { $match: { ...PUBLIC_PRODUCT_QUERY, mainCategory: { $ne: null } } },
        { $group: { _id: '$mainCategory', count: { $sum: 1 } } },
      ]),
      Product.aggregate([
        { $match: { ...PUBLIC_PRODUCT_QUERY, subcategory: { $ne: null } } },
        { $group: { _id: '$subcategory', count: { $sum: 1 } } },
      ]),
    ]);

    const countMap = new Map();
    for (const row of mainCounts) {
      if (row?._id) countMap.set(String(row._id), (countMap.get(String(row._id)) || 0) + row.count);
    }
    for (const row of subCounts) {
      if (row?._id) countMap.set(String(row._id), (countMap.get(String(row._id)) || 0) + row.count);
    }

    const enriched = categories.map((cat) => ({
      ...cat,
      productCount: countMap.get(String(cat._id)) || 0,
    }));

    const visible = includeEmpty
      ? enriched
      : enriched.filter((cat) => {
          if (cat.productCount > 0) return true;
          if (cat.level === 0) {
            return enriched.some(
              (child) =>
                child.parent &&
                String(child.parent) === String(cat._id) &&
                child.productCount > 0
            );
          }
          return false;
        });

    if (flat) {
      return res.status(200).json(visible);
    }

    const childrenByParent = new Map();
    for (const cat of visible) {
      if (cat.parent) {
        const pid = String(cat.parent);
        if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
        childrenByParent.get(pid).push(cat);
      }
    }

    const tree = visible
      .filter((cat) => !cat.parent)
      .map((main) => ({
        ...main,
        subcategories: childrenByParent.get(String(main._id)) || [],
      }));

    return res.status(200).json(tree);
  } catch (err) {
    return res.status(500).json({ message: 'Failed to load categories.' });
  }
};

// Public: GET /api/categories/:slug
export const getPublicCategoryBySlug = async (req, res) => {
  try {
    const rawSlug = String(req.params.slug || '').trim().toLowerCase();
    if (!rawSlug) {
      return res.status(400).json({ message: 'Category slug is required.' });
    }

    const category = await Category.findOne({
      isActive: true,
      $or: [{ archivedAt: null }, { archivedAt: { $exists: false } }],
      $and: [
        {
          $or: [{ slug: rawSlug }, { legacyAliases: rawSlug }],
        },
      ],
    }).lean();

    if (!category) {
      return res.status(404).json({ message: 'Category not found.' });
    }

    const subcategories = await Category.find({
      parent: category._id,
      isActive: true,
      $or: [{ archivedAt: null }, { archivedAt: { $exists: false } }],
    })
      .sort({ displayOrder: 1, name: 1 })
      .lean();

    const productMatch = {
      ...PUBLIC_PRODUCT_QUERY,
      $or: [{ mainCategory: category._id }, { subcategory: category._id }],
    };

    const matchingProducts = await Product.find(productMatch)
      .select('brand details.brand compatibility connectorTypes specifications price discountPrice')
      .lean();

    const brands = new Set();
    const compatibility = new Set();
    const connectorTypes = new Set();
    let minPrice = null;
    let maxPrice = null;

    for (const p of matchingProducts) {
      const b = p.brand || p.details?.brand;
      if (b) brands.add(String(b).trim());
      for (const c of p.compatibility || []) compatibility.add(c);
      for (const ct of p.connectorTypes || []) connectorTypes.add(ct);
      const eff = Number(p.discountPrice || p.price);
      if (Number.isFinite(eff)) {
        minPrice = minPrice === null ? eff : Math.min(minPrice, eff);
        maxPrice = maxPrice === null ? eff : Math.max(maxPrice, eff);
      }
    }

    return res.status(200).json({
      ...category,
      subcategories,
      facets: {
        brands: [...brands].sort(),
        compatibility: [...compatibility].sort(),
        connectorTypes: [...connectorTypes].sort(),
        priceRange: { min: minPrice ?? 0, max: maxPrice ?? 0 },
      },
    });
  } catch {
    return res.status(500).json({ message: 'Failed to load category.' });
  }
};

// Admin: GET /api/categories/admin
export const listAdminCategories = async (req, res) => {
  try {
    const categories = await Category.find({})
      .sort({ level: 1, displayOrder: 1, name: 1 })
      .lean();

    const [mainCounts, subCounts] = await Promise.all([
      Product.aggregate([
        { $match: { mainCategory: { $ne: null } } },
        { $group: { _id: '$mainCategory', count: { $sum: 1 } } },
      ]),
      Product.aggregate([
        { $match: { subcategory: { $ne: null } } },
        { $group: { _id: '$subcategory', count: { $sum: 1 } } },
      ]),
    ]);

    const countMap = new Map();
    for (const row of [...mainCounts, ...subCounts]) {
      if (row?._id) countMap.set(String(row._id), (countMap.get(String(row._id)) || 0) + row.count);
    }

    const enriched = categories.map((cat) => ({
      ...cat,
      productCount: countMap.get(String(cat._id)) || 0,
    }));

    return res.status(200).json(enriched);
  } catch {
    return res.status(500).json({ message: 'Failed to load admin categories.' });
  }
};

// Admin: POST /api/categories/admin
export const createAdminCategory = async (req, res) => {
  try {
    const {
      name,
      slug: rawSlug,
      parent = null,
      description = '',
      image = '',
      icon = '',
      displayOrder = 0,
      isActive = true,
      googleProductCategory = '',
      specTemplates = [],
      variationAttributes = [],
      legacyAliases = [],
    } = req.body || {};

    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) {
      return res.status(400).json({ message: 'Category name is required.' });
    }

    const slug = normalizeCategorySlug(rawSlug || cleanName);
    if (!slug) {
      return res.status(400).json({ message: 'A valid category slug is required.' });
    }

    const cleanAliases = sanitizeStringArray(legacyAliases).map((a) => a.toLowerCase());
    const existingSlug = await Category.findOne({
      $or: [
        { slug },
        { legacyAliases: slug },
        ...(cleanAliases.length > 0 ? [{ slug: { $in: cleanAliases } }] : []),
      ],
    }).lean();
    if (existingSlug) {
      return res.status(409).json({ message: `Category slug or legacy alias conflicts with '${existingSlug.slug}'.` });
    }

    let parentId = null;
    let level = 0;
    if (parent !== null && parent !== undefined && parent !== '') {
      if (!mongoose.Types.ObjectId.isValid(parent)) {
        return res.status(400).json({ message: 'Invalid parent category ID.' });
      }
      const parentDoc = await Category.findById(parent).lean();
      if (!parentDoc) {
        return res.status(404).json({ message: 'Parent category not found.' });
      }
      if (parentDoc.level !== 0 || parentDoc.parent) {
        return res.status(400).json({ message: 'Subcategories can only be nested under a main category.' });
      }
      if (parentDoc.archivedAt) {
        return res.status(400).json({ message: 'Cannot add a subcategory to an archived category.' });
      }
      parentId = parentDoc._id;
      level = 1;
    }

    const created = await Category.create({
      name: cleanName,
      slug,
      parent: parentId,
      level,
      description: typeof description === 'string' ? description.trim() : '',
      image: typeof image === 'string' ? image.trim() : '',
      icon: typeof icon === 'string' ? icon.trim() : '',
      displayOrder: Number.isFinite(Number(displayOrder)) ? Number(displayOrder) : 0,
      isActive: Boolean(isActive),
      googleProductCategory: typeof googleProductCategory === 'string' ? googleProductCategory.trim() : '',
      specTemplates: sanitizeSpecTemplates(specTemplates),
      variationAttributes: sanitizeStringArray(variationAttributes),
      legacyAliases: sanitizeStringArray(legacyAliases),
    });

    invalidateMetaCatalogFeedCache();
    return res.status(201).json(created);
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ message: 'Category slug already exists.' });
    }
    return res.status(500).json({ message: 'Failed to create category.' });
  }
};

// Admin: PUT /api/categories/admin/:id
export const updateAdminCategory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid category ID.' });
    }

    const existing = await Category.findById(id);
    if (!existing) {
      return res.status(404).json({ message: 'Category not found.' });
    }

    const body = req.body || {};
    if (body.name !== undefined) {
      const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
      if (!cleanName) return res.status(400).json({ message: 'Category name cannot be empty.' });
      existing.name = cleanName;
    }

    if (body.slug !== undefined) {
      const nextSlug = normalizeCategorySlug(body.slug);
      if (!nextSlug) return res.status(400).json({ message: 'Invalid category slug.' });
      const dup = await Category.findOne({
        _id: { $ne: existing._id },
        $or: [{ slug: nextSlug }, { legacyAliases: nextSlug }],
      }).lean();
      if (dup) return res.status(409).json({ message: `Category slug '${nextSlug}' conflicts with an existing category or alias.` });
      existing.slug = nextSlug;
    }

    if (body.parent !== undefined) {
      if (body.parent === null || body.parent === '') {
        existing.parent = null;
        existing.level = 0;
      } else {
        if (!mongoose.Types.ObjectId.isValid(body.parent)) {
          return res.status(400).json({ message: 'Invalid parent category ID.' });
        }
        if (String(body.parent) === String(existing._id)) {
          return res.status(400).json({ message: 'A category cannot be its own parent.' });
        }
        const childCount = await Category.countDocuments({ parent: existing._id });
        if (childCount > 0) {
          return res.status(400).json({ message: 'Cannot convert a main category with subcategories into a subcategory.' });
        }
        const parentDoc = await Category.findById(body.parent).lean();
        if (!parentDoc || parentDoc.level !== 0 || parentDoc.parent) {
          return res.status(400).json({ message: 'Parent must be an existing main category.' });
        }
        existing.parent = parentDoc._id;
        existing.level = 1;
      }
    }

    if (body.description !== undefined) existing.description = String(body.description || '').trim();
    if (body.image !== undefined) existing.image = String(body.image || '').trim();
    if (body.icon !== undefined) existing.icon = String(body.icon || '').trim();
    if (body.displayOrder !== undefined && Number.isFinite(Number(body.displayOrder))) {
      existing.displayOrder = Number(body.displayOrder);
    }
    if (body.isActive !== undefined) existing.isActive = Boolean(body.isActive);
    if (body.googleProductCategory !== undefined) {
      existing.googleProductCategory = String(body.googleProductCategory || '').trim();
    }
    if (body.specTemplates !== undefined) existing.specTemplates = sanitizeSpecTemplates(body.specTemplates);
    if (body.variationAttributes !== undefined) {
      existing.variationAttributes = sanitizeStringArray(body.variationAttributes);
    }
    if (body.legacyAliases !== undefined) existing.legacyAliases = sanitizeStringArray(body.legacyAliases);

    const saved = await existing.save();
    invalidateMetaCatalogFeedCache();
    return res.status(200).json(saved);
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ message: 'Category slug already exists.' });
    }
    return res.status(500).json({ message: 'Failed to update category.' });
  }
};

// Admin: PATCH /api/categories/admin/:id/status
// Never silently deactivates or deletes associated products.
export const updateAdminCategoryStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid category ID.' });
    }

    const { isActive, archived } = req.body || {};
    const update = {};
    if (typeof isActive === 'boolean') update.isActive = isActive;
    if (typeof archived === 'boolean') {
      update.archivedAt = archived ? new Date() : null;
      if (archived) update.isActive = false;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ message: 'Provide isActive or archived boolean.' });
    }

    const updated = await Category.findByIdAndUpdate(
      id,
      { $set: update },
      { returnDocument: 'after' }
    ).lean();

    if (!updated) {
      return res.status(404).json({ message: 'Category not found.' });
    }

    invalidateMetaCatalogFeedCache();
    return res.status(200).json(updated);
  } catch {
    return res.status(500).json({ message: 'Failed to update category status.' });
  }
};

// Admin: PATCH /api/categories/admin/reorder
export const reorderAdminCategories = async (req, res) => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items)) {
      return res.status(400).json({ message: 'items array is required.' });
    }

    const ops = items
      .filter((it) => it && mongoose.Types.ObjectId.isValid(it.id) && Number.isFinite(Number(it.displayOrder)))
      .map((it) => ({
        updateOne: {
          filter: { _id: it.id },
          update: { $set: { displayOrder: Number(it.displayOrder) } },
        },
      }));

    if (ops.length > 0) {
      await Category.bulkWrite(ops);
    }

    return res.status(200).json({ message: 'Categories reordered.', updated: ops.length });
  } catch {
    return res.status(500).json({ message: 'Failed to reorder categories.' });
  }
};

// Admin: DELETE /api/categories/admin/:id
// Blocks destructive deletion when referenced by products or child categories.
export const deleteAdminCategory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid category ID.' });
    }

    const category = await Category.findById(id).lean();
    if (!category) {
      return res.status(404).json({ message: 'Category not found.' });
    }

    const [childCount, productRefCount] = await Promise.all([
      Category.countDocuments({ parent: category._id }),
      Product.countDocuments({
        $or: [{ mainCategory: category._id }, { subcategory: category._id }],
      }),
    ]);

    if (childCount > 0 || productRefCount > 0) {
      return res.status(409).json({
        message: 'Cannot delete a category that has subcategories or referenced products. Archive or deactivate it instead.',
        childCount,
        productRefCount,
      });
    }

    await Category.deleteOne({ _id: category._id });
    invalidateMetaCatalogFeedCache();
    return res.status(200).json({ message: 'Category deleted.' });
  } catch {
    return res.status(500).json({ message: 'Failed to delete category.' });
  }
};
