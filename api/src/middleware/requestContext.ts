import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { Logger } from '../lib/logger.js';

const requestIds = new WeakMap<Request, string>();

export function getRequestId(req: Request, res: Response): string {
  const existing = requestIds.get(req);
  if (existing) {
    return existing;
  }
  const generated = randomUUID();
  requestIds.set(req, generated);
  res.setHeader('x-request-id', generated);
  return generated;
}

export function createRequestContextMiddleware(logger: Logger) {
  return function requestContextMiddleware(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    const incomingId = req.header('x-request-id')?.trim();
    const requestId = incomingId && incomingId.length > 0 ? incomingId : randomUUID();

    requestIds.set(req, requestId);
    res.setHeader('x-request-id', requestId);

    const startedAt = performance.now();

    res.on('finish', () => {
      const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
      logger.info('http_request', {
        requestId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs,
      });
    });

    next();
  };
}
