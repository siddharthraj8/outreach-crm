import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import type { DbClient } from '../src/db/client.js';
import type { Logger } from '../src/lib/logger.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module1-test-jwt-secret-must-be-at-least-32-chars';

interface CapturedLog {
  level: string;
  event: string;
  meta?: Record<string, unknown>;
}

function createSpyLogger(): { logger: Logger; entries: CapturedLog[] } {
  const entries: CapturedLog[] = [];
  return {
    entries,
    logger: {
      debug: (event, meta) => {
        entries.push({ level: 'debug', event, meta });
      },
      info: (event, meta) => {
        entries.push({ level: 'info', event, meta });
      },
      warn: (event, meta) => {
        entries.push({ level: 'warn', event, meta });
      },
      error: (event, meta) => {
        entries.push({ level: 'error', event, meta });
      },
    },
  };
}

describe('Module 1: Authentication and Settings', () => {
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

  it('rejects missing or short JWT_SECRET in env config', () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: 'postgres://postgres:postgres@localhost:5434/outreach_crm_test',
        JWT_SECRET: 'too-short',
      }),
    ).toThrow(/JWT_SECRET/);
  });

  it('registers a user, normalizes email, hashes password with argon2, and rejects duplicates with 409', async () => {
    const { logger, entries } = createSpyLogger();
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger });
    const rawPassword = 'SuperSecretPassword123!';

    const res = await request(app).post('/auth/register').send({
      email: '  Alice@Example.COM  ',
      password: rawPassword,
    });

    expect(res.status).toBe(201);
    const body = res.body as {
      token: string;
      user: {
        id: string;
        email: string;
        followupWaitDays: number;
        maxFollowups: number;
        createdAt: string;
      };
    };

    expect(body.token).toBeTruthy();
    expect(body.user.email).toBe('alice@example.com');
    expect(body.user.followupWaitDays).toBe(3);
    expect(body.user.maxFollowups).toBe(3);
    expect(JSON.stringify(res.body)).not.toContain(rawPassword);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(JSON.stringify(res.body)).not.toContain('$argon2');

    const [stored] = await db()<{ email: string; password_hash: string }[]>`
      SELECT email, password_hash FROM users WHERE id = ${body.user.id}
    `;
    expect(stored?.email).toBe('alice@example.com');
    expect(stored?.password_hash.startsWith('$argon2id$')).toBe(true);

    const dupRes = await request(app).post('/auth/register').send({
      email: 'alice@example.com',
      password: 'AnotherPassword123!',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body).toMatchObject({
      error: { code: 'CONFLICT' },
    });

    const allLogs = JSON.stringify(entries);
    expect(allLogs).not.toContain(rawPassword);
    expect(allLogs).not.toContain('$argon2');
  });

  it('validates registration email and password inputs', async () => {
    const app = createApp({
      sql: db(),
      jwtSecret: TEST_JWT_SECRET,
      logger: createLoggerStub(),
    });

    const badEmail = await request(app).post('/auth/register').send({
      email: 'not-an-email',
      password: 'ValidPassword123',
    });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });

    const shortPassword = await request(app).post('/auth/register').send({
      email: 'bob@example.com',
      password: 'short',
    });
    expect(shortPassword.status).toBe(400);
    expect(shortPassword.body).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('logs in with valid credentials and rejects wrong credentials with 401 without leaking passwords', async () => {
    const { logger, entries } = createSpyLogger();
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger });
    const rawPassword = 'CorrectHorseBatteryStaple!';

    await request(app).post('/auth/register').send({
      email: 'bob@example.com',
      password: rawPassword,
    });

    const loginRes = await request(app).post('/auth/login').send({
      email: '  BOB@EXAMPLE.COM ',
      password: rawPassword,
    });
    expect(loginRes.status).toBe(200);
    const loginBody = loginRes.body as { token: string; user: { email: string } };
    expect(loginBody.token).toBeTruthy();
    expect(loginBody.user.email).toBe('bob@example.com');
    expect(JSON.stringify(loginRes.body)).not.toContain(rawPassword);
    expect(JSON.stringify(loginRes.body)).not.toContain('password');

    const wrongPasswordRes = await request(app).post('/auth/login').send({
      email: 'bob@example.com',
      password: 'WrongPasswordAttempt!',
    });
    expect(wrongPasswordRes.status).toBe(401);
    expect(wrongPasswordRes.body).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const unknownEmailRes = await request(app).post('/auth/login').send({
      email: 'nobody@example.com',
      password: rawPassword,
    });
    expect(unknownEmailRes.status).toBe(401);
    expect(unknownEmailRes.body).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const allLogs = JSON.stringify(entries);
    expect(allLogs).not.toContain(rawPassword);
    expect(allLogs).not.toContain('WrongPasswordAttempt!');
    expect(allLogs).not.toContain('$argon2');
  });

  it('requires valid bearer token for protected routes', async () => {
    const app = createApp({
      sql: db(),
      jwtSecret: TEST_JWT_SECRET,
      logger: createLoggerStub(),
    });

    const missingToken = await request(app).get('/settings');
    expect(missingToken.status).toBe(401);
    expect(missingToken.body).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const malformedHeader = await request(app)
      .get('/settings')
      .set('authorization', 'Basic abc123');
    expect(malformedHeader.status).toBe(401);

    const invalidToken = await request(app)
      .get('/settings')
      .set('authorization', 'Bearer not.a.jwt');
    expect(invalidToken.status).toBe(401);

    const wrongSecretToken = jwt.sign(
      { sub: '00000000-0000-4000-8000-000000000001' },
      'another-secret-key-at-least-32-characters',
      { algorithm: 'HS256', expiresIn: '1h' },
    );
    const wrongSig = await request(app)
      .get('/settings')
      .set('authorization', `Bearer ${wrongSecretToken}`);
    expect(wrongSig.status).toBe(401);

    const expiredToken = jwt.sign(
      { sub: '00000000-0000-4000-8000-000000000001' },
      TEST_JWT_SECRET,
      { algorithm: 'HS256', expiresIn: -10 },
    );
    const expiredRes = await request(app)
      .get('/settings')
      .set('authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);

    const deletedUserToken = jwt.sign(
      { sub: '00000000-0000-4000-8000-000000000001' },
      TEST_JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' },
    );
    const missingUserRes = await request(app)
      .get('/settings')
      .set('authorization', `Bearer ${deletedUserToken}`);
    expect(missingUserRes.status).toBe(401);
  });

  it('reads and updates user-scoped settings and rejects invalid settings payloads', async () => {
    const app = createApp({
      sql: db(),
      jwtSecret: TEST_JWT_SECRET,
      logger: createLoggerStub(),
    });

    const userARes = await request(app).post('/auth/register').send({
      email: 'usera@example.com',
      password: 'Password123!',
    });
    const userAToken = (userARes.body as { token: string }).token;

    const userBRes = await request(app).post('/auth/register').send({
      email: 'userb@example.com',
      password: 'Password123!',
    });
    const userBToken = (userBRes.body as { token: string }).token;

    const initialA = await request(app)
      .get('/settings')
      .set('authorization', `Bearer ${userAToken}`);
    expect(initialA.status).toBe(200);
    expect(initialA.body).toEqual({ followupWaitDays: 3, maxFollowups: 3 });

    const patchA = await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${userAToken}`)
      .send({ followupWaitDays: 5, maxFollowups: 4 });
    expect(patchA.status).toBe(200);
    expect(patchA.body).toEqual({ followupWaitDays: 5, maxFollowups: 4 });

    const partialPatchA = await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${userAToken}`)
      .send({ followupWaitDays: 7 });
    expect(partialPatchA.status).toBe(200);
    expect(partialPatchA.body).toEqual({ followupWaitDays: 7, maxFollowups: 4 });

    const checkB = await request(app)
      .get('/settings')
      .set('authorization', `Bearer ${userBToken}`);
    expect(checkB.status).toBe(200);
    expect(checkB.body).toEqual({ followupWaitDays: 3, maxFollowups: 3 });

    const invalidZero = await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${userAToken}`)
      .send({ followupWaitDays: 0 });
    expect(invalidZero.status).toBe(400);

    const invalidNegative = await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${userAToken}`)
      .send({ maxFollowups: -2 });
    expect(invalidNegative.status).toBe(400);

    const invalidFloat = await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${userAToken}`)
      .send({ followupWaitDays: 2.5 });
    expect(invalidFloat.status).toBe(400);

    const emptyPatch = await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${userAToken}`)
      .send({});
    expect(emptyPatch.status).toBe(400);

    const unknownField = await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${userAToken}`)
      .send({ followupWaitDays: 2, role: 'admin' });
    expect(unknownField.status).toBe(400);
  });
});

function createLoggerStub(): Logger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
}
