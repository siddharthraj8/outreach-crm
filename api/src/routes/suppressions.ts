import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { validationError } from '../lib/errors.js';
import { getAuthUserId } from '../middleware/auth.js';
import {
  addSuppression,
  listSuppressions,
  removeSuppression,
} from '../services/suppressionService.js';

const deleteBodySchema = z
  .object({
    email: z.string().min(1),
  })
  .strict();

export function createSuppressionsRouter(sql: DbClient): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const suppressions = await listSuppressions(sql, userId);
    res.status(200).json({ suppressions });
  });

  router.post('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const suppression = await addSuppression(sql, userId, req.body);
    res.status(201).json({ suppression });
  });

  router.delete('/:email', async (req, res) => {
    const userId = getAuthUserId(req);
    const emailParam = req.params.email;
    if (!emailParam) {
      throw validationError('Email parameter is required');
    }
    const result = await removeSuppression(sql, userId, emailParam);
    res.status(200).json(result);
  });

  router.delete('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const queryEmail = typeof req.query.email === 'string' ? req.query.email : undefined;
    const rawEmail = queryEmail ?? deleteBodySchema.parse(req.body).email;
    const result = await removeSuppression(sql, userId, rawEmail);
    res.status(200).json(result);
  });

  return router;
}
