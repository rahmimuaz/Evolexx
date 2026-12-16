// routes/adminRoutes.js
import { logout } from '../services/sessions.js';
import express from 'express';
import { loginAdmin, registerAdmin, verifyToken, getAdminAnalytics, getAdminGa4Dashboard, getFulfillmentConfig } from '../controllers/adminController.js';
import { getAllUsers, deleteUser } from '../controllers/userController.js';
import { adminProtect, ownerOnly } from '../middleware/authMiddleware.js';

const router = express.Router();

/**
 * @route POST /api/admin/login
 * @desc Authenticate admin and get token
 * @access Public
 */
router.post('/login', loginAdmin);
router.post('/logout', logout('admin'));

/**
 * @route POST /api/admin/register
 * @desc Register a new admin account
 * @access Private/Admin
 */
router.post('/register', adminProtect, ownerOnly, registerAdmin);

/**
 * @route GET /api/admin/verify-token
 * @desc Verify admin token
 * @access Private
 */
router.get('/verify-token', adminProtect, verifyToken);
router.get('/fulfillment-config', adminProtect, getFulfillmentConfig);

/**
 * @route GET /api/admin/analytics
 * @desc Get store operations and GA4 analytics overview (admin only)
 * @access Private
 */
router.get('/analytics', adminProtect, getAdminAnalytics);
router.get('/analytics/ga4', adminProtect, getAdminGa4Dashboard);

/**
 * @route GET /api/admin/users
 * @desc Get all users (admin only)
 * @access Private
 */
router.get('/users', adminProtect, getAllUsers);

/**
 * @route DELETE /api/admin/users/:id
 * @desc Delete a user (admin only)
 * @access Private
 */
router.delete('/users/:id', adminProtect, deleteUser);

// You can add more admin-specific routes here, e.g.:
// router.get('/dashboard-stats', protect, adminMiddleware, getDashboardStats);
// where 'protect' is a middleware to verify JWT and 'adminMiddleware' checks user role.

export default router;
