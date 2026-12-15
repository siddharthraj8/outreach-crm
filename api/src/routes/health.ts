import { Router } from 'express';
import type { DbClient } from '../db/client.js';

export function createHealthRouter(sql: DbClient): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    await sql`SELECT 1`;
    res.status(200).json({ status: 'ok' });
  });

  return router;
}
