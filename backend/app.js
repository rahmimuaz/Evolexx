import 'dotenv/config';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { proxyIdentity } from './middleware/proxyIdentity.js';
import { createApiDiagnostics } from './middleware/apiDiagnostics.js';
import { allowedOrigins, originGuard, apiLimit, authLimit, uploadLimit, orderLimit, rejectOperators } from './middleware/security.js';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import orderRoutes from './routes/orderRoutes.js';
import userRoutes from './routes/userRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import productRoutes from './routes/productRoutes.js';
import toBeShippedRoutes from './routes/toBeShippedRoutes.js'; // <--- NEW: Import the ToBeShipped routes
import settingsRoutes from './routes/settingsRoutes.js'; // Import settings routes
import localSaleRoutes from './routes/localSaleRoutes.js';
import returnRoutes from './routes/returnRoutes.js'; // Import local sales routes
import feedRoutes from './routes/feedRoutes.js';
import restockRoutes from './routes/restockRoutes.js';
import categoryRoutes from './routes/categoryRoutes.js';
import { generateSitemap } from './controllers/sitemapController.js';


dotenv.config();

const app = express();

if (process.env.NODE_ENV === 'production' && !process.env.ALLOWED_ORIGINS) throw new Error('ALLOWED_ORIGINS is required in production.');
app.disable('x-powered-by');
if (process.env.REQUIRE_SIGNED_PROXY === 'true' && (!process.env.EDGE_PROXY_SECRET || process.env.EDGE_PROXY_SECRET.length < 32)) throw new Error('A strong EDGE_PROXY_SECRET is required.');
app.set('trust proxy', false);
app.use(helmet());
app.use(cors({ origin: (origin, done) => done(null, !origin || allowedOrigins().includes(origin)), credentials: true }));
app.use(cookieParser());
app.use('/api', createApiDiagnostics(), proxyIdentity, apiLimit, originGuard);
app.use('/api/users/login', authLimit);
app.use('/api/users/google-login', authLimit);
app.use('/api/users/verify-email', authLimit);
app.use('/api/admin/login', authLimit);
app.post('/api/users', authLimit);
app.use('/api/upload', uploadLimit);
app.post('/api/orders', orderLimit);
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(rejectOperators);
app.use('/uploads', express.static('uploads'));

// Never allow shared caches to retain authenticated or tokenized API responses.
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

app.get('/sitemap.xml', generateSitemap);

app.use('/api/products', productRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/users', userRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/tobeshipped', toBeShippedRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/local-sales', localSaleRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/feeds', feedRoutes);
app.use('/api/restock-requests', restockRoutes);
app.use('/api/categories', categoryRoutes);




app.use((err, req, res, next) => {
  console.error('Request failed:', err.name, err.code || '');

  if (err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ message: 'File too large. Maximum size is 5MB.' });
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ message: 'Too many files. Maximum is 5 files.' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ message: 'Unexpected file field.' });
    }
    return res.status(400).json({ message: 'File upload error: ' + err.message });
  }

  if (err.name === 'ValidationError') {
    return res.status(400).json({ message: 'Validation error: ' + err.message });
  }

  if (err.message && err.message.includes('Only image and PDF files are allowed')) {
    return res.status(400).json({ message: err.message });
  }

  if (err.name === 'CastError') return res.status(400).json({ message: 'Invalid identifier.' });
  if (err.code === 11000) return res.status(409).json({ message: 'A matching record already exists.' });
  const status = err.statusCode || (res.statusCode >= 400 ? res.statusCode : 500);
  res.status(status).json({
    message: status < 500 ? err.message : 'Something went wrong!',
    ...(process.env.NODE_ENV === 'development' && { error: err.message }),
  });
});

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

export default app;
