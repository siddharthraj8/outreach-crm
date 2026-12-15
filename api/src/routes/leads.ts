import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { getAuthUserId } from '../middleware/auth.js';
import { createLead, getLeadById, listLeads, updateLead } from '../services/leadService.js';

export function createLeadsRouter(sql: DbClient): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const result = await listLeads(sql, userId, req.query);
    res.status(200).json(result);
  });

  router.post('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const lead = await createLead(sql, userId, req.body);
    res.status(201).json({ lead });
  });

  router.get('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const lead = await getLeadById(sql, userId, req.params.id);
    res.status(200).json({ lead });
  });

  router.patch('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const lead = await updateLead(sql, userId, req.params.id, req.body);
    res.status(200).json({ lead });
  });

  return router;
}
