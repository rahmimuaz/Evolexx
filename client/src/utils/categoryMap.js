// src/utils/categoryMap.js
// Complete slug-based category mapping for SEO-friendly URLs

// Slug to database category name mapping
export const SLUG_TO_CATEGORY = {
  'electronics': 'Electronics',
  'mobile-accessories': 'Mobile Accessories',
  'pre-owned-devices': 'Pre-owned Devices',
  'other': 'Other',
  // Dynamic Phase 1B category slugs (with legacy DB names for unmigrated fallback)
  'mobile-phones': 'Mobile Phone',
  'smartphones': 'smartphones',
  'charging-power': 'charging-power',
  'wall-chargers': 'wall-chargers',
  'charging-data-cables': 'charging-data-cables',
  'wireless-chargers': 'wireless-chargers',
  'car-chargers': 'car-chargers',
  'audio': 'audio',
  'cases-protection': 'cases-protection',
  'phone-cases': 'phone-cases',
  'wearables': 'wearables',
  'watch-bands-accessories': 'watch-bands-accessories',
  'tech-accessories': 'tech-accessories',
  'hubs-adapters': 'hubs-adapters',
  'mounts-stands': 'mounts-stands',
  // Legacy subcategory mappings (for backward compatibility)
  'preowned-phones': 'Preowned Phones',
  'laptops': 'Laptops',
  'phone-covers': 'Phone Covers',
  'chargers': 'Chargers',
  'headphones': 'Headphones',
  'earbuds': 'Earbuds',
  'smartwatches': 'Smartwatches',
  'tablets': 'Tablets',
  'power-banks': 'Power Banks',
  'speakers': 'Speakers',
  'screen-protectors': 'Screen Protectors',
  'cables': 'Cables',
  'other-accessories': 'Other Accessories',
  'preowned-laptops': 'Preowned Laptops',
  'preowned-tablets': 'Preowned Tablets'
};

// Database category name to slug mapping (reverse lookup)
export const CATEGORY_TO_SLUG = Object.fromEntries(
  Object.entries(SLUG_TO_CATEGORY).map(([slug, category]) => [category, slug])
);

// Display labels for each slug (for page titles, breadcrumbs, etc.)
export const CATEGORY_LABELS = {
  'electronics': 'Electronics',
  'mobile-accessories': 'Mobile Accessories',
  'pre-owned-devices': 'Pre-Owned Devices',
  'other': 'Other Products',
  // Legacy subcategory labels (for backward compatibility)
  'mobile-phones': 'Mobile Phones',
  'smartphones': 'Smartphones',
  'charging-power': 'Charging & Power',
  'wall-chargers': 'Wall Chargers',
  'charging-data-cables': 'Charging & Data Cables',
  'wireless-chargers': 'Wireless Chargers',
  'car-chargers': 'Car Chargers',
  'audio': 'Audio',
  'cases-protection': 'Cases & Protection',
  'phone-cases': 'Phone Cases',
  'wearables': 'Wearables',
  'watch-bands-accessories': 'Watch Bands & Accessories',
  'tech-accessories': 'Tech Accessories',
  'hubs-adapters': 'Hubs & Adapters',
  'mounts-stands': 'Mounts & Stands',
  'preowned-phones': 'Pre-Owned Phones',
  'laptops': 'Laptops',
  'phone-covers': 'Phone Covers',
  'chargers': 'Chargers & Adapters',
  'headphones': 'Headphones',
  'earbuds': 'Earbuds & TWS',
  'smartwatches': 'Smart Watches',
  'tablets': 'Tablets',
  'power-banks': 'Power Banks',
  'speakers': 'Speakers',
  'screen-protectors': 'Screen Protectors',
  'cables': 'Cables & Connectors',
  'other-accessories': 'Other Accessories',
  'preowned-laptops': 'Pre-Owned Laptops',
  'preowned-tablets': 'Pre-Owned Tablets'
};

// Category groups for navigation menus
export const CATEGORY_GROUPS = {
  'phones': {
    label: 'Phones',
    categories: ['mobile-phones', 'preowned-phones']
  },
  'computers': {
    label: 'Computers',
    categories: ['laptops', 'tablets', 'preowned-laptops', 'preowned-tablets']
  },
  'accessories': {
    label: 'Accessories',
    categories: ['mobile-accessories', 'phone-covers', 'chargers', 'headphones', 'earbuds', 'smartwatches', 'screen-protectors', 'cables', 'other-accessories', 'power-banks', 'speakers']
  }
};

// Helper function to get category name from slug
export const getCategoryFromSlug = (slug) => {
  return SLUG_TO_CATEGORY[slug] || null;
};

// Helper function to get slug from category name
export const getSlugFromCategory = (category) => {
  return CATEGORY_TO_SLUG[category] || null;
};

// Helper function to get display label from slug
export const getLabelFromSlug = (slug) => {
  return CATEGORY_LABELS[slug] || slug;
};

// Helper function to generate category URL
export const getCategoryUrl = (slug) => {
  return `/category/${slug}`;
};

// Validate if a slug is valid
export const isValidCategorySlug = (slug) => {
  return slug in SLUG_TO_CATEGORY;
  };
  