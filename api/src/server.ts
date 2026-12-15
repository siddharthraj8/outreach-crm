import { createApp } from './app.js';
import { env } from './config/env.js';
import { createDbClient } from './db/client.js';
import { createLogger } from './lib/logger.js';

const logger = createLogger(env.LOG_LEVEL);
const sql = createDbClient(env.DATABASE_URL);
const app = createApp({
  sql,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  corsOrigin: env.CORS_ORIGIN,
  importMaxBytes: env.IMPORT_MAX_BYTES,
  rateLimit: {
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    maxWrites: env.RATE_LIMIT_MAX_WRITES,
  },
  logger,
  logLevel: env.LOG_LEVEL,
});

const server = app.listen(env.PORT, '0.0.0.0', () => {
  logger.info('server_started', { port: env.PORT, nodeEnv: env.NODE_ENV });
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('server_stopping', { signal });

  server.close(() => {
    sql
      .end()
      .then(() => {
        logger.info('server_stopped');
        process.exit(0);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        logger.error('shutdown_error', { message });
        process.exit(1);
      });
  });
}

process.on('SIGINT', () => {
  shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
