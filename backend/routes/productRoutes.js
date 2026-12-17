import express from 'express';
import upload from '../middleware/upload.js';
import {
  getProducts,
  getProduct,
  getProductBySlug,
  getAdminProducts,
  getAdminProductById,
  exportAdminProductsCsv,
  bulkUpdateProductStatus,
  createProduct,
  updateProduct,
  quickUpdateProductPrice,
  adjustProductStock,
  updateProductStatus,
  updateProductFeatured,
  updateVariationVisibility,
  deleteProduct,
  getProductsByCategory,
  addReview,
  getReviews,
  getLowStockProducts,
  getOutOfStockProducts,
  searchProducts,
  getNewArrivals,
  toggleNewArrival,
  updateNewArrivalsOrder,
  updateProductsOrder,
  getProductsSorted
} from '../controllers/productController.js';
import { generateSitemap } from '../controllers/sitemapController.js';
import {
  getInventoryHistoryAll,
  getProductInventoryHistory,
  getVariationInventoryHistory,
  getPriceHistoryAll,
  getProductPriceHistory,
} from '../controllers/productHistoryController.js';

import { protect, adminProtect } from '../middleware/authMiddleware.js';

const router = express.Router();

// ============== STATIC ROUTES (must come before dynamic :id routes) ==============

// Create a new product with image upload (Cloudinary)
// Using upload.any() to handle both main product images and variation images
router.post('/', adminProtect, upload.any(), createProduct);

// Get all products
router.get('/', getProducts);

// Sitemap generation
router.get('/sitemap.xml', generateSitemap);

// Product search (by name)
router.get('/search', searchProducts);

// Get products sorted by display order
router.get('/sorted', getProductsSorted);

// Update products display order (admin)
router.put('/order', adminProtect, updateProductsOrder);

// Get products by category
router.get('/category/:category', getProductsByCategory);

// Get a single product by slug (SEO-friendly URL)
router.get('/p/:slug', getProductBySlug);

// Admin routes
router.get('/admin/list', adminProtect, getAdminProducts);
router.get('/admin/export', adminProtect, exportAdminProductsCsv);
router.patch('/admin/bulk-status', adminProtect, bulkUpdateProductStatus);
router.get('/admin/low-stock', adminProtect, getLowStockProducts);
router.get('/admin/out-of-stock', adminProtect, getOutOfStockProducts);
router.get('/admin/inventory-history', adminProtect, getInventoryHistoryAll);
router.get('/admin/price-history', adminProtect, getPriceHistoryAll);
router.get('/admin/:id/inventory-history', adminProtect, getProductInventoryHistory);
router.get('/admin/:id/variations/:variationId/inventory-history', adminProtect, getVariationInventoryHistory);
router.get('/admin/:id/price-history', adminProtect, getProductPriceHistory);
router.get('/admin/:id', adminProtect, getAdminProductById);

// ============== NEW ARRIVALS ROUTES ==============
// Get all new arrival products (public)
router.get('/new-arrivals', getNewArrivals);
// Update new arrivals order (admin)
router.put('/new-arrivals/order', adminProtect, updateNewArrivalsOrder);

// ============== DYNAMIC :id ROUTES ==============

// Get a single product by ID (legacy support)
router.get('/:id', getProduct);

// Update a product (with optional image upload)
router.put('/:id', adminProtect, upload.any(), updateProduct);

// Admin quick price edit, explicit stock adjustment, and visibility status lifecycle
router.patch('/:id/price', adminProtect, quickUpdateProductPrice);
router.patch('/:id/stock', adminProtect, adjustProductStock);
router.patch('/:id/status', adminProtect, updateProductStatus);
router.patch('/:id/featured', adminProtect, updateProductFeatured);
router.patch('/:id/variations/:variationId/status', adminProtect, updateVariationVisibility);

// Archive a product while preserving historical records and images
router.delete('/:id', adminProtect, deleteProduct);

// Toggle product as new arrival (admin)
router.patch('/:id/toggle-new-arrival', adminProtect, toggleNewArrival);

// Add a review to a product (by ID)
router.post('/:id/reviews', protect, addReview);

// Get all reviews for a product (by ID)
router.get('/:id/reviews', getReviews);

export default router;

