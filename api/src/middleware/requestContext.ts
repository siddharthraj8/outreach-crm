import type { Context, Next } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Logger } from '../lib/logger.js';

export interface AppVariables {
  requestId: string;
}

export function createRequestContextMiddleware(logger: Logger) {
  return async function requestContextMiddleware(
    c: Context<{ Variables: AppVariables }>,
    next: Next,
  ): Promise<void> {
    const incomingId = c.req.header('x-request-id')?.trim();
    const requestId = incomingId && incomingId.length > 0 ? incomingId : randomUUID();

    c.set('requestId', requestId);
    c.header('x-request-id', requestId);

    const startedAt = performance.now();
    await next();
    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

    logger.info('http_request', {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs,
    });
  };
}
