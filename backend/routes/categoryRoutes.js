import express from 'express';
import { adminProtect } from '../middleware/authMiddleware.js';
import {
  createAdminCategory,
  deleteAdminCategory,
  getPublicCategories,
  getPublicCategoryBySlug,
  listAdminCategories,
  reorderAdminCategories,
  updateAdminCategory,
  updateAdminCategoryStatus,
} from '../controllers/categoryController.js';

const router = express.Router();

// Protected admin routes
router.get('/admin', adminProtect, listAdminCategories);
router.post('/admin', adminProtect, createAdminCategory);
router.patch('/admin/reorder', adminProtect, reorderAdminCategories);
router.put('/admin/:id', adminProtect, updateAdminCategory);
router.patch('/admin/:id/status', adminProtect, updateAdminCategoryStatus);
router.delete('/admin/:id', adminProtect, deleteAdminCategory);

// Public read routes
router.get('/', getPublicCategories);
router.get('/:slug', getPublicCategoryBySlug);

export default router;
