import express, { type Express } from 'express';
import type { DbClient } from './db/client.js';
import { createLogger, type Logger, type LogLevel } from './lib/logger.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRequestContextMiddleware } from './middleware/requestContext.js';
import { createHealthRouter } from './routes/health.js';

export interface AppDependencies {
  sql: DbClient;
  logger?: Logger;
  logLevel?: LogLevel;
  registerExtraRoutes?: (app: Express) => void;
}

export function createApp(deps: AppDependencies): Express {
  const logger = deps.logger ?? createLogger(deps.logLevel ?? 'info');
  const app = express();

  app.disable('x-powered-by');
  app.use(createRequestContextMiddleware(logger));
  app.use(express.json());

  app.use('/health', createHealthRouter(deps.sql));
  if (deps.registerExtraRoutes) {
    deps.registerExtraRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
