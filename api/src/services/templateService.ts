import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { conflictError, notFoundError, validationError } from '../lib/errors.js';
import { renderTemplateText, validateTemplateVariables } from '../lib/templateRenderer.js';
import { normalizeOptionalText } from './leadService.js';

export interface Template {
  id: string;
  name: string;
  subject: string | null;
  body: string;
  createdAt: string;
}

export interface RenderedTemplatePreview {
  templateId: string;
  leadId: string;
  subject: string | null;
  body: string;
}

interface TemplateRow {
  id: string;
  name: string;
  subject: string | null;
  body: string;
  created_at: Date;
}

interface LeadVariableRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  title: string | null;
}

const uuidSchema = z.string().uuid('Invalid template ID');

const createTemplateSchema = z
  .object({
    name: z.string().trim().min(1, 'Template name is required').max(200),
    subject: z.string().trim().max(500).nullable().optional(),
    body: z.string().trim().min(1, 'Template body is required').max(20000),
  })
  .strict();

const updateTemplateSchema = z
  .object({
    name: z.string().trim().min(1, 'Template name cannot be empty').max(200).optional(),
    subject: z.string().trim().max(500).nullable().optional(),
    body: z.string().trim().min(1, 'Template body cannot be empty').max(20000).optional(),
  })
  .strict()
  .refine(
    (data) => data.name !== undefined || data.subject !== undefined || data.body !== undefined,
    'At least one template field must be provided',
  );

const previewTemplateSchema = z
  .object({
    leadId: z.string().uuid('Invalid lead ID'),
  })
  .strict();

function parseTemplateId(rawId: string): string {
  const result = uuidSchema.safeParse(rawId);
  if (!result.success) {
    throw validationError('Invalid template ID');
  }
  return result.data;
}

function toTemplate(row: TemplateRow): Template {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    body: row.body,
    createdAt: row.created_at.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export async function listTemplates(sql: DbClient, userId: string): Promise<Template[]> {
  const rows = await sql<TemplateRow[]>`
    SELECT id, name, subject, body, created_at
    FROM templates
    WHERE user_id = ${userId}
    ORDER BY created_at DESC, name ASC
  `;
  return rows.map(toTemplate);
}

export async function getTemplateById(
  sql: DbClient,
  userId: string,
  rawTemplateId: string,
): Promise<Template> {
  const templateId = parseTemplateId(rawTemplateId);
  const [row] = await sql<TemplateRow[]>`
    SELECT id, name, subject, body, created_at
    FROM templates
    WHERE id = ${templateId} AND user_id = ${userId}
  `;
  if (!row) {
    throw notFoundError('Template not found');
  }
  return toTemplate(row);
}

export async function createTemplate(
  sql: DbClient,
  userId: string,
  rawInput: unknown,
): Promise<Template> {
  const input = createTemplateSchema.parse(rawInput);
  const subject = normalizeOptionalText(input.subject);

  validateTemplateVariables(subject, input.body);

  const [created] = await sql<TemplateRow[]>`
    INSERT INTO templates (user_id, name, subject, body)
    VALUES (${userId}, ${input.name}, ${subject}, ${input.body})
    ON CONFLICT (user_id, name) DO NOTHING
    RETURNING id, name, subject, body, created_at
  `;

  if (!created) {
    throw conflictError('A template with this name already exists');
  }

  return toTemplate(created);
}

export async function updateTemplate(
  sql: DbClient,
  userId: string,
  rawTemplateId: string,
  rawInput: unknown,
): Promise<Template> {
  const templateId = parseTemplateId(rawTemplateId);
  const input = updateTemplateSchema.parse(rawInput);

  const updated = await sql.begin(async (tx) => {
    const [existing] = await tx<TemplateRow[]>`
      SELECT id, name, subject, body, created_at
      FROM templates
      WHERE id = ${templateId} AND user_id = ${userId}
      FOR UPDATE
    `;

    if (!existing) {
      throw notFoundError('Template not found');
    }

    const nextName = input.name ?? existing.name;
    const nextSubject =
      input.subject !== undefined ? normalizeOptionalText(input.subject) : existing.subject;
    const nextBody = input.body ?? existing.body;

    validateTemplateVariables(nextSubject, nextBody);

    try {
      const [row] = await tx<TemplateRow[]>`
        UPDATE templates
        SET name = ${nextName}, subject = ${nextSubject}, body = ${nextBody}
        WHERE id = ${templateId} AND user_id = ${userId}
        RETURNING id, name, subject, body, created_at
      `;
      if (!row) {
        throw notFoundError('Template not found');
      }
      return row;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflictError('A template with this name already exists');
      }
      throw error;
    }
  });

  return toTemplate(updated);
}

export async function deleteTemplate(
  sql: DbClient,
  userId: string,
  rawTemplateId: string,
): Promise<{ id: string }> {
  const templateId = parseTemplateId(rawTemplateId);

  const [deleted] = await sql<{ id: string }[]>`
    DELETE FROM templates
    WHERE id = ${templateId} AND user_id = ${userId}
    RETURNING id
  `;

  if (!deleted) {
    throw notFoundError('Template not found');
  }

  return { id: deleted.id };
}

export async function previewTemplate(
  sql: DbClient,
  userId: string,
  rawTemplateId: string,
  rawInput: unknown,
): Promise<RenderedTemplatePreview> {
  const templateId = parseTemplateId(rawTemplateId);
  const input = previewTemplateSchema.parse(rawInput);

  const [template] = await sql<TemplateRow[]>`
    SELECT id, name, subject, body, created_at
    FROM templates
    WHERE id = ${templateId} AND user_id = ${userId}
  `;
  if (!template) {
    throw notFoundError('Template not found');
  }

  const [lead] = await sql<LeadVariableRow[]>`
    SELECT id, first_name, last_name, company, title
    FROM leads
    WHERE id = ${input.leadId} AND user_id = ${userId}
  `;
  if (!lead) {
    throw notFoundError('Lead not found');
  }

  const rendered = renderTemplateText(
    { subject: template.subject, body: template.body },
    {
      first_name: lead.first_name,
      last_name: lead.last_name,
      company: lead.company,
      title: lead.title,
    },
  );

  return {
    templateId: template.id,
    leadId: lead.id,
    subject: rendered.subject,
    body: rendered.body,
  };
}
