import { fileTypeFromBuffer } from 'file-type';
import cloudinary from '../config/cloudinary.js';
import { badRequest } from '../utils/productSelection.js';
export const imageFormats = ['jpg', 'png', 'webp', 'gif'];
export async function uploadBuffer(buffer, formats, options) {
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !formats.includes(detected.ext)) throw badRequest('Unsupported file contents.');
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => error ? reject(error) : resolve(result));
    stream.end(buffer);
  });
}
// Multer calls this only after route authentication. Bound memory before Cloudinary upload.
export function mediaStorage(formats, options, maxBytes) {
  return {
    _handleFile(req, file, done) {
      const chunks = []; let size = 0; let limited = false;
      file.stream.on('limit', () => { limited = true; });
      file.stream.on('data', chunk => { size += chunk.length; if (size <= maxBytes) chunks.push(chunk); else limited = true; });
      file.stream.on('error', done);
      file.stream.on('end', async () => {
        if (limited) return done(badRequest('File too large.'));
        try {
          const result = await uploadBuffer(Buffer.concat(chunks), formats, options);
          done(null, { path: result.secure_url, filename: result.public_id, size });
        } catch (error) { done(error); }
      });
    },
    _removeFile(req, file, done) {
      cloudinary.uploader.destroy(file.filename, { resource_type: options.resource_type, type: options.type || 'upload' }).then(() => done(null), done);
    },
  };
}
