import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { getAuthUserId } from '../middleware/auth.js';
import { getUserSettings, updateUserSettings } from '../services/settingsService.js';

export function createSettingsRouter(sql: DbClient): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const settings = await getUserSettings(sql, userId);
    res.status(200).json(settings);
  });

  router.patch('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const settings = await updateUserSettings(sql, userId, req.body);
    res.status(200).json(settings);
  });

  return router;
}
