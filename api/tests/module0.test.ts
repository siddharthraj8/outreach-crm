import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import type { DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { businessRuleError } from '../src/lib/errors.js';
import { createLogger } from '../src/lib/logger.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

describe('Module 0: Setup and Schema', () => {
  let sql: DbClient | undefined;

  function db(): DbClient {
    if (!sql) {
      throw new Error('Test database is not initialized');
    }
    return sql;
  }

  beforeAll(async () => {
    sql = await setupTestDb();
  });

  beforeEach(async () => {
    await truncateAllTables(db());
  });

  afterAll(async () => {
    if (sql) {
      await sql.end();
    }
  });

  it('validates environment variables and fails on invalid config', () => {
    const valid = parseEnv({
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/outreach_crm_test',
      JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
      LOG_LEVEL: 'error',
    });
    expect(valid.PORT).toBe(4000);
    expect(valid.NODE_ENV).toBe('test');

    expect(() =>
      parseEnv({
        DATABASE_URL: 'not-a-postgres-url',
        JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
      }),
    ).toThrow(/Invalid environment configuration/);

    expect(() =>
      parseEnv({
        DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/outreach_crm_test',
        JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
        PORT: '99999',
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it('runs migrations twice without error and creates all expected tables and indexes', async () => {
    const client = db();
    const secondRun = await runMigrations(client);
    expect(secondRun).toEqual([]);

    const tables = await client<{ tablename: string }[]>`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `;
    const tableNames = tables.map((row) => row.tablename);

    expect(tableNames).toEqual(
      expect.arrayContaining([
        'lead_events',
        'leads',
        'schema_migrations',
        'suppressions',
        'tasks',
        'templates',
        'users',
      ]),
    );

    const indexes = await client<{ indexname: string }[]>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
    `;
    const indexNames = indexes.map((row) => row.indexname);

    expect(indexNames).toEqual(
      expect.arrayContaining([
        'leads_user_stage_idx',
        'leads_user_created_idx',
        'events_lead_idx',
        'events_user_kind_idx',
        'tasks_user_due_idx',
      ]),
    );
  });

  it('returns 200 on GET /health and formats errors consistently', async () => {
    const app = createApp({
      sql: db(),
      jwtSecret: 'test-jwt-secret-at-least-32-characters-long',
      logger: createLogger('error'),
      registerExtraRoutes: (expressApp) => {
        expressApp.get('/boom-business', () => {
          throw businessRuleError('Transition not allowed');
        });
        expressApp.get('/boom-zod', () => {
          z.object({ email: z.string().email() }).parse({ email: 'bad' });
        });
        expressApp.post('/boom-json', (_req, res) => {
          res.status(200).json({ ok: true });
        });
        expressApp.get('/boom-unexpected', async () => {
          await Promise.resolve();
          throw new Error('sensitive db string');
        });
      },
    });

    const healthRes = await request(app).get('/health').set('x-request-id', 'req-health-1');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['x-request-id']).toBe('req-health-1');
    expect(healthRes.body).toEqual({ status: 'ok' });

    const notFoundRes = await request(app).get('/does-not-exist');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body).toMatchObject({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
      },
    });
    const notFoundError = (notFoundRes.body as { error: { requestId: string } }).error;
    expect(notFoundError.requestId).toBeTruthy();

    const businessRes = await request(app).get('/boom-business');
    expect(businessRes.status).toBe(422);
    expect(businessRes.body).toMatchObject({
      error: {
        code: 'BUSINESS_RULE_VIOLATION',
        message: 'Transition not allowed',
      },
    });

    const zodRes = await request(app).get('/boom-zod');
    expect(zodRes.status).toBe(400);
    expect(zodRes.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
      },
    });

    const badJsonRes = await request(app)
      .post('/boom-json')
      .set('content-type', 'application/json')
      .send('{"broken":');
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid JSON request body',
      },
    });

    const unexpectedRes = await request(app).get('/boom-unexpected');
    expect(unexpectedRes.status).toBe(500);
    expect(unexpectedRes.body).toMatchObject({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      },
    });
  });

  it('rejects invalid lead stages via database check constraint', async () => {
    const client = db();
    const [user] = await client<{ id: string }[]>`
      INSERT INTO users (email, password_hash)
      VALUES ('owner@example.com', 'hash')
      RETURNING id
    `;
    if (!user) {
      throw new Error('Failed to create test user');
    }

    await expect(
      client`
        INSERT INTO leads (user_id, email, stage)
        VALUES (${user.id}, 'prospect@example.com', 'invalid_stage')
      `,
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects duplicate (user_id, email) leads via database unique constraint', async () => {
    const client = db();
    const [user] = await client<{ id: string }[]>`
      INSERT INTO users (email, password_hash)
      VALUES ('owner@example.com', 'hash')
      RETURNING id
    `;
    if (!user) {
      throw new Error('Failed to create test user');
    }

    await client`
      INSERT INTO leads (user_id, email)
      VALUES (${user.id}, 'duplicate@example.com')
    `;

    await expect(
      client`
        INSERT INTO leads (user_id, email)
        VALUES (${user.id}, 'duplicate@example.com')
      `,
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects duplicate (user_id, dedupe_key) tasks via database unique constraint', async () => {
    const client = db();
    const [user] = await client<{ id: string }[]>`
      INSERT INTO users (email, password_hash)
      VALUES ('owner@example.com', 'hash')
      RETURNING id
    `;
    if (!user) {
      throw new Error('Failed to create test user');
    }

    const [lead] = await client<{ id: string }[]>`
      INSERT INTO leads (user_id, email)
      VALUES (${user.id}, 'lead@example.com')
      RETURNING id
    `;
    if (!lead) {
      throw new Error('Failed to create test lead');
    }

    await client`
      INSERT INTO tasks (user_id, lead_id, due_at, dedupe_key)
      VALUES (${user.id}, ${lead.id}, now(), ${`${lead.id}:1`})
    `;

    await expect(
      client`
        INSERT INTO tasks (user_id, lead_id, due_at, dedupe_key)
        VALUES (${user.id}, ${lead.id}, now(), ${`${lead.id}:1`})
      `,
    ).rejects.toMatchObject({ code: '23505' });
  });
});
