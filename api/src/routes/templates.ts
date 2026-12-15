import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { getAuthUserId } from '../middleware/auth.js';
import {
  createTemplate,
  deleteTemplate,
  getTemplateById,
  listTemplates,
  previewTemplate,
  updateTemplate,
} from '../services/templateService.js';

export function createTemplatesRouter(sql: DbClient): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const templates = await listTemplates(sql, userId);
    res.status(200).json({ templates });
  });

  router.post('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const template = await createTemplate(sql, userId, req.body);
    res.status(201).json({ template });
  });

  router.get('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const template = await getTemplateById(sql, userId, req.params.id);
    res.status(200).json({ template });
  });

  router.patch('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const template = await updateTemplate(sql, userId, req.params.id, req.body);
    res.status(200).json({ template });
  });

  router.delete('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const result = await deleteTemplate(sql, userId, req.params.id);
    res.status(200).json(result);
  });

  router.post('/:id/preview', async (req, res) => {
    const userId = getAuthUserId(req);
    const preview = await previewTemplate(sql, userId, req.params.id, req.body);
    res.status(200).json(preview);
  });

  return router;
}
