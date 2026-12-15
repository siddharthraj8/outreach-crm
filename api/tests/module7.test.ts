import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DbClient } from '../src/db/client.js';
import type { Logger } from '../src/lib/logger.js';
import type { AnalyticsSummary } from '../src/services/analyticsService.js';
import type { Lead } from '../src/services/leadService.js';
import type { Template } from '../src/services/templateService.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module7-test-jwt-secret-must-be-at-least-32-chars';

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

function collectPlanDetails(node: unknown): { nodeTypes: string[]; indexNames: string[] } {
  const nodeTypes: string[] = [];
  const indexNames: string[] = [];

  function walk(value: unknown): void {
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item);
      }
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    const record = value as Record<string, unknown>;
    if (typeof record['Node Type'] === 'string') {
      nodeTypes.push(record['Node Type']);
    }
    if (typeof record['Index Name'] === 'string') {
      indexNames.push(record['Index Name']);
    }
    if (record.Plan !== undefined) {
      walk(record.Plan);
    }
    if (record.Plans !== undefined) {
      walk(record.Plans);
    }
  }

  walk(node);
  return { nodeTypes, indexNames };
}

describe('Module 7: Analytics', () => {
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

  it('returns zeroed analytics when user has no leads or events and requires auth', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    expect((await request(app).get('/analytics')).status).toBe(401);

    const user = await registerAndGetToken(app, 'empty@example.com');
    const res = await request(app)
      .get('/analytics')
      .set('authorization', `Bearer ${user.token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      funnel: {
        new: 0,
        contacted: 0,
        replied: 0,
        meeting_booked: 0,
        not_interested: 0,
      },
      totalLeads: 0,
      sentLeads: 0,
      repliedLeads: 0,
      meetingBookedLeads: 0,
      replyRate: 0,
      meetingRate: 0,
      byTemplate: [],
    });
  });

  it('matches a hand-computed fixture dataset and isolates analytics per user', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const userA = await registerAndGetToken(app, 'analyst@example.com');
    const userB = await registerAndGetToken(app, 'other@example.com');

    const tplARes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ name: 'Cold Intro', body: 'Hello' });
    const tplA = (tplARes.body as { template: Template }).template;

    const tplBRes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ name: 'Case Study', body: 'Case study' });
    const tplB = (tplBRes.body as { template: Template }).template;

    const createLead = async (token: string, email: string): Promise<Lead> => {
      const res = await request(app)
        .post('/leads')
        .set('authorization', `Bearer ${token}`)
        .send({ email });
      return (res.body as { lead: Lead }).lead;
    };

    await createLead(userA.token, 'lead1@acme.com');

    const lead2 = await createLead(userA.token, 'lead2@acme.com');
    await request(app)
      .post(`/leads/${lead2.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${lead2.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', templateId: tplA.id, body: 'First touch A' });
    await request(app)
      .post(`/leads/${lead2.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', templateId: tplB.id, body: 'Follow-up B' });
    await request(app)
      .post(`/leads/${lead2.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'not_interested' });

    const lead3 = await createLead(userA.token, 'lead3@acme.com');
    await request(app)
      .post(`/leads/${lead3.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${lead3.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', templateId: tplA.id, body: 'Touch A' });
    await request(app)
      .post(`/leads/${lead3.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'reply_received', body: 'Tell me more' });

    const lead4 = await createLead(userA.token, 'lead4@acme.com');
    await request(app)
      .post(`/leads/${lead4.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${lead4.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', templateId: tplA.id, body: 'Touch A' });
    await request(app)
      .post(`/leads/${lead4.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'reply_received', body: 'Yes' });
    await request(app)
      .post(`/leads/${lead4.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'meeting_booked' });
    await request(app)
      .post(`/leads/${lead4.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'not_interested' });

    const lead5 = await createLead(userA.token, 'lead5@acme.com');
    await request(app)
      .post(`/leads/${lead5.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${lead5.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', templateId: tplB.id, body: 'Touch B' });
    await request(app)
      .post(`/leads/${lead5.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'reply_received', body: 'Book it' });
    await request(app)
      .post(`/leads/${lead5.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'meeting_booked' });

    const lead6 = await createLead(userA.token, 'lead6@acme.com');
    await request(app)
      .post(`/leads/${lead6.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${lead6.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', body: 'Custom no-template email' });

    const otherLead = await createLead(userB.token, 'other@acme.com');
    await request(app)
      .post(`/leads/${otherLead.id}/stage`)
      .set('authorization', `Bearer ${userB.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${otherLead.id}/events`)
      .set('authorization', `Bearer ${userB.token}`)
      .send({ kind: 'message_sent', body: 'Other user msg' });

    const resA = await request(app)
      .get('/analytics')
      .set('authorization', `Bearer ${userA.token}`);
    expect(resA.status).toBe(200);
    const analyticsA = resA.body as AnalyticsSummary;

    expect(analyticsA.funnel).toEqual({
      new: 1,
      contacted: 1,
      replied: 1,
      meeting_booked: 1,
      not_interested: 2,
    });
    expect(analyticsA.totalLeads).toBe(6);
    expect(analyticsA.sentLeads).toBe(5);
    expect(analyticsA.repliedLeads).toBe(3);
    expect(analyticsA.meetingBookedLeads).toBe(2);
    expect(analyticsA.replyRate).toBeCloseTo(0.6, 6);
    expect(analyticsA.meetingRate).toBeCloseTo(0.4, 6);

    expect(analyticsA.byTemplate).toHaveLength(3);
    const byId = new Map(analyticsA.byTemplate.map((row) => [row.templateId, row]));

    expect(byId.get(tplA.id)).toMatchObject({
      templateId: tplA.id,
      templateName: 'Cold Intro',
      sentLeads: 3,
      repliedLeads: 2,
      meetingBookedLeads: 1,
    });
    expect(byId.get(tplA.id)?.replyRate).toBeCloseTo(2 / 3, 6);
    expect(byId.get(tplA.id)?.meetingRate).toBeCloseTo(1 / 3, 6);

    expect(byId.get(tplB.id)).toMatchObject({
      templateId: tplB.id,
      templateName: 'Case Study',
      sentLeads: 1,
      repliedLeads: 1,
      meetingBookedLeads: 1,
      replyRate: 1,
      meetingRate: 1,
    });

    expect(byId.get(null)).toMatchObject({
      templateId: null,
      templateName: null,
      sentLeads: 1,
      repliedLeads: 0,
      meetingBookedLeads: 0,
      replyRate: 0,
      meetingRate: 0,
    });
  });

  it('uses indexes in EXPLAIN plans on a 50,000-lead seeded dataset', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const targetUser = await registerAndGetToken(app, 'scale@example.com');
    const backgroundUser = await registerAndGetToken(app, 'background@example.com');

    await db()`
      INSERT INTO leads (user_id, email, stage)
      SELECT
        CASE WHEN g <= 10000 THEN ${targetUser.userId}::uuid ELSE ${backgroundUser.userId}::uuid END,
        'scale-' || g || '@example.com',
        (ARRAY['new', 'contacted', 'replied', 'meeting_booked', 'not_interested'])[1 + (g % 5)]
      FROM generate_series(1, 50000) AS g
    `;

    await db()`
      INSERT INTO lead_events (lead_id, user_id, kind, to_stage)
      SELECT
        l.id,
        l.user_id,
        CASE WHEN l.stage = 'new' THEN 'stage_change' ELSE 'message_sent' END,
        CASE WHEN l.stage = 'new' THEN 'new' ELSE NULL END
      FROM leads l
    `;

    await db().unsafe('VACUUM ANALYZE leads, lead_events');

    const funnelExplain = await db()<{ 'QUERY PLAN': unknown }[]>`
      EXPLAIN (FORMAT JSON)
      SELECT stage, count(*)::int AS count
      FROM leads
      WHERE user_id = ${targetUser.userId}
      GROUP BY stage
    `;
    const funnelPlan = collectPlanDetails(funnelExplain[0]?.['QUERY PLAN']);
    expect(funnelPlan.indexNames).toContain('leads_user_stage_idx');
    expect(funnelPlan.nodeTypes).not.toContain('Seq Scan');

    const eventsExplain = await db()<{ 'QUERY PLAN': unknown }[]>`
      EXPLAIN (FORMAT JSON)
      WITH first_sent AS (
        SELECT DISTINCT ON (lead_id)
          lead_id,
          template_id
        FROM lead_events
        WHERE user_id = ${targetUser.userId} AND kind = 'message_sent'
        ORDER BY lead_id, created_at ASC, id ASC
      ),
      replied_leads AS (
        SELECT DISTINCT lead_id
        FROM lead_events
        WHERE user_id = ${targetUser.userId} AND kind = 'reply_received'
      ),
      booked_leads AS (
        SELECT DISTINCT lead_id
        FROM lead_events
        WHERE user_id = ${targetUser.userId} AND kind = 'stage_change' AND to_stage = 'meeting_booked'
      )
      SELECT
        fs.template_id,
        count(*)::int AS sent_leads,
        count(rl.lead_id)::int AS replied_leads,
        count(bl.lead_id)::int AS meeting_booked_leads
      FROM first_sent fs
      LEFT JOIN replied_leads rl ON rl.lead_id = fs.lead_id
      LEFT JOIN booked_leads bl ON bl.lead_id = fs.lead_id
      GROUP BY fs.template_id
    `;
    const eventsPlan = collectPlanDetails(eventsExplain[0]?.['QUERY PLAN']);
    expect(eventsPlan.indexNames).toContain('events_user_kind_idx');
    expect(eventsPlan.nodeTypes).not.toContain('Seq Scan');

    const analyticsRes = await request(app)
      .get('/analytics')
      .set('authorization', `Bearer ${targetUser.token}`);
    expect(analyticsRes.status).toBe(200);
    const summary = analyticsRes.body as AnalyticsSummary;
    expect(summary.totalLeads).toBe(10000);
    expect(summary.sentLeads).toBe(8000);
  }, 30000);
});
