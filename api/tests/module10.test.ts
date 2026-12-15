import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DbClient } from '../src/db/client.js';
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemoData } from '../src/db/seed.js';
import type { Logger } from '../src/lib/logger.js';
import type { OpenTaskItem } from '../src/services/taskService.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module10-test-jwt-secret-must-be-at-least-32-chars';

function createLoggerStub(): Logger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
}

describe('Module 10: Deployment Hardening and Demo Seed', () => {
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

  it('enforces rate limiting on write endpoints with 429 while allowing reads', async () => {
    const app = createApp({
      sql: db(),
      jwtSecret: TEST_JWT_SECRET,
      rateLimit: { windowMs: 60_000, maxWrites: 3 },
      logger: createLoggerStub(),
    });

    const reg = await request(app).post('/auth/register').send({
      email: 'ratelimit@example.com',
      password: 'Password123!',
    });
    expect(reg.status).toBe(201);
    const token = (reg.body as { token: string }).token;

    const w2 = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${token}`)
      .send({ email: 'one@acme.com' });
    expect(w2.status).toBe(201);

    const w3 = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${token}`)
      .send({ email: 'two@acme.com' });
    expect(w3.status).toBe(201);

    const readOk = await request(app)
      .get('/leads')
      .set('authorization', `Bearer ${token}`);
    expect(readOk.status).toBe(200);

    const limited = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${token}`)
      .send({ email: 'three@acme.com' });
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeTruthy();
    expect(limited.body).toMatchObject({
      error: { code: 'RATE_LIMITED' },
    });
  });

  it('rejects CSV imports exceeding IMPORT_MAX_BYTES with no partial writes', async () => {
    const app = createApp({
      sql: db(),
      jwtSecret: TEST_JWT_SECRET,
      importMaxBytes: 120,
      logger: createLoggerStub(),
    });

    const reg = await request(app).post('/auth/register').send({
      email: 'upload@example.com',
      password: 'Password123!',
    });
    const token = (reg.body as { token: string }).token;

    const oversizedCsv = [
      'email,first_name,company',
      'a@acme.com,Alice,VeryLongCompanyNameHere',
      'b@acme.com,Bob,AnotherVeryLongCompanyNameHere',
      'c@acme.com,Carol,YetAnotherLongCompanyNameHere',
    ].join('\n');

    const multipartOver = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${token}`)
      .attach('file', Buffer.from(oversizedCsv, 'utf8'), 'oversized.csv');
    expect(multipartOver.status).toBe(400);
    expect(multipartOver.body).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });

    const textOver = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${token}`)
      .set('content-type', 'text/csv')
      .send(oversizedCsv);
    expect(textOver.status).toBe(400);

    const leadsCount = await db()<{ count: string }[]>`SELECT count(*)::text AS count FROM leads`;
    expect(leadsCount[0]?.count).toBe('0');

    const smallOk = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('email\nsmall@acme.com', 'utf8'), 'small.csv');
    expect(smallOk.status).toBe(200);
  });

  it('applies configured CORS origin headers and responds to preflight OPTIONS', async () => {
    const app = createApp({
      sql: db(),
      jwtSecret: TEST_JWT_SECRET,
      corsOrigin: 'https://outreach-crm.vercel.app',
      logger: createLoggerStub(),
    });

    const allowedPreflight = await request(app)
      .options('/leads')
      .set('origin', 'https://outreach-crm.vercel.app');
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers['access-control-allow-origin']).toBe(
      'https://outreach-crm.vercel.app',
    );

    const disallowed = await request(app)
      .get('/health')
      .set('origin', 'https://evil.example.com');
    expect(disallowed.status).toBe(200);
    expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('seeds demo data idempotently with valid login, follow-up tasks, and consistent stage events', async () => {
    const first = await seedDemoData(db());
    expect(first.email).toBe(DEMO_EMAIL);
    expect(first.leadsInserted).toBe(8);

    const second = await seedDemoData(db());
    expect(second.userId).toBe(first.userId);
    expect(second.leadsInserted).toBe(0);

    const app = createApp({
      sql: db(),
      jwtSecret: TEST_JWT_SECRET,
      logger: createLoggerStub(),
    });

    const loginRes = await request(app).post('/auth/login').send({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
    });
    expect(loginRes.status).toBe(200);
    const token = (loginRes.body as { token: string }).token;

    const tasksRes = await request(app)
      .get('/tasks')
      .set('authorization', `Bearer ${token}`);
    expect(tasksRes.status).toBe(200);
    expect((tasksRes.body as { tasks: OpenTaskItem[] }).tasks.length).toBeGreaterThanOrEqual(1);

    const mismatches = await db()<{ id: string }[]>`
      SELECT l.id
      FROM leads l
      LEFT JOIN LATERAL (
        SELECT e.to_stage
        FROM lead_events e
        WHERE e.lead_id = l.id AND e.kind = 'stage_change'
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 1
      ) latest ON true
      WHERE latest.to_stage IS DISTINCT FROM l.stage
    `;
    expect(mismatches).toEqual([]);
  });
});
