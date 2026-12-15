import express, { type Express } from 'express';
import type { DbClient } from './db/client.js';
import { createLogger, type Logger, type LogLevel } from './lib/logger.js';
import { createRequireAuth } from './middleware/auth.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRequestContextMiddleware } from './middleware/requestContext.js';
import { createAnalyticsRouter } from './routes/analytics.js';
import { createAuthRouter } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createLeadsRouter } from './routes/leads.js';
import { createSettingsRouter } from './routes/settings.js';
import { createSuppressionsRouter } from './routes/suppressions.js';
import { createTasksRouter } from './routes/tasks.js';
import { createTemplatesRouter } from './routes/templates.js';

export interface AppDependencies {
  sql: DbClient;
  jwtSecret: string;
  jwtExpiresIn?: string;
  logger?: Logger;
  logLevel?: LogLevel;
  registerExtraRoutes?: (app: Express) => void;
}

export function createApp(deps: AppDependencies): Express {
  const logger = deps.logger ?? createLogger(deps.logLevel ?? 'info');
  const authConfig = {
    jwtSecret: deps.jwtSecret,
    jwtExpiresIn: deps.jwtExpiresIn ?? '7d',
  };
  const requireAuth = createRequireAuth(deps.sql, authConfig.jwtSecret);
  const app = express();

  app.disable('x-powered-by');
  app.use(createRequestContextMiddleware(logger));
  app.use(express.json());
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '5mb' }));

  app.use('/health', createHealthRouter(deps.sql));
  app.use('/auth', createAuthRouter(deps.sql, authConfig));
  app.use('/settings', requireAuth, createSettingsRouter(deps.sql));
  app.use('/leads', requireAuth, createLeadsRouter(deps.sql));
  app.use('/suppressions', requireAuth, createSuppressionsRouter(deps.sql));
  app.use('/templates', requireAuth, createTemplatesRouter(deps.sql));
  app.use('/tasks', requireAuth, createTasksRouter(deps.sql));
  app.use('/analytics', requireAuth, createAnalyticsRouter(deps.sql));

  if (deps.registerExtraRoutes) {
    deps.registerExtraRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
