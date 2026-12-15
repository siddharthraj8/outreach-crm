import { Router } from 'express';
import type { DbClient } from '../db/client.js';
import { loginUser, registerUser, type AuthConfig } from '../services/authService.js';

export function createAuthRouter(sql: DbClient, authConfig: AuthConfig): Router {
  const router = Router();

  router.post('/register', async (req, res) => {
    const result = await registerUser(sql, authConfig, req.body);
    res.status(201).json(result);
  });

  router.post('/login', async (req, res) => {
    const result = await loginUser(sql, authConfig, req.body);
    res.status(200).json(result);
  });

  return router;
}
