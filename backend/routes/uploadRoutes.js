import express from 'express';
import { uploadBankTransferProof, downloadProof } from '../controllers/uploadController.js';
import { protect, adminProtect } from '../middleware/authMiddleware.js';

const router = express.Router();

// Upload bank transfer proof
router.post('/bank-transfer-proof', protect, uploadBankTransferProof);

router.get('/admin/bank-transfer-proof/:id', adminProtect, (req, res, next) => { req.userType = 'admin'; next(); }, downloadProof);
router.get('/bank-transfer-proof/:id', protect, downloadProof);
export default router; 