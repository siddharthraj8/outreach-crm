import type { NextFunction, Request, Response } from 'express';
import { rateLimitedError } from '../lib/errors.js';

export interface RateLimitOptions {
  windowMs: number;
  maxWrites: number;
}

interface WindowState {
  count: number;
  resetAt: number;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createWriteRateLimitMiddleware(options: RateLimitOptions) {
  const store = new Map<string, WindowState>();

  function pruneExpired(now: number): void {
    if (store.size <= 1000) {
      return;
    }
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  }

  return function writeRateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    if (!WRITE_METHODS.has(req.method)) {
      next();
      return;
    }

    const now = Date.now();
    pruneExpired(now);

    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = store.get(key);
    const active: WindowState =
      existing && existing.resetAt > now
        ? existing
        : { count: 0, resetAt: now + options.windowMs };

    active.count += 1;
    store.set(key, active);

    const remaining = Math.max(0, options.maxWrites - active.count);
    const resetSeconds = Math.ceil((active.resetAt - now) / 1000);

    res.setHeader('ratelimit-limit', String(options.maxWrites));
    res.setHeader('ratelimit-remaining', String(remaining));
    res.setHeader('ratelimit-reset', String(Math.max(1, resetSeconds)));

    if (active.count > options.maxWrites) {
      res.setHeader('retry-after', String(Math.max(1, resetSeconds)));
      next(rateLimitedError('Too many write requests. Please try again shortly.'));
      return;
    }

    next();
  };
}
