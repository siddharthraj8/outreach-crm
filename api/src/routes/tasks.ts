import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { getAuthUserId } from '../middleware/auth.js';
import { listOpenTasks, updateTaskStatus } from '../services/taskService.js';

export function createTasksRouter(sql: DbClient): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const tasks = await listOpenTasks(sql, userId);
    res.status(200).json({ tasks });
  });

  router.patch('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const task = await updateTaskStatus(sql, userId, req.params.id, req.body);
    res.status(200).json({ task });
  });

  return router;
}
