import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DbClient } from '../src/db/client.js';
import type { Logger } from '../src/lib/logger.js';
import type { Lead } from '../src/services/leadService.js';
import type { RenderedTemplatePreview, Template } from '../src/services/templateService.js';
import { setupTestDb, truncateAllTables } from './helpers/db.js';

const TEST_JWT_SECRET = 'module5-test-jwt-secret-must-be-at-least-32-chars';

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

describe('Module 5: Templates', () => {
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

  it('creates, lists, reads, updates, deletes templates and rejects duplicate names with 409', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'writer@example.com');

    const createRes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Cold Intro',
        subject: 'Quick note for {{first_name}} at {{company}}',
        body: 'Hi {{first_name}} {{last_name}}, saw you are {{title}} at {{company}}.',
      });
    expect(createRes.status).toBe(201);
    const created = (createRes.body as { template: Template }).template;
    expect(created.name).toBe('Cold Intro');

    const dupRes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Cold Intro',
        body: 'Duplicate body',
      });
    expect(dupRes.status).toBe(409);

    const listRes = await request(app)
      .get('/templates')
      .set('authorization', `Bearer ${user.token}`);
    expect(listRes.status).toBe(200);
    expect((listRes.body as { templates: Template[] }).templates).toHaveLength(1);

    const getRes = await request(app)
      .get(`/templates/${created.id}`)
      .set('authorization', `Bearer ${user.token}`);
    expect(getRes.status).toBe(200);
    expect((getRes.body as { template: Template }).template.id).toBe(created.id);

    const patchRes = await request(app)
      .patch(`/templates/${created.id}`)
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Cold Intro v2',
        subject: null,
        body: 'Hey {{first_name}}, reaching out about {{company}}.',
      });
    expect(patchRes.status).toBe(200);
    const updated = (patchRes.body as { template: Template }).template;
    expect(updated.name).toBe('Cold Intro v2');
    expect(updated.subject).toBeNull();

    await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({ name: 'Follow-up', body: 'Following up, {{first_name}}' });

    const collidePatch = await request(app)
      .patch(`/templates/${created.id}`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ name: 'Follow-up' });
    expect(collidePatch.status).toBe(409);

    const deleteRes = await request(app)
      .delete(`/templates/${created.id}`)
      .set('authorization', `Bearer ${user.token}`);
    expect(deleteRes.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/templates/${created.id}`)
      .set('authorization', `Bearer ${user.token}`);
    expect(afterDelete.status).toBe(404);
  });

  it('rejects unknown template variables on create and update', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'vars@example.com');

    const badBodyCreate = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Bad Body Var',
        body: 'Hi {{first_name}}, sent to {{email}} from {{unknown_field}}.',
      });
    expect(badBodyCreate.status).toBe(400);
    const bodyErr = badBodyCreate.body as { error: { code: string; message: string } };
    expect(bodyErr.error.code).toBe('VALIDATION_ERROR');
    expect(bodyErr.error.message).toContain('{{email}}');
    expect(bodyErr.error.message).toContain('{{unknown_field}}');

    const badSubjectCreate = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Bad Subject Var',
        subject: 'Hello {{nickname}}',
        body: 'Hi {{first_name}}',
      });
    expect(badSubjectCreate.status).toBe(400);
    expect((badSubjectCreate.body as { error: { message: string } }).error.message).toContain(
      '{{nickname}}',
    );

    const emptyVarCreate = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Empty Placeholder',
        body: 'Hi {{}}',
      });
    expect(emptyVarCreate.status).toBe(400);

    const goodCreate = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Valid Template',
        body: 'Hi {{first_name}}',
      });
    const template = (goodCreate.body as { template: Template }).template;

    const badUpdate = await request(app)
      .patch(`/templates/${template.id}`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ body: 'Hi {{phone_number}}' });
    expect(badUpdate.status).toBe(400);
    expect((badUpdate.body as { error: { message: string } }).error.message).toContain(
      '{{phone_number}}',
    );
  });

  it('enforces user isolation (404) across all template and preview endpoints', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const userA = await registerAndGetToken(app, 'usera@example.com');
    const userB = await registerAndGetToken(app, 'userb@example.com');

    const templateARes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ name: 'Shared Name', body: 'Hello {{first_name}}' });
    const templateA = (templateARes.body as { template: Template }).template;

    const templateBRes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${userB.token}`)
      .send({ name: 'Shared Name', body: 'User B template' });
    expect(templateBRes.status).toBe(201);

    const leadARes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userA.token}`)
      .send({ email: 'leada@acme.com', firstName: 'Alice' });
    const leadA = (leadARes.body as { lead: Lead }).lead;

    const leadBRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${userB.token}`)
      .send({ email: 'leadb@acme.com', firstName: 'Bob' });
    const leadB = (leadBRes.body as { lead: Lead }).lead;

    expect(
      (await request(app).get(`/templates/${templateA.id}`).set('authorization', `Bearer ${userB.token}`))
        .status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/templates/${templateA.id}`)
          .set('authorization', `Bearer ${userB.token}`)
          .send({ name: 'Hacked' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/templates/${templateA.id}`)
          .set('authorization', `Bearer ${userB.token}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/templates/${templateA.id}/preview`)
          .set('authorization', `Bearer ${userB.token}`)
          .send({ leadId: leadB.id })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/templates/${templateA.id}/preview`)
          .set('authorization', `Bearer ${userA.token}`)
          .send({ leadId: leadB.id })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/templates/${templateA.id}/preview`)
          .set('authorization', `Bearer ${userA.token}`)
          .send({ leadId: leadA.id })
      ).status,
    ).toBe(200);
  });

  it('renders template preview and fails loudly naming missing lead variables', async () => {
    const app = createApp({ sql: db(), jwtSecret: TEST_JWT_SECRET, logger: createLoggerStub() });
    const user = await registerAndGetToken(app, 'preview@example.com');

    const fullTemplateRes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'Full Outreach',
        subject: 'Intro for {{first_name}} at {{company}}',
        body: 'Hi {{first_name}} {{last_name}}, congrats on being {{title}} at {{company}}!',
      });
    const fullTemplate = (fullTemplateRes.body as { template: Template }).template;

    const shortTemplateRes = await request(app)
      .post('/templates')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        name: 'First Name Only',
        subject: null,
        body: 'Hi {{first_name}}, quick question.',
      });
    const shortTemplate = (shortTemplateRes.body as { template: Template }).template;

    const completeLeadRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        email: 'complete@cash.app',
        firstName: 'Maya',
        lastName: 'Lin',
        company: 'Cash$App',
        title: 'VP Engineering',
      });
    const completeLead = (completeLeadRes.body as { lead: Lead }).lead;

    const partialLeadRes = await request(app)
      .post('/leads')
      .set('authorization', `Bearer ${user.token}`)
      .send({
        email: 'partial@acme.com',
        firstName: 'Sam',
      });
    const partialLead = (partialLeadRes.body as { lead: Lead }).lead;

    const renderedRes = await request(app)
      .post(`/templates/${fullTemplate.id}/preview`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ leadId: completeLead.id });
    expect(renderedRes.status).toBe(200);
    const preview = renderedRes.body as RenderedTemplatePreview;
    expect(preview).toEqual({
      templateId: fullTemplate.id,
      leadId: completeLead.id,
      subject: 'Intro for Maya at Cash$App',
      body: 'Hi Maya Lin, congrats on being VP Engineering at Cash$App!',
    });

    const missingRes = await request(app)
      .post(`/templates/${fullTemplate.id}/preview`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ leadId: partialLead.id });
    expect(missingRes.status).toBe(400);
    const missingBody = missingRes.body as { error: { code: string; message: string } };
    expect(missingBody.error.code).toBe('VALIDATION_ERROR');
    expect(missingBody.error.message).toContain('company');
    expect(missingBody.error.message).toContain('last_name');
    expect(missingBody.error.message).toContain('title');
    expect(missingBody.error.message).not.toContain('first_name');

    const unusedNullsOkRes = await request(app)
      .post(`/templates/${shortTemplate.id}/preview`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ leadId: partialLead.id });
    expect(unusedNullsOkRes.status).toBe(200);
    expect(unusedNullsOkRes.body).toEqual({
      templateId: shortTemplate.id,
      leadId: partialLead.id,
      subject: null,
      body: 'Hi Sam, quick question.',
    });
  });
});
