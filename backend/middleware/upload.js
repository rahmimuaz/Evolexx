import multer from 'multer';
import { imageFormats, mediaStorage } from '../services/media.js';
export default multer({ storage: mediaStorage(imageFormats, { folder: 'products', resource_type: 'image', transformation: [{ width: 800, height: 800, crop: 'limit' }] }, 5 * 1024 * 1024), limits: { fileSize: 5 * 1024 * 1024, files: 30, fields: 100, fieldSize: 100 * 1024 } });
