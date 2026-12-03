import multer from 'multer';
import asyncHandler from 'express-async-handler';
import cloudinary from '../config/cloudinary.js';
import PaymentProof from '../models/PaymentProof.js';
import { imageFormats, uploadBuffer } from '../services/media.js';
import { badRequest } from '../utils/productSelection.js';
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 } });
export const uploadBankTransferProof = [
  (req, res, next) => req.userType !== 'user' ? res.status(403).json({ message: 'Customer account required.' }) : next(),
  upload.single('proof'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Please select a receipt.');
    const result = await uploadBuffer(req.file.buffer, [...imageFormats, 'pdf'], { folder: 'bank-transfer-proofs-private', type: 'authenticated', resource_type: 'image' });
    let proof;
    try { proof = await PaymentProof.create({ owner: req.user._id, publicId: result.public_id, resourceType: result.resource_type, format: result.format }); }
    catch (error) { await cloudinary.uploader.destroy(result.public_id, { type: 'authenticated', resource_type: result.resource_type }); throw error; }
    res.status(201).json({ fileUrl: String(proof._id), proofId: String(proof._id), fileName: req.file.originalname });
  }),
];
export const downloadProof = asyncHandler(async (req, res) => {
  const proof = await PaymentProof.findById(req.params.id);
  if (!proof || (req.userType !== 'admin' && String(proof.owner) !== String(req.user._id))) return res.status(404).json({ message: 'Receipt not found.' });
  const url = cloudinary.utils.private_download_url(proof.publicId, proof.format, { resource_type: proof.resourceType, type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 60, attachment: true });
  res.set('Cache-Control', 'no-store').redirect(url);
});
