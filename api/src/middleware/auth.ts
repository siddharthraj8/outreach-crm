import type { NextFunction, Request, Response } from 'express';
import type { DbClient } from '../db/client.js';
import { unauthenticatedError } from '../lib/errors.js';
import { verifyAuthToken } from '../lib/jwt.js';

const authenticatedUserIds = new WeakMap<Request, string>();

export function getAuthUserId(req: Request): string {
  const userId = authenticatedUserIds.get(req);
  if (!userId) {
    throw unauthenticatedError('Authentication required');
  }
  return userId;
}

export function createRequireAuth(sql: DbClient, jwtSecret: string) {
  return async function requireAuth(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    const authHeader = req.header('authorization');
    if (!authHeader) {
      throw unauthenticatedError('Authentication required');
    }

    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (!match?.[1]) {
      throw unauthenticatedError('Invalid authorization header');
    }

    const userId = verifyAuthToken(match[1], jwtSecret);

    const [user] = await sql<{ id: string }[]>`
      SELECT id FROM users WHERE id = ${userId}
    `;
    if (!user) {
      throw unauthenticatedError('Invalid or expired token');
    }

    authenticatedUserIds.set(req, user.id);
    next();
  };
}
