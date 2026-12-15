import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { getAuthUserId } from '../middleware/auth.js';
import { getAnalytics } from '../services/analyticsService.js';

export function createAnalyticsRouter(sql: DbClient): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const analytics = await getAnalytics(sql, userId);
    res.status(200).json(analytics);
  });

  return router;
}
