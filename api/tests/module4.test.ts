import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DbClient } from '../src/db/client.js';
import type { LeadStage } from '../src/lib/leadStage.js';
import type { Logger } from '../src/lib/logger.js';
import type { LeadEvent } from '../src/services/leadEventService.js';
import type { Lead } from '../src/services/leadService.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module4-test-jwt-secret-must-be-at-least-32-chars';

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

async function createTestLead(
  app: ReturnType<typeof createApp>,
  token: string,
  email: string,
): Promise<Lead> {
  const res = await request(app)
    .post('/leads')
    .set('authorization', `Bearer ${token}`)
    .send({ email });
  return (res.body as { lead: Lead }).lead;
}

describe('Module 4: Pipeline and Events', () => {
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

  it('enforces user isolation (404) on stage changes, event logging, and timeline reads', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const userA = await registerAndGetToken(app, 'usera@example.com');
    const userB = await registerAndGetToken(app, 'userb@example.com');
    const leadA = await createTestLead(app, userA.token, 'target@acme.com');

    const [templateB] = await db()<{ id: string }[]>`
      INSERT INTO templates (user_id, name, body)
      VALUES (${userB.userId}, 'User B Template', 'Hello')
      RETURNING id
    `;
    if (!templateB) {
      throw new Error('Failed to create template');
    }

    const stageRes = await request(app)
      .post(`/leads/${leadA.id}/stage`)
      .set('authorization', `Bearer ${userB.token}`)
      .send({ stage: 'contacted' });
    expect(stageRes.status).toBe(404);

    const logRes = await request(app)
      .post(`/leads/${leadA.id}/events`)
      .set('authorization', `Bearer ${userB.token}`)
      .send({ kind: 'note', body: 'Sneaky note' });
    expect(logRes.status).toBe(404);

    const timelineRes = await request(app)
      .get(`/leads/${leadA.id}/events`)
      .set('authorization', `Bearer ${userB.token}`);
    expect(timelineRes.status).toBe(404);

    const crossTenantTemplateRes = await request(app)
      .post(`/leads/${leadA.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', templateId: templateB.id, body: 'Hi' });
    expect(crossTenantTemplateRes.status).toBe(404);
  });

  it('allows valid stage transitions and rejects invalid transitions with 422', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'pipeline@example.com');

    const happyLead = await createTestLead(app, user.token, 'happy@acme.com');

    expect(
      (
        await request(app)
          .post(`/leads/${happyLead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'replied' })
      ).status,
    ).toBe(422);

    expect(
      (
        await request(app)
          .post(`/leads/${happyLead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'meeting_booked' })
      ).status,
    ).toBe(422);

    expect(
      (
        await request(app)
          .post(`/leads/${happyLead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'new' })
      ).status,
    ).toBe(422);

    const toContacted = await request(app)
      .post(`/leads/${happyLead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });
    expect(toContacted.status).toBe(200);
    expect((toContacted.body as { lead: Lead }).lead.stage).toBe('contacted');

    expect(
      (
        await request(app)
          .post(`/leads/${happyLead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'meeting_booked' })
      ).status,
    ).toBe(422);

    const toReplied = await request(app)
      .post(`/leads/${happyLead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'replied' });
    expect(toReplied.status).toBe(200);
    expect((toReplied.body as { lead: Lead }).lead.stage).toBe('replied');

    expect(
      (
        await request(app)
          .post(`/leads/${happyLead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'contacted' })
      ).status,
    ).toBe(422);

    const toMeeting = await request(app)
      .post(`/leads/${happyLead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'meeting_booked' });
    expect(toMeeting.status).toBe(200);
    expect((toMeeting.body as { lead: Lead }).lead.stage).toBe('meeting_booked');

    const stagesToOptOut: LeadStage[] = ['new', 'contacted', 'replied', 'meeting_booked'];
    for (const [index, startStage] of stagesToOptOut.entries()) {
      const lead = await createTestLead(app, user.token, `optout${index}@acme.com`);
      if (startStage === 'contacted' || startStage === 'replied' || startStage === 'meeting_booked') {
        await request(app)
          .post(`/leads/${lead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'contacted' });
      }
      if (startStage === 'replied' || startStage === 'meeting_booked') {
        await request(app)
          .post(`/leads/${lead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'replied' });
      }
      if (startStage === 'meeting_booked') {
        await request(app)
          .post(`/leads/${lead.id}/stage`)
          .set('authorization', `Bearer ${user.token}`)
          .send({ stage: 'meeting_booked' });
      }

      const optOutRes = await request(app)
        .post(`/leads/${lead.id}/stage`)
        .set('authorization', `Bearer ${user.token}`)
        .send({ stage: 'not_interested' });
      expect(optOutRes.status).toBe(200);
      expect((optOutRes.body as { lead: Lead }).lead.stage).toBe('not_interested');

      const afterOptOut = await request(app)
        .post(`/leads/${lead.id}/stage`)
        .set('authorization', `Bearer ${user.token}`)
        .send({ stage: 'contacted' });
      expect(afterOptOut.status).toBe(422);

      const sameOptOut = await request(app)
        .post(`/leads/${lead.id}/stage`)
        .set('authorization', `Bearer ${user.token}`)
        .send({ stage: 'not_interested' });
      expect(sameOptOut.status).toBe(422);
    }
  });

  it('prevents suppressed emails from moving to contacted or logging message_sent', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'suppress@example.com');
    const lead = await createTestLead(app, user.token, 'later-suppressed@acme.com');

    await request(app)
      .post('/suppressions')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'later-suppressed@acme.com', reason: 'Opted out' });

    const moveToContacted = await request(app)
      .post(`/leads/${lead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });
    expect(moveToContacted.status).toBe(422);
    expect(moveToContacted.body).toMatchObject({
      error: { code: 'BUSINESS_RULE_VIOLATION' },
    });

    const sendMsg = await request(app)
      .post(`/leads/${lead.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'message_sent', body: 'Should be blocked' });
    expect(sendMsg.status).toBe(422);

    const refreshed = await request(app)
      .get(`/leads/${lead.id}`)
      .set('authorization', `Bearer ${user.token}`);
    expect((refreshed.body as { lead: Lead }).lead.stage).toBe('new');

    const moveToNotInterested = await request(app)
      .post(`/leads/${lead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'not_interested' });
    expect(moveToNotInterested.status).toBe(200);
  });

  it('logs events, auto-moves contacted lead to replied on reply_received, and returns timeline in descending order', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'events@example.com');
    const lead = await createTestLead(app, user.token, 'prospect@acme.com');

    const [template] = await db()<{ id: string }[]>`
      INSERT INTO templates (user_id, name, body)
      VALUES (${user.userId}, 'Intro', 'Hi {{first_name}}')
      RETURNING id
    `;
    if (!template) {
      throw new Error('Failed to create template');
    }

    const emptyNote = await request(app)
      .post(`/leads/${lead.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'note', body: '   ' });
    expect(emptyNote.status).toBe(400);

    const invalidTemplateOnNote = await request(app)
      .post(`/leads/${lead.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'note', body: 'Hello', templateId: template.id });
    expect(invalidTemplateOnNote.status).toBe(400);

    await request(app)
      .post(`/leads/${lead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });

    const sentRes = await request(app)
      .post(`/leads/${lead.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'message_sent', templateId: template.id, body: 'First outreach' });
    expect(sentRes.status).toBe(201);
    expect((sentRes.body as { lead: Lead }).lead.stage).toBe('contacted');

    const noteRes = await request(app)
      .post(`/leads/${lead.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'note', body: 'Met at conference' });
    expect(noteRes.status).toBe(201);

    const replyRes = await request(app)
      .post(`/leads/${lead.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'reply_received', body: 'Sure, let us chat Tuesday' });
    expect(replyRes.status).toBe(201);
    expect((replyRes.body as { lead: Lead }).lead.stage).toBe('replied');

    const timelineRes = await request(app)
      .get(`/leads/${lead.id}/events`)
      .set('authorization', `Bearer ${user.token}`);
    expect(timelineRes.status).toBe(200);

    const events = (timelineRes.body as { events: LeadEvent[] }).events;
    expect(events.map((event) => event.kind)).toEqual([
      'stage_change',
      'reply_received',
      'note',
      'message_sent',
      'stage_change',
      'stage_change',
    ]);
    expect(events[0]).toMatchObject({ fromStage: 'contacted', toStage: 'replied' });
    expect(events[3]).toMatchObject({ kind: 'message_sent', templateId: template.id });
    expect(events[4]).toMatchObject({ fromStage: 'new', toStage: 'contacted' });
    expect(events[5]).toMatchObject({ fromStage: null, toStage: 'new' });
  });

  it('maintains cached leads.stage equal to the latest stage_change event across all leads', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'consistency@example.com');

    await request(app)
      .post('/leads/import')
      .set('authorization', `Bearer ${user.token}`)
      .set('content-type', 'text/csv')
      .send('email\na@co.com\nb@co.com\nc@co.com\nd@co.com');

    const listRes = await request(app)
      .get('/leads')
      .set('authorization', `Bearer ${user.token}`);
    const leads = (listRes.body as { leads: Lead[] }).leads;
    const [leadA, leadB, leadC] = leads;
    if (!leadA || !leadB || !leadC) {
      throw new Error('Expected seeded leads');
    }

    await request(app)
      .post(`/leads/${leadA.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${leadA.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'reply_received', body: 'Interested' });
    await request(app)
      .post(`/leads/${leadA.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'meeting_booked' });

    await request(app)
      .post(`/leads/${leadB.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });

    await request(app)
      .post(`/leads/${leadC.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'not_interested' });

    const mismatches = await db()<
      { id: string; cached_stage: string; latest_event_stage: string | null }[]
    >`
      SELECT
        l.id,
        l.stage AS cached_stage,
        latest.to_stage AS latest_event_stage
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
