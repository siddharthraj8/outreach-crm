import { Hono } from 'hono';
import type { DbClient } from '../db/client.js';
import type { AppVariables } from '../middleware/requestContext.js';

export function createHealthRoute(sql: DbClient) {
  const route = new Hono<{ Variables: AppVariables }>();

  route.get('/', async (c) => {
    await sql`SELECT 1`;
    return c.json({ status: 'ok' }, 200);
  });

  return route;
}
