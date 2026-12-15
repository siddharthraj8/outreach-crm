import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { businessRuleError, notFoundError } from '../lib/errors.js';
import { isAllowedStageTransition, leadStageSchema, type LeadStage } from '../lib/leadStage.js';
import {
  normalizeOptionalText,
  parseLeadId,
  toLead,
  type Lead,
  type LeadRow,
} from './leadService.js';
import { isEmailSuppressed } from './suppressionService.js';
import { dismissOpenTasksForLead } from './taskService.js';

export type LeadEventKind = 'stage_change' | 'message_sent' | 'reply_received' | 'note';

export interface LeadEvent {
  id: string;
  leadId: string;
  kind: LeadEventKind;
  fromStage: LeadStage | null;
  toStage: LeadStage | null;
  templateId: string | null;
  body: string | null;
  createdAt: string;
}

interface LeadEventRow {
  id: string;
  lead_id: string;
  kind: LeadEventKind;
  from_stage: LeadStage | null;
  to_stage: LeadStage | null;
  template_id: string | null;
  body: string | null;
  created_at: Date;
}

const changeStageSchema = z
  .object({
    stage: leadStageSchema,
  })
  .strict();

const createLeadEventSchema = z
  .object({
    kind: z.enum(['message_sent', 'reply_received', 'note']),
    body: z.string().trim().max(10000).nullable().optional(),
    templateId: z.string().uuid('Invalid template ID').nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.kind === 'note') {
      const text = data.body?.trim() ?? '';
      if (text.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['body'],
          message: 'Note body is required',
        });
      }
    }
    if (data.kind !== 'message_sent' && data.templateId !== undefined && data.templateId !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['templateId'],
        message: 'templateId is only allowed for message_sent events',
      });
    }
  });

function toLeadEvent(row: LeadEventRow): LeadEvent {
  return {
    id: row.id,
    leadId: row.lead_id,
    kind: row.kind,
    fromStage: row.from_stage,
    toStage: row.to_stage,
    templateId: row.template_id,
    body: row.body,
    createdAt: row.created_at.toISOString(),
  };
}

export async function changeLeadStage(
  sql: DbClient,
  userId: string,
  rawLeadId: string,
  rawInput: unknown,
): Promise<{ lead: Lead; event: LeadEvent }> {
  const leadId = parseLeadId(rawLeadId);
  const input = changeStageSchema.parse(rawInput);

  return sql.begin(async (tx) => {
    const [existing] = await tx<LeadRow[]>`
      SELECT
        id,
        email,
        first_name,
        last_name,
        company,
        title,
        linkedin_url,
        source,
        stage,
        stage_changed_at,
        created_at
      FROM leads
      WHERE id = ${leadId} AND user_id = ${userId}
      FOR UPDATE
    `;

    if (!existing) {
      throw notFoundError('Lead not found');
    }

    if (!isAllowedStageTransition(existing.stage, input.stage)) {
      throw businessRuleError(`Cannot transition lead from "${existing.stage}" to "${input.stage}"`);
    }

    if (input.stage === 'contacted') {
      const suppressed = await isEmailSuppressed(tx, userId, existing.email);
      if (suppressed) {
        throw businessRuleError('Cannot move a suppressed email to contacted');
      }
    }

    const [eventRow] = await tx<LeadEventRow[]>`
      INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage)
      VALUES (${leadId}, ${userId}, 'stage_change', ${existing.stage}, ${input.stage})
      RETURNING id, lead_id, kind, from_stage, to_stage, template_id, body, created_at
    `;

    const [updatedLead] = await tx<LeadRow[]>`
      UPDATE leads
      SET stage = ${input.stage}, stage_changed_at = now()
      WHERE id = ${leadId} AND user_id = ${userId}
      RETURNING
        id,
        email,
        first_name,
        last_name,
        company,
        title,
        linkedin_url,
        source,
        stage,
        stage_changed_at,
        created_at
    `;

    if (!updatedLead || !eventRow) {
      throw notFoundError('Lead not found');
    }

    if (existing.stage === 'contacted' && input.stage !== 'contacted') {
      await dismissOpenTasksForLead(tx, userId, leadId);
    }

    return {
      lead: toLead(updatedLead),
      event: toLeadEvent(eventRow),
    };
  });
}

export async function logLeadEvent(
  sql: DbClient,
  userId: string,
  rawLeadId: string,
  rawInput: unknown,
): Promise<{ lead: Lead; event: LeadEvent }> {
  const leadId = parseLeadId(rawLeadId);
  const input = createLeadEventSchema.parse(rawInput);
  const body = normalizeOptionalText(input.body);
  const templateId = input.templateId ?? null;

  return sql.begin(async (tx) => {
    const [existing] = await tx<LeadRow[]>`
      SELECT
        id,
        email,
        first_name,
        last_name,
        company,
        title,
        linkedin_url,
        source,
        stage,
        stage_changed_at,
        created_at
      FROM leads
      WHERE id = ${leadId} AND user_id = ${userId}
      FOR UPDATE
    `;

    if (!existing) {
      throw notFoundError('Lead not found');
    }

    if (input.kind === 'message_sent') {
      const suppressed = await isEmailSuppressed(tx, userId, existing.email);
      if (suppressed) {
        throw businessRuleError('Cannot log message sent for a suppressed email');
      }

      if (templateId) {
        const [template] = await tx<{ id: string }[]>`
          SELECT id
          FROM templates
          WHERE id = ${templateId} AND user_id = ${userId}
        `;
        if (!template) {
          throw notFoundError('Template not found');
        }
      }
    }

    const [eventRow] = await tx<LeadEventRow[]>`
      INSERT INTO lead_events (lead_id, user_id, kind, template_id, body)
      VALUES (${leadId}, ${userId}, ${input.kind}, ${templateId}, ${body})
      RETURNING id, lead_id, kind, from_stage, to_stage, template_id, body, created_at
    `;

    if (!eventRow) {
      throw notFoundError('Lead not found');
    }

    let currentLead = existing;
    if (input.kind === 'reply_received' && existing.stage === 'contacted') {
      await tx`
        INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage)
        VALUES (${leadId}, ${userId}, 'stage_change', 'contacted', 'replied')
      `;

      const [updatedLead] = await tx<LeadRow[]>`
        UPDATE leads
        SET stage = 'replied', stage_changed_at = now()
        WHERE id = ${leadId} AND user_id = ${userId}
        RETURNING
          id,
          email,
          first_name,
          last_name,
          company,
          title,
          linkedin_url,
          source,
          stage,
          stage_changed_at,
          created_at
      `;
      if (updatedLead) {
        currentLead = updatedLead;
      }
      await dismissOpenTasksForLead(tx, userId, leadId);
    }

    return {
      lead: toLead(currentLead),
      event: toLeadEvent(eventRow),
    };
  });
}

export async function listLeadEvents(
  sql: DbClient,
  userId: string,
  rawLeadId: string,
): Promise<LeadEvent[]> {
  const leadId = parseLeadId(rawLeadId);

  const [lead] = await sql<{ id: string }[]>`
    SELECT id
    FROM leads
    WHERE id = ${leadId} AND user_id = ${userId}
  `;
  if (!lead) {
    throw notFoundError('Lead not found');
  }

  const rows = await sql<LeadEventRow[]>`
    SELECT id, lead_id, kind, from_stage, to_stage, template_id, body, created_at
    FROM lead_events
    WHERE lead_id = ${leadId} AND user_id = ${userId}
    ORDER BY created_at DESC, id DESC
  `;

  return rows.map(toLeadEvent);
}
