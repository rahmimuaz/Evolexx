import express from 'express';
import { getMetaCatalogFeedPayload } from '../services/metaCatalogFeed.js';

const router = express.Router();

export function createMetaCatalogFeedHandler({ getFeed = getMetaCatalogFeedPayload, logger = console } = {}) {
  return async (req, res) => {
    try {
      const result = await getFeed();
      const cacheHeaders = {
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=60',
        ETag: result.etag,
        'X-Content-Type-Options': 'nosniff',
      };

      const ifNoneMatch = req.headers['if-none-match'];
      if (typeof ifNoneMatch === 'string' && ifNoneMatch.split(',').map(s => s.trim()).includes(result.etag)) {
        res.set(cacheHeaders);
        return res.status(304).end();
      }

      res.set({
        ...cacheHeaders,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'inline; filename="meta-catalog.csv"',
      });
      return res.status(200).send(result.csv);
    } catch (error) {
      logger?.error?.('Meta catalog feed error:', error?.name || 'Error');
      res.set({
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.status(503).send('Product feed temporarily unavailable.');
    }
  };
}

router.get('/meta-catalog.csv', createMetaCatalogFeedHandler());

export default router;
