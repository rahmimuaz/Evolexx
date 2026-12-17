import express from 'express';
import {
  createLocalSale,
  getLocalSaleIdempotencyStatus,
  getLocalSales,
  getLocalSaleById,
  rotateInvoiceLink,
  voidLocalSale,
  resolveLocalSaleRestock,
  recordLocalSaleRefund,
  deleteLocalSale
} from '../controllers/localSaleController.js';
import { adminProtect } from '../middleware/authMiddleware.js';

const router = express.Router();

// Admin idempotency recovery route (must come before :id)
router.get('/idempotency/:key', adminProtect, getLocalSaleIdempotencyStatus);

// Public route for viewing invoice via authorized QR token
router.get('/:id', getLocalSaleById);

// Admin POS routes
router.post('/', adminProtect, createLocalSale);
router.get('/', adminProtect, getLocalSales);
router.post('/:id/share', adminProtect, rotateInvoiceLink);
router.post('/:id/void', adminProtect, voidLocalSale);
router.patch('/:id/restock', adminProtect, resolveLocalSaleRestock);
router.patch('/:id/refund', adminProtect, recordLocalSaleRefund);
router.delete('/:id', adminProtect, deleteLocalSale);

export default router;
