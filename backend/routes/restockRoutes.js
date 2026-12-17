import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { adminProtect } from '../middleware/authMiddleware.js';
import { MongoRateStore } from '../services/rateStore.js';
import {
  cancelAdminRestockRequest,
  cancelCustomerRestockRequest,
  createRestockRequest,
  getAdminRestockSummary,
  listAdminRestockRequests,
  retryAdminRestockRequest,
} from '../controllers/restockController.js';

const restockLimit = rateLimit({
  store: new MongoRateStore('restock'),
  keyGenerator: (req) => req.rateLimitIdentity || ipKeyGenerator(req.ip),
  limit: 10,
  windowMs: 15 * 60000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many restock requests. Please try again later.' },
});

const router = express.Router();

router.post('/', restockLimit, createRestockRequest);
router.post('/cancel', restockLimit, cancelCustomerRestockRequest);

router.get('/admin/summary', adminProtect, getAdminRestockSummary);
router.get('/admin', adminProtect, listAdminRestockRequests);
router.patch('/admin/:id/cancel', adminProtect, cancelAdminRestockRequest);
router.post('/admin/:id/retry', adminProtect, retryAdminRestockRequest);

export default router;
