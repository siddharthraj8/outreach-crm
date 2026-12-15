import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DbClient } from '../src/db/client.js';
import type { Logger } from '../src/lib/logger.js';
import type { Lead } from '../src/services/leadService.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module2-test-jwt-secret-must-be-at-least-32-chars';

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

describe('Module 2: Leads and Suppressions', () => {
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

  it('requires authentication on all lead and suppression routes', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });

    expect((await request(app).get('/leads')).status).toBe(401);
    expect((await request(app).post('/leads').send({ email: 'a@b.com' })).status).toBe(401);
    expect((await request(app).get('/suppressions')).status).toBe(401);
    expect((await request(app).post('/suppressions').send({ email: 'a@b.com' })).status).toBe(401);
  });

  it('creates, reads, edits leads with email normalization, 409 duplicates, and user isolation (404)', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const userA = await registerAndGetToken(app, 'usera@example.com');
    const userB = await registerAndGetToken(app, 'userb@example.com');

    const createRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({
        email: '  Jane.Doe@Acme.COM  ',
        firstName: '  Jane ',
        lastName: 'Doe  ',
        company: 'Acme Inc',
        title: 'VP Sales',
        linkedinUrl: 'https://linkedin.com/in/janedoe',
        source: 'manual',
      });

    expect(createRes.status).toBe(201);
    const createdLead = (createRes.body as { lead: Lead }).lead;
    expect(createdLead.email).toBe('jane.doe@acme.com');
    expect(createdLead.firstName).toBe('Jane');
    expect(createdLead.lastName).toBe('Doe');
    expect(createdLead.stage).toBe('new');

    const dupRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'JANE.DOE@acme.com' });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body).toMatchObject({ error: { code: 'CONFLICT' } });

    const sameEmailOtherUser = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userB.token}`)
      .send({ email: 'jane.doe@acme.com' });
    expect(sameEmailOtherUser.status).toBe(201);

    const readOtherUser = await request(app)
      .get(`/leads/${createdLead.id}`)
      .set('authorization', `Bearer ${userB.token}`);
    expect(readOtherUser.status).toBe(404);

    const patchOtherUser = await request(app)
      .patch(`/leads/${createdLead.id}`)
      .set('authorization', `Bearer ${userB.token}`)
      .send({ company: 'Hacked' });
    expect(patchOtherUser.status).toBe(404);

    const badStagePatch = await request(app)
      .patch(`/leads/${createdLead.id}`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'contacted' });
    expect(badStagePatch.status).toBe(400);

    const patchOwner = await request(app)
      .patch(`/leads/${createdLead.id}`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({
        email: '  Jane.Updated@Acme.COM ',
        company: 'Acme Corp',
        title: null,
      });
    expect(patchOwner.status).toBe(200);
    const updatedLead = (patchOwner.body as { lead: Lead }).lead;
    expect(updatedLead.email).toBe('jane.updated@acme.com');
    expect(updatedLead.company).toBe('Acme Corp');
    expect(updatedLead.title).toBeNull();
    expect(updatedLead.firstName).toBe('Jane');

    const invalidUuidRes = await request(app)
      .get('/leads/not-a-uuid')
      .set('authorization', `Bearer ${userA.token}`);
    expect(invalidUuidRes.status).toBe(400);

    const badEmailRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'bad-email' });
    expect(badEmailRes.status).toBe(400);
  });

  it('rejects duplicate email on PATCH /leads/:id with 409', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'owner@example.com');

    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'first@example.com' });

    const secondRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'second@example.com' });
    const secondLead = (secondRes.body as { lead: Lead }).lead;

    const collideRes = await request(app)
      .patch(`/leads/${secondLead.id}`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: '  FIRST@EXAMPLE.COM ' });
    expect(collideRes.status).toBe(409);
  });

  it('manages suppressions with user isolation and blocks creating or updating leads to suppressed emails', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const userA = await registerAndGetToken(app, 'usera@example.com');
    const userB = await registerAndGetToken(app, 'userb@example.com');

    const addRes = await request(app)
      .post('/suppressions')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: '  Blocked@Company.COM ', reason: 'Unsubscribed' });
    expect(addRes.status).toBe(201);
    expect(addRes.body).toMatchObject({
      suppression: { email: 'blocked@company.com', reason: 'Unsubscribed' },
    });

    const dupSuppression = await request(app)
      .post('/suppressions')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'blocked@company.com' });
    expect(dupSuppression.status).toBe(409);

    const listA = await request(app)
      .get('/suppressions')
      .set('authorization', `Bearer ${userA.token}`);
    expect(listA.status).toBe(200);
    expect((listA.body as { suppressions: unknown[] }).suppressions).toHaveLength(1);

    const listB = await request(app)
      .get('/suppressions')
      .set('authorization', `Bearer ${userB.token}`);
    expect((listB.body as { suppressions: unknown[] }).suppressions).toHaveLength(0);

    const deleteByOtherUser = await request(app)
      .delete(`/suppressions/${encodeURIComponent('blocked@company.com')}`)
      .set('authorization', `Bearer ${userB.token}`);
    expect(deleteByOtherUser.status).toBe(404);

    const createSuppressedLead = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'BLOCKED@company.com', firstName: 'No' });
    expect(createSuppressedLead.status).toBe(422);
    expect(createSuppressedLead.body).toMatchObject({
      error: { code: 'BUSINESS_RULE_VIOLATION' },
    });

    const allowedForUserB = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userB.token}`)
      .send({ email: 'blocked@company.com' });
    expect(allowedForUserB.status).toBe(201);

    const cleanLeadRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'clean@company.com' });
    const cleanLead = (cleanLeadRes.body as { lead: Lead }).lead;

    const patchToSuppressed = await request(app)
      .patch(`/leads/${cleanLead.id}`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'blocked@company.com' });
    expect(patchToSuppressed.status).toBe(422);

    const deleteRes = await request(app)
      .delete(`/suppressions/${encodeURIComponent('blocked@company.com')}`)
      .set('authorization', `Bearer ${userA.token}`);
    expect(deleteRes.status).toBe(200);

    const createAfterRemove = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'blocked@company.com' });
    expect(createAfterRemove.status).toBe(201);

    await request(app)
      .post('/suppressions')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'query-delete@company.com' });
    const deleteByQuery = await request(app)
      .delete('/suppressions?email=QUERY-DELETE@company.com')
      .set('authorization', `Bearer ${userA.token}`);
    expect(deleteByQuery.status).toBe(200);
  });

  it('filters leads by stage and text search over name, email, and company', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'searcher@example.com');
    const otherUser = await registerAndGetToken(app, 'other@example.com');

    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        email: 'alice@stripe.com',
        firstName: 'Alice',
        lastName: 'Johnson',
        company: 'Stripe',
      });
    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        email: 'bob@linear.app',
        firstName: 'Bob',
        lastName: 'Smith',
        company: 'Linear 100%',
      });
    await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${otherUser.token}`)
      .send({
        email: 'alice@stripe.com',
        firstName: 'Alice',
        lastName: 'Other',
        company: 'Stripe',
      });

    await db()`
      UPDATE leads
      SET stage = 'contacted'
      WHERE user_id = ${user.userId} AND email = 'bob@linear.app'
    `;

    const fullNameSearch = await request(app)
      .get('/leads?q=alice%20johnson')
      .set('authorization', `Bearer ${user.token}`);
    expect(fullNameSearch.status).toBe(200);
    const fullNameLeads = (fullNameSearch.body as { leads: Lead[] }).leads;
    expect(fullNameLeads).toHaveLength(1);
    expect(fullNameLeads[0]?.email).toBe('alice@stripe.com');

    const companyPercentSearch = await request(app)
      .get('/leads?q=100%25')
      .set('authorization', `Bearer ${user.token}`);
    expect(companyPercentSearch.status).toBe(200);
    const percentLeads = (companyPercentSearch.body as { leads: Lead[] }).leads;
    expect(percentLeads).toHaveLength(1);
    expect(percentLeads[0]?.email).toBe('bob@linear.app');

    const emailSearch = await request(app)
      .get('/leads?q=linear.app')
      .set('authorization', `Bearer ${user.token}`);
    expect((emailSearch.body as { leads: Lead[] }).leads).toHaveLength(1);

    const stageFilter = await request(app)
      .get('/leads?stage=contacted')
      .set('authorization', `Bearer ${user.token}`);
    expect(stageFilter.status).toBe(200);
    const contactedLeads = (stageFilter.body as { leads: Lead[] }).leads;
    expect(contactedLeads).toHaveLength(1);
    expect(contactedLeads[0]?.email).toBe('bob@linear.app');

    const combinedFilter = await request(app)
      .get('/leads?stage=new&q=bob')
      .set('authorization', `Bearer ${user.token}`);
    expect((combinedFilter.body as { leads: Lead[] }).leads).toHaveLength(0);

    const badStage = await request(app)
      .get('/leads?stage=bogus')
      .set('authorization', `Bearer ${user.token}`);
    expect(badStage.status).toBe(400);
  });

  it('paginates across 120 rows (including identical timestamps) with zero gaps or repeats', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'paginator@example.com');

    const totalLeads = 120;
    const insertedIds: string[] = [];
    const sharedTimestamp = new Date('2026-12-01T12:00:00.123456Z');

    for (let i = 0; i < totalLeads; i += 1) {
      const createdAt =
        i < 60
          ? sharedTimestamp
          : new Date(sharedTimestamp.getTime() + (i - 59) * 1000);
      const [row] = await db()<{ id: string }[]>`
        INSERT INTO leads (user_id, email, first_name, created_at)
        VALUES (
          ${user.userId},
          ${`lead-${String(i).padStart(3, '0')}@example.com`},
          ${`Lead ${i}`},
          ${createdAt}
        )
        RETURNING id
      `;
      if (!row) {
        throw new Error('Failed to seed lead');
      }
      insertedIds.push(row.id);
    }

    const collectedIds: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    do {
      const url = cursor ? `/leads?limit=17&cursor=${cursor}` : '/leads?limit=17';
      const res = await request(app)
        .get(url)
        .set('authorization', `Bearer ${user.token}`);
      expect(res.status).toBe(200);
      const body = res.body as { leads: Lead[]; nextCursor: string | null };
      for (const lead of body.leads) {
        collectedIds.push(lead.id);
      }
      cursor = body.nextCursor;
      pages += 1;
    } while (cursor !== null);

    expect(pages).toBe(8);
    expect(collectedIds).toHaveLength(totalLeads);
    expect(new Set(collectedIds).size).toBe(totalLeads);
    expect(new Set(collectedIds)).toEqual(new Set(insertedIds));

    const badCursorRes = await request(app)
      .get('/leads?cursor=not-valid-base64')
      .set('authorization', `Bearer ${user.token}`);
    expect(badCursorRes.status).toBe(400);
  });
});
