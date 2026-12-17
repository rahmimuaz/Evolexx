import Category from '../models/Category.js';
import Product from '../models/Product.js';

export const APPROVED_CATEGORY_SEED = [
  {
    name: 'Mobile Phones',
    slug: 'mobile-phones',
    displayOrder: 1,
    googleProductCategory: 'Electronics > Communications > Telephony > Mobile Phones',
    legacyAliases: ['Electronics', 'Mobile Phone'],
    subcategories: [
      {
        name: 'Smartphones',
        slug: 'smartphones',
        displayOrder: 1,
        googleProductCategory: 'Electronics > Communications > Telephony > Mobile Phones',
        legacyAliases: ['Mobile Phone', 'Preowned Phones', 'Pre-owned Devices'],
        variationAttributes: ['storage', 'color', 'ram'],
        specTemplates: [
          { key: 'ram', label: 'RAM', type: 'select', options: ['4GB', '6GB', '8GB', '12GB', '16GB'], filterable: true },
          { key: 'screenSize', label: 'Screen Size', type: 'text', filterable: false },
          { key: 'processor', label: 'Processor', type: 'text', filterable: false },
          { key: 'operatingSystem', label: 'Operating System', type: 'select', options: ['iOS', 'Android'], filterable: true },
        ],
      },
    ],
  },
  {
    name: 'Charging & Power',
    slug: 'charging-power',
    displayOrder: 2,
    googleProductCategory: 'Electronics > Electronics Accessories > Power',
    legacyAliases: [],
    subcategories: [
      {
        name: 'Wall Chargers',
        slug: 'wall-chargers',
        displayOrder: 1,
        googleProductCategory: 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers',
        legacyAliases: ['Chargers', 'chargers'],
        variationAttributes: ['wattage', 'color', 'type'],
        specTemplates: [
          { key: 'wattage', label: 'Wattage', type: 'text', filterable: true },
          { key: 'type', label: 'Type', type: 'select', options: ['Wall Charger'], filterable: true },
        ],
      },
      {
        name: 'Power Banks',
        slug: 'power-banks',
        displayOrder: 2,
        googleProductCategory: 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers',
        legacyAliases: ['Power Banks', 'power-banks'],
        variationAttributes: ['capacity', 'color', 'connectors'],
        specTemplates: [
          { key: 'capacity', label: 'Capacity', type: 'text', filterable: true },
          { key: 'maximumOutputPower', label: 'Max Output Power', type: 'text', filterable: true },
          { key: 'includedCable', label: 'Built-in Cable', type: 'text', filterable: true },
        ],
      },
      {
        name: 'Charging & Data Cables',
        slug: 'charging-data-cables',
        displayOrder: 3,
        googleProductCategory: 'Electronics > Electronics Accessories > Cables',
        legacyAliases: ['Cables', 'cables'],
        variationAttributes: ['type', 'length', 'color'],
        specTemplates: [
          { key: 'type', label: 'Connector Type', type: 'text', filterable: true },
          { key: 'length', label: 'Cable Length', type: 'text', filterable: true },
          { key: 'fastCharging', label: 'Fast Charging', type: 'boolean', filterable: true },
        ],
      },
      {
        name: 'Wireless Chargers',
        slug: 'wireless-chargers',
        displayOrder: 4,
        googleProductCategory: 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers',
        legacyAliases: [],
        variationAttributes: ['wattage', 'color'],
        specTemplates: [{ key: 'wattage', label: 'Wattage', type: 'text', filterable: true }],
      },
      {
        name: 'Car Chargers',
        slug: 'car-chargers',
        displayOrder: 5,
        googleProductCategory: 'Electronics > Electronics Accessories > Power > Power Adapters & Chargers',
        legacyAliases: [],
        variationAttributes: ['wattage', 'color'],
        specTemplates: [{ key: 'wattage', label: 'Wattage', type: 'text', filterable: true }],
      },
    ],
  },
  {
    name: 'Audio',
    slug: 'audio',
    displayOrder: 3,
    googleProductCategory: 'Electronics > Audio',
    legacyAliases: [],
    subcategories: [
      {
        name: 'Earbuds',
        slug: 'earbuds',
        displayOrder: 1,
        googleProductCategory: 'Electronics > Audio > Audio Components > Headphones & Headsets > Headphones',
        legacyAliases: ['Earbuds', 'earbuds'],
        variationAttributes: ['color', 'connectivity'],
        specTemplates: [
          { key: 'noiseCancellation', label: 'Noise Cancellation', type: 'select', options: ['Active', 'None'], filterable: true },
          { key: 'waterResistance', label: 'Water Resistance', type: 'text', filterable: true },
          { key: 'connectivity', label: 'Connectivity', type: 'text', filterable: true },
        ],
      },
      {
        name: 'Headphones',
        slug: 'headphones',
        displayOrder: 2,
        googleProductCategory: 'Electronics > Audio > Audio Components > Headphones & Headsets > Headphones',
        legacyAliases: ['Headphones', 'headphones'],
        variationAttributes: ['color', 'connectivity'],
        specTemplates: [
          { key: 'type', label: 'Form Factor', type: 'select', options: ['Over-Ear', 'On-Ear'], filterable: true },
          { key: 'noiseCancellation', label: 'Noise Cancellation', type: 'select', options: ['Active', 'None'], filterable: true },
          { key: 'connectivity', label: 'Connectivity', type: 'text', filterable: true },
        ],
      },
      {
        name: 'Speakers',
        slug: 'speakers',
        displayOrder: 3,
        googleProductCategory: 'Electronics > Audio > Audio Components > Speakers',
        legacyAliases: ['Speakers', 'speakers'],
        variationAttributes: ['color', 'connectivity'],
        specTemplates: [{ key: 'connectivity', label: 'Connectivity', type: 'text', filterable: true }],
      },
    ],
  },
  {
    name: 'Cases & Protection',
    slug: 'cases-protection',
    displayOrder: 4,
    googleProductCategory: 'Electronics > Communications > Telephony > Mobile Phone Accessories',
    legacyAliases: [],
    subcategories: [
      {
        name: 'Phone Cases',
        slug: 'phone-cases',
        displayOrder: 1,
        googleProductCategory: 'Electronics > Communications > Telephony > Mobile Phone Accessories > Mobile Phone Cases',
        legacyAliases: ['Phone Covers', 'phone-covers'],
        variationAttributes: ['compatibility', 'color', 'material'],
        specTemplates: [
          { key: 'material', label: 'Material', type: 'text', filterable: true },
          { key: 'compatibility', label: 'Compatibility', type: 'text', filterable: true },
        ],
      },
      {
        name: 'Screen Protectors',
        slug: 'screen-protectors',
        displayOrder: 2,
        googleProductCategory: 'Electronics > Communications > Telephony > Mobile Phone Accessories',
        legacyAliases: ['Screen Protectors', 'screen-protectors'],
        variationAttributes: ['compatibility', 'material'],
        specTemplates: [{ key: 'compatibility', label: 'Compatibility', type: 'text', filterable: true }],
      },
    ],
  },
  {
    name: 'Wearables',
    slug: 'wearables',
    displayOrder: 5,
    googleProductCategory: 'Electronics > Electronics Accessories > Clocks > Smartwatches',
    legacyAliases: [],
    subcategories: [
      {
        name: 'Smartwatches',
        slug: 'smartwatches',
        displayOrder: 1,
        googleProductCategory: 'Electronics > Electronics Accessories > Clocks > Smartwatches',
        legacyAliases: ['Smartwatches', 'smartwatches'],
        variationAttributes: ['size', 'color'],
        specTemplates: [{ key: 'operatingSystem', label: 'Operating System', type: 'text', filterable: true }],
      },
      {
        name: 'Watch Bands & Accessories',
        slug: 'watch-bands-accessories',
        displayOrder: 2,
        googleProductCategory: 'Electronics > Electronics Accessories > Clocks > Smartwatches',
        legacyAliases: [],
        variationAttributes: ['size', 'color', 'material'],
        specTemplates: [],
      },
    ],
  },
  {
    name: 'Tech Accessories',
    slug: 'tech-accessories',
    displayOrder: 6,
    googleProductCategory: 'Electronics > Electronics Accessories',
    legacyAliases: ['Mobile Accessories', 'mobile-accessories', 'Other', 'other'],
    subcategories: [
      {
        name: 'Hubs & Adapters',
        slug: 'hubs-adapters',
        displayOrder: 1,
        googleProductCategory: 'Electronics > Electronics Accessories',
        legacyAliases: [],
        variationAttributes: ['color'],
        specTemplates: [],
      },
      {
        name: 'Mounts & Stands',
        slug: 'mounts-stands',
        displayOrder: 2,
        googleProductCategory: 'Electronics > Electronics Accessories',
        legacyAliases: [],
        variationAttributes: ['color'],
        specTemplates: [],
      },
      {
        name: 'Other Accessories',
        slug: 'other-accessories',
        displayOrder: 3,
        googleProductCategory: 'Electronics > Electronics Accessories',
        legacyAliases: ['Other Accessories', 'other-accessories'],
        variationAttributes: ['color'],
        specTemplates: [],
      },
    ],
  },
];

export function classifyExistingProduct(product) {
  const name = String(product?.name || '').toLowerCase();
  const details = product?.details || {};
  const type = String(details.type || '').toLowerCase();
  const legacyCat = String(product?.category || '');

  // Approved Q20i data correction: Audio -> Headphones, form factor Over-Ear
  if (name.includes('q20i') || product?.productCode === 'EVX-ANKER-0007') {
    return {
      mainSlug: 'audio',
      subSlug: 'headphones',
      brand: details.brand || 'Anker',
      specOverrides: { type: 'Over-Ear', formFactor: 'Over-Ear' },
      detailTypeCorrection: 'Over-Ear',
      notes: 'Q20i mapped to Audio -> Headphones (Over-Ear)',
    };
  }

  if (legacyCat === 'Electronics' || legacyCat === 'Mobile Phone' || details.operatingSystem === 'iOS' || name.includes('iphone')) {
    return {
      mainSlug: 'mobile-phones',
      subSlug: 'smartphones',
      brand: details.brand || '',
      specOverrides: {
        ...(details.ram ? { ram: details.ram } : {}),
        ...(details.operatingSystem ? { operatingSystem: details.operatingSystem } : {}),
        ...(details.screenSize ? { screenSize: String(details.screenSize).trim() } : {}),
      },
      notes: 'Mapped to Mobile Phones -> Smartphones (condition left unset unless verified)',
    };
  }

  if (legacyCat === 'Power Banks' || details.capacity || details.maximumOutputPower) {
    return {
      mainSlug: 'charging-power',
      subSlug: 'power-banks',
      brand: details.brand || '',
      specOverrides: {
        ...(details.capacity ? { capacity: String(details.capacity).trim() } : {}),
        ...(details.maximumOutputPower ? { maximumOutputPower: String(details.maximumOutputPower).trim() } : {}),
      },
      notes: 'Mapped to Charging & Power -> Power Banks',
    };
  }

  if (legacyCat === 'Chargers' || type.includes('wall charger') || details.wattage) {
    return {
      mainSlug: 'charging-power',
      subSlug: 'wall-chargers',
      brand: details.brand || '',
      specOverrides: {
        ...(details.wattage ? { wattage: String(details.wattage).trim() } : {}),
        ...(details.type ? { type: details.type } : {}),
      },
      notes: 'Mapped to Charging & Power -> Wall Chargers',
    };
  }

  if (legacyCat === 'Cables' || type.includes('lightning') || type.includes('usb-c') || name.includes('cable')) {
    return {
      mainSlug: 'charging-power',
      subSlug: 'charging-data-cables',
      brand: details.brand || '',
      specOverrides: {
        ...(details.type ? { type: details.type } : {}),
        ...(details.length ? { length: details.length } : {}),
        ...(details.fastCharging !== undefined ? { fastCharging: Boolean(details.fastCharging) } : {}),
      },
      notes: 'Mapped to Charging & Power -> Charging & Data Cables',
    };
  }

  if (legacyCat === 'Headphones' || type.includes('over-ear')) {
    return {
      mainSlug: 'audio',
      subSlug: 'headphones',
      brand: details.brand || '',
      specOverrides: {
        type: 'Over-Ear',
        ...(details.noiseCancellation ? { noiseCancellation: details.noiseCancellation } : {}),
        ...(details.connectivity ? { connectivity: details.connectivity } : {}),
      },
      notes: 'Mapped to Audio -> Headphones',
    };
  }

  if (legacyCat === 'Earbuds' || type.includes('true wireless') || details.noiseCancellation) {
    return {
      mainSlug: 'audio',
      subSlug: 'earbuds',
      brand: details.brand || '',
      specOverrides: {
        ...(details.noiseCancellation ? { noiseCancellation: details.noiseCancellation } : {}),
        ...(details.waterResistance ? { waterResistance: details.waterResistance } : {}),
        ...(details.connectivity ? { connectivity: details.connectivity } : {}),
      },
      notes: 'Mapped to Audio -> Earbuds',
    };
  }

  return {
    mainSlug: 'tech-accessories',
    subSlug: 'other-accessories',
    brand: details.brand || '',
    specOverrides: {},
    notes: 'Fallback to Tech Accessories -> Other Accessories',
  };
}

export async function runCategoryMigration({
  CategoryModel = Category,
  ProductModel = Product,
  dryRun = true,
} = {}) {
  const categoryIdsBySlug = new Map();
  const seededCategories = [];

  for (const main of APPROVED_CATEGORY_SEED) {
    let mainDoc = await CategoryModel.findOne({ slug: main.slug }).lean();
    if (!mainDoc && !dryRun) {
      mainDoc = await CategoryModel.create({
        name: main.name,
        slug: main.slug,
        parent: null,
        level: 0,
        displayOrder: main.displayOrder,
        isActive: true,
        googleProductCategory: main.googleProductCategory,
        legacyAliases: main.legacyAliases,
      });
    }
    const mainId = mainDoc?._id || `dry:${main.slug}`;
    categoryIdsBySlug.set(main.slug, mainId);
    seededCategories.push({ slug: main.slug, name: main.name, level: 0, exists: Boolean(mainDoc) });

    for (const sub of main.subcategories) {
      let subDoc = await CategoryModel.findOne({ slug: sub.slug }).lean();
      if (!subDoc && !dryRun) {
        subDoc = await CategoryModel.create({
          name: sub.name,
          slug: sub.slug,
          parent: mainId,
          level: 1,
          displayOrder: sub.displayOrder,
          isActive: true,
          googleProductCategory: sub.googleProductCategory,
          legacyAliases: sub.legacyAliases,
          variationAttributes: sub.variationAttributes || [],
          specTemplates: sub.specTemplates || [],
        });
      }
      categoryIdsBySlug.set(sub.slug, subDoc?._id || `dry:${sub.slug}`);
      seededCategories.push({ slug: sub.slug, name: sub.name, level: 1, parentSlug: main.slug, exists: Boolean(subDoc) });
    }
  }

  const products = await ProductModel.find({})
    .select('_id name productCode category mainCategory subcategory brand details specifications')
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  const plannedProducts = [];
  let updatedProducts = 0;

  for (const p of products) {
    const plan = classifyExistingProduct(p);
    const mainId = categoryIdsBySlug.get(plan.mainSlug);
    const subId = categoryIdsBySlug.get(plan.subSlug);

    const needsMain = !p.mainCategory || String(p.mainCategory) !== String(mainId);
    const needsSub = !p.subcategory || String(p.subcategory) !== String(subId);
    const needsBrand = Boolean(plan.brand) && p.brand !== plan.brand;
    const needsTypeFix = Boolean(plan.detailTypeCorrection && p.details?.type !== plan.detailTypeCorrection);

    if (!needsMain && !needsSub && !needsBrand && !needsTypeFix) {
      continue;
    }

    plannedProducts.push({
      _id: String(p._id),
      productCode: p.productCode || '',
      name: p.name,
      mainSlug: plan.mainSlug,
      subSlug: plan.subSlug,
      brand: plan.brand,
      detailTypeCorrection: plan.detailTypeCorrection || null,
      notes: plan.notes,
    });

    if (!dryRun) {
      const setOps = {
        mainCategory: mainId,
        subcategory: subId,
        ...(plan.brand ? { brand: plan.brand } : {}),
        ...(Object.keys(plan.specOverrides).length > 0 ? { specifications: plan.specOverrides } : {}),
        ...(plan.detailTypeCorrection ? { 'details.type': plan.detailTypeCorrection } : {}),
      };
      const res = await ProductModel.updateOne({ _id: p._id }, { $set: setOps });
      if (res?.modifiedCount === 1) updatedProducts += 1;
    }
  }

  return {
    dryRun: Boolean(dryRun),
    categoryCount: seededCategories.length,
    scannedProducts: products.length,
    plannedProductCount: plannedProducts.length,
    updatedProducts,
    seededCategories,
    plannedProducts,
  };
}
