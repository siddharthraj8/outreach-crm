import { parse } from 'csv-parse/sync';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DbClient } from '../src/db/client.js';
import type { Logger } from '../src/lib/logger.js';
import type { ImportLeadsReport } from '../src/services/leadImportExportService.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module3-test-jwt-secret-must-be-at-least-32-chars';

function createLoggerStub(): Logger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
}

async function registerAndGetToken(
  app: ReturnType<typeof createApp>,
  email: string,
): Promise<{ userId: string; token: string }> {
  const res = await request(app).post('/auth/register').send({
    email,
    password: 'Password123!',
  });
  const body = res.body as { token: string; user: { id: string } };
  return { userId: body.user.id, token: body.token };
}

describe('Module 3: CSV Import and Export', () => {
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

  it('imports CSV by header names, writes stage events, reports every failure reason, and is idempotent on re-import', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'importer@example.com');

    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'existing@example.com', firstName: 'Existing' });

    await request(app)
      .post('/suppressions')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'blocked@example.com', reason: 'Do not contact' });

    const csvContent = [
      'Company Name,First Name,Email Address,Last Name,Job Title,LinkedIn,Ignored Column',
      'Acme Inc,Alice,  ALICE@acme.com ,Smith,CTO,https://linkedin.com/in/alice,extra1',
      'Beta LLC,Bob,existing@example.com,Jones,VP,,extra2',
      'Gamma Co,Carol,blocked@example.com,Lee,Founder,,extra3',
      'Acme Inc,AliceDup,alice@acme.com,Smith,CTO,,extra4',
      'Broken Row,NoEmail,not-an-email,Person,Eng,,extra5',
      'Empty Email,Blank,,Person,Eng,,extra6',
      '"Quoted, Corp",Dana,dana@quoted.io,White,"Head of Growth, EMEA",,extra7',
    ].join('\n');

    const importRes = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .attach('file', Buffer.from(csvContent, 'utf8'), 'leads.csv');

    expect(importRes.status).toBe(200);
    const report = importRes.body as ImportLeadsReport;
    expect(report.summary).toEqual({
      totalRows: 7,
      imported: 2,
      invalid: 2,
      duplicateInFile: 1,
      duplicateExisting: 1,
      suppressed: 1,
    });

    expect(report.rows.map((row) => [row.rowNumber, row.status])).toEqual([
      [1, 'imported'],
      [2, 'duplicate_existing'],
      [3, 'suppressed'],
      [4, 'duplicate_in_file'],
      [5, 'invalid'],
      [6, 'invalid'],
      [7, 'imported'],
    ]);
    expect(report.rows[1]?.reason).toBeTruthy();
    expect(report.rows[2]?.reason).toBeTruthy();
    expect(report.rows[3]?.reason).toBeTruthy();
    expect(report.rows[4]?.reason).toBeTruthy();
    expect(report.rows[5]?.reason).toBeTruthy();

    const leadsInDb = await db()<{ email: string; company: string | null }[]>`
      SELECT email, company
      FROM leads
      WHERE user_id = ${user.userId}
      ORDER BY email ASC
    `;
    expect(leadsInDb).toEqual([
      { email: 'alice@acme.com', company: 'Acme Inc' },
      { email: 'dana@quoted.io', company: 'Quoted, Corp' },
      { email: 'existing@example.com', company: null },
    ]);

    const eventsCount = await db()<{ count: string }[]>`
      SELECT count(*)::text AS count
      FROM lead_events
      WHERE user_id = ${user.userId} AND kind = 'stage_change' AND to_stage = 'new'
    `;
    expect(eventsCount[0]?.count).toBe('3');

    const reimportRes = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .set('content-type', 'text/csv')
      .send(csvContent);

    expect(reimportRes.status).toBe(200);
    const reimportReport = reimportRes.body as ImportLeadsReport;
    expect(reimportReport.summary).toEqual({
      totalRows: 7,
      imported: 0,
      invalid: 2,
      duplicateInFile: 1,
      duplicateExisting: 3,
      suppressed: 1,
    });

    const leadsAfterReimport = await db()<{ count: string }[]>`
      SELECT count(*)::text AS count
      FROM leads
      WHERE user_id = ${user.userId}
    `;
    expect(leadsAfterReimport[0]?.count).toBe('3');
  });

  it('rejects malformed CSV files with 400 and leaves zero partial writes', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'malformed@example.com');

    const missingEmailHeader = 'first_name,company\nAlice,Acme';
    const resMissingEmail = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .set('content-type', 'text/csv')
      .send(missingEmailHeader);
    expect(resMissingEmail.status).toBe(400);

    const inconsistentColumns = 'email,first_name\nalice@acme.com,Alice\nbob@acme.com,Bob,ExtraCol';
    const resInconsistent = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .set('content-type', 'text/csv')
      .send(inconsistentColumns);
    expect(resInconsistent.status).toBe(400);

    const unclosedQuote = 'email,first_name\nalice@acme.com,"Unclosed';
    const resUnclosed = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .set('content-type', 'text/csv')
      .send(unclosedQuote);
    expect(resUnclosed.status).toBe(400);

    const emptyRes = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .attach('file', Buffer.from('   \n  ', 'utf8'), 'empty.csv');
    expect(emptyRes.status).toBe(400);

    const countRows = await db()<{ count: string }[]>`
      SELECT count(*)::text AS count FROM leads WHERE user_id = ${user.userId}
    `;
    expect(countRows[0]?.count).toBe('0');
  });

  it('isolates imports and exports strictly by user_id', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const userA = await registerAndGetToken(app, 'usera@example.com');
    const userB = await registerAndGetToken(app, 'userb@example.com');

    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userB.token}`)
      .send({ email: 'shared@target.com', company: 'UserB Co' });

    const importA = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${userA.token}`)
      .set('content-type', 'text/csv')
      .send('email,company\nshared@target.com,UserA Co\nonlya@target.com,Only A');

    expect(importA.status).toBe(200);
    expect((importA.body as ImportLeadsReport).summary.imported).toBe(2);

    const exportB = await request(app)
      .get('/leads/export')
      .set('authorization', `Bearer ${userB.token}`);
    expect(exportB.status).toBe(200);
    const parsedB = parse(exportB.text, { columns: true }) as { email: string; company: string }[];
    expect(parsedB).toHaveLength(1);
    expect(parsedB[0]).toMatchObject({ email: 'shared@target.com', company: 'UserB Co' });
  });

  it('imports 1,000 rows rapidly inside one transaction and re-imports zero new rows', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'bulk@example.com');

    const lines = ['email,first_name,last_name,company,title,source'];
    for (let i = 0; i < 1000; i += 1) {
      lines.push(`lead${i}@bulkcorp.com,First${i},Last${i},BulkCorp,Engineer,csv`);
    }
    const csv = lines.join('\n');

    const startedAt = performance.now();
    const res = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .attach('file', Buffer.from(csv, 'utf8'), 'thousand.csv');
    const durationMs = performance.now() - startedAt;

    expect(res.status).toBe(200);
    expect(durationMs).toBeLessThan(5000);
    const report = res.body as ImportLeadsReport;
    expect(report.summary).toEqual({
      totalRows: 1000,
      imported: 1000,
      invalid: 0,
      duplicateInFile: 0,
      duplicateExisting: 0,
      suppressed: 0,
    });

    const reimportRes = await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .attach('file', Buffer.from(csv, 'utf8'), 'thousand.csv');
    expect(reimportRes.status).toBe(200);
    expect((reimportRes.body as ImportLeadsReport).summary).toEqual({
      totalRows: 1000,
      imported: 0,
      invalid: 0,
      duplicateInFile: 0,
      duplicateExisting: 1000,
      suppressed: 0,
    });
  });

  it('exports leads as RFC 4180 CSV with optional stage and search filters', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'exporter@example.com');

    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        email: 'special@example.com',
        firstName: 'Sam "The Closer"',
        lastName: 'OConnor',
        company: 'North, East & West',
        title: 'VP, Sales',
      });
    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        email: 'other@example.com',
        firstName: 'Pat',
        company: 'OtherCo',
      });

    await db()`
      UPDATE leads
      SET stage = 'contacted'
      WHERE user_id = ${user.userId} AND email = 'special@example.com'
    `;

    const allRes = await request(app)
      .get('/leads/export')
      .set('authorization', `Bearer ${user.token}`);
    expect(allRes.status).toBe(200);
    expect(allRes.headers['content-type']).toContain('text/csv');
    expect(allRes.headers['content-disposition']).toContain('leads.csv');

    const allParsed = parse(allRes.text, { columns: true }) as Record<string, string>[];
    expect(allParsed).toHaveLength(2);

    const filteredRes = await request(app)
      .get('/leads/export?stage=contacted&q=North')
      .set('authorization', `Bearer ${user.token}`);
    expect(filteredRes.status).toBe(200);
    const filteredParsed = parse(filteredRes.text, { columns: true }) as Record<string, string>[];
    expect(filteredParsed).toHaveLength(1);
    expect(filteredParsed[0]).toMatchObject({
      email: 'special@example.com',
      first_name: 'Sam "The Closer"',
      company: 'North, East & West',
      title: 'VP, Sales',
      stage: 'contacted',
    });
  });
});
