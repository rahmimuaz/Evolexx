import multer from 'multer';
import { mediaStorage } from '../services/media.js';
export default multer({ storage: mediaStorage(['mp4', 'webm', 'mov', 'avi'], { folder: 'hero-videos', resource_type: 'video' }, 100 * 1024 * 1024), limits: { fileSize: 100 * 1024 * 1024, files: 2, fields: 10 } });
