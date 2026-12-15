import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DbClient } from '../src/db/client.js';
import type { Logger } from '../src/lib/logger.js';
import type { LeadEvent } from '../src/services/leadEventService.js';
import type { Lead } from '../src/services/leadService.js';
import {
  generateDueFollowUpTasks,
  type OpenTaskItem,
  type TaskRecord,
} from '../src/services/taskService.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module6-test-jwt-secret-must-be-at-least-32-chars';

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

describe('Module 6: Follow-up Tasks', () => {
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

  it('respects wait period with injected now, avoids duplicates on repeat calls, and resets wait clock on new message_sent', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'tasks@example.com');

    await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${user.token}`)
      .send({ followupWaitDays: 3, maxFollowups: 3 });

    const leadRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'prospect@acme.com', firstName: 'Maya', company: 'Acme' });
    const lead = (leadRes.body as { lead: Lead }).lead;

    await request(app)
      .post(`/leads/${lead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });

    const day0 = new Date('2026-12-01T10:00:00.000Z');
    const [msg1] = await db()<{ id: string }[]>`
      INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
      VALUES (${lead.id}, ${user.userId}, 'message_sent', 'First email', ${day0})
      RETURNING id
    `;
    if (!msg1) {
      throw new Error('Failed to insert message_sent event');
    }

    const tooEarly = await generateDueFollowUpTasks(
      db(),
      user.userId,
      new Date('2026-12-04T09:59:59.000Z'),
    );
    expect(tooEarly).toEqual([]);

    const day3Exact = new Date('2026-12-04T10:00:00.000Z');
    const firstGen = await generateDueFollowUpTasks(db(), user.userId, day3Exact);
    expect(firstGen).toHaveLength(1);
    expect(firstGen[0]).toMatchObject({
      leadId: lead.id,
      status: 'open',
      dedupeKey: `${lead.id}:${msg1.id}`,
      dueAt: '2026-12-04T10:00:00.000Z',
    });

    const repeatGen = await generateDueFollowUpTasks(db(), user.userId, day3Exact);
    expect(repeatGen).toEqual([]);

    const day4 = new Date('2026-12-05T10:00:00.000Z');
    const [msg2] = await db()<{ id: string }[]>`
      INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
      VALUES (${lead.id}, ${user.userId}, 'message_sent', 'Follow-up email', ${day4})
      RETURNING id
    `;
    if (!msg2) {
      throw new Error('Failed to insert second message_sent event');
    }

    const day6 = new Date('2026-12-07T10:00:00.000Z');
    expect(await generateDueFollowUpTasks(db(), user.userId, day6)).toEqual([]);

    const day7 = new Date('2026-12-08T10:00:00.000Z');
    const secondGen = await generateDueFollowUpTasks(db(), user.userId, day7);
    expect(secondGen).toHaveLength(1);
    expect(secondGen[0]?.dedupeKey).toBe(`${lead.id}:${msg2.id}`);
  });

  it('skips suppressed leads and enforces max_followups cap', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'limits@example.com');

    await request(app)
      .patch('/settings')
      .set('authorization', `Bearer ${user.token}`)
      .send({ followupWaitDays: 2, maxFollowups: 2 });

    const suppressedLeadRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'optedout@acme.com' });
    const suppressedLead = (suppressedLeadRes.body as { lead: Lead }).lead;

    await request(app)
      .post(`/leads/${suppressedLead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });

    await db()`
      INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
      VALUES (${suppressedLead.id}, ${user.userId}, 'message_sent', 'Sent before opt-out', '2026-11-01T10:00:00Z')
    `;

    await request(app)
      .post('/suppressions')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'optedout@acme.com', reason: 'Unsubscribed' });

    const cappedLeadRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'capped@acme.com' });
    const cappedLead = (cappedLeadRes.body as { lead: Lead }).lead;

    await request(app)
      .post(`/leads/${cappedLead.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });

    await db()`
      INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
      VALUES (${cappedLead.id}, ${user.userId}, 'message_sent', 'Touch 1', '2026-11-01T10:00:00Z')
    `;
    const first = await generateDueFollowUpTasks(
      db(),
      user.userId,
      new Date('2026-11-05T10:00:00Z'),
    );
    expect(first).toHaveLength(1);
    expect(first[0]?.leadId).toBe(cappedLead.id);

    await db()`
      INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
      VALUES (${cappedLead.id}, ${user.userId}, 'message_sent', 'Touch 2', '2026-11-06T10:00:00Z')
    `;
    const second = await generateDueFollowUpTasks(
      db(),
      user.userId,
      new Date('2026-11-10T10:00:00Z'),
    );
    expect(second).toHaveLength(1);
    expect(second[0]?.leadId).toBe(cappedLead.id);

    await db()`
      INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
      VALUES (${cappedLead.id}, ${user.userId}, 'message_sent', 'Touch 3', '2026-11-12T10:00:00Z')
    `;
    const third = await generateDueFollowUpTasks(
      db(),
      user.userId,
      new Date('2026-11-20T10:00:00Z'),
    );
    expect(third).toEqual([]);

    const suppressedTasks = await db()<{ id: string }[]>`
      SELECT id FROM tasks WHERE user_id = ${user.userId} AND lead_id = ${suppressedLead.id}
    `;
    expect(suppressedTasks).toEqual([]);
  });

  it('dismisses open tasks when moving a lead out of contacted via stage change or reply_received', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'dismiss@example.com');

    const leadARes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'leada@acme.com' });
    const leadA = (leadARes.body as { lead: Lead }).lead;

    const leadBRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({ email: 'leadb@acme.com' });
    const leadB = (leadBRes.body as { lead: Lead }).lead;

    await request(app)
      .post(`/leads/${leadA.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });
    await request(app)
      .post(`/leads/${leadB.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'contacted' });

    await db()`
      INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
      VALUES
        (${leadA.id}, ${user.userId}, 'message_sent', 'Hi A', '2026-11-01T10:00:00Z'),
        (${leadB.id}, ${user.userId}, 'message_sent', 'Hi B', '2026-11-01T10:00:00Z')
    `;

    const firstGet = await request(app)
      .get('/tasks')
      .set('authorization', `Bearer ${user.token}`);
    expect(firstGet.status).toBe(200);
    expect((firstGet.body as { tasks: OpenTaskItem[] }).tasks).toHaveLength(2);

    const secondGet = await request(app)
      .get('/tasks')
      .set('authorization', `Bearer ${user.token}`);
    expect(secondGet.status).toBe(200);
    expect((secondGet.body as { tasks: OpenTaskItem[] }).tasks).toHaveLength(2);

    const allTasksBefore = await db()<{ count: string }[]>`
      SELECT count(*)::text AS count FROM tasks WHERE user_id = ${user.userId}
    `;
    expect(allTasksBefore[0]?.count).toBe('2');

    await request(app)
      .post(`/leads/${leadA.id}/stage`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ stage: 'not_interested' });

    await request(app)
      .post(`/leads/${leadB.id}/events`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ kind: 'reply_received', body: 'Replied!' });

    const afterDismissGet = await request(app)
      .get('/tasks')
      .set('authorization', `Bearer ${user.token}`);
    expect(afterDismissGet.status).toBe(200);
    expect((afterDismissGet.body as { tasks: OpenTaskItem[] }).tasks).toHaveLength(0);

    const dbStatuses = await db()<{ lead_id: string; status: string }[]>`
      SELECT lead_id, status FROM tasks WHERE user_id = ${user.userId} ORDER BY lead_id
    `;
    expect(dbStatuses.every((row) => row.status === 'dismissed')).toBe(true);
  });

  it('updates task status via PATCH /tasks/:id and enforces user isolation (404)', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const userA = await registerAndGetToken(app, 'usera@example.com');
    const userB = await registerAndGetToken(app, 'userb@example.com');

    const leadARes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'client@acme.com', firstName: 'Client' });
    const leadA = (leadARes.body as { lead: Lead }).lead;

    await request(app)
      .post(`/leads/${leadA.id}/stage`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ stage: 'contacted' });

    const eventRes = await request(app)
      .post(`/leads/${leadA.id}/events`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ kind: 'message_sent', body: 'Hello' });
    const event = (eventRes.body as { event: LeadEvent }).event;

    await db()`
      UPDATE lead_events
      SET created_at = '2026-11-01T10:00:00Z'
      WHERE id = ${event.id}
    `;

    const listA = await request(app)
      .get('/tasks')
      .set('authorization', `Bearer ${userA.token}`);
    expect(listA.status).toBe(200);
    const tasksA = (listA.body as { tasks: OpenTaskItem[] }).tasks;
    expect(tasksA).toHaveLength(1);
    const taskA = tasksA[0];
    if (!taskA) {
      throw new Error('Expected generated task');
    }
    expect(taskA.lead).toMatchObject({
      email: 'client@acme.com',
      firstName: 'Client',
      stage: 'contacted',
    });

    const listB = await request(app)
      .get('/tasks')
      .set('authorization', `Bearer ${userB.token}`);
    expect((listB.body as { tasks: OpenTaskItem[] }).tasks).toHaveLength(0);

    const crossPatch = await request(app)
      .patch(`/tasks/${taskA.id}`)
      .set('authorization', `Bearer ${userB.token}`)
      .send({ status: 'done' });
    expect(crossPatch.status).toBe(404);

    const invalidStatus = await request(app)
      .patch(`/tasks/${taskA.id}`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ status: 'open' });
    expect(invalidStatus.status).toBe(400);

    const donePatch = await request(app)
      .patch(`/tasks/${taskA.id}`)
      .set('authorization', `Bearer ${userA.token}`)
      .send({ status: 'done' });
    expect(donePatch.status).toBe(200);
    expect((donePatch.body as { task: TaskRecord }).task.status).toBe('done');

    const afterDone = await request(app)
      .get('/tasks')
      .set('authorization', `Bearer ${userA.token}`);
    expect((afterDone.body as { tasks: OpenTaskItem[] }).tasks).toHaveLength(0);
  });
});
