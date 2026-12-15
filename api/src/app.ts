import { Hono } from 'hono';
import type { DbClient } from './db/client.js';
import { createLogger, type Logger, type LogLevel } from './lib/logger.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import {
  createRequestContextMiddleware,
  type AppVariables,
} from './middleware/requestContext.js';
import { createHealthRoute } from './routes/health.js';

export interface AppDependencies {
  sql: DbClient;
  logger?: Logger;
  logLevel?: LogLevel;
}

export function createApp(deps: AppDependencies) {
  const logger = deps.logger ?? createLogger(deps.logLevel ?? 'info');
  const app = new Hono<{ Variables: AppVariables }>();

  app.use('*', createRequestContextMiddleware(logger));
  app.onError(createErrorHandler(logger));
  app.notFound(notFoundHandler);

  app.route('/health', createHealthRoute(deps.sql));

  return app;
}
