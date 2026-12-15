import { z } from 'zod';
import type { DbClient, QueryExecutor } from '../db/client.js';
import { normalizedEmailSchema } from '../lib/email.js';
import {
  businessRuleError,
  conflictError,
  notFoundError,
  validationError,
} from '../lib/errors.js';
import { leadStageSchema, type LeadStage } from '../lib/leadStage.js';
import { isEmailSuppressed } from './suppressionService.js';

export interface Lead {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  title: string | null;
  linkedinUrl: string | null;
  source: string | null;
  stage: LeadStage;
  stageChangedAt: string;
  createdAt: string;
}

export interface LeadListResult {
  leads: Lead[];
  nextCursor: string | null;
}

export interface LeadRow {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  title: string | null;
  linkedin_url: string | null;
  source: string | null;
  stage: LeadStage;
  stage_changed_at: Date;
  created_at: Date;
  created_at_cursor?: string;
}

const uuidSchema = z.string().uuid('Invalid lead ID');

const optionalTextField = z.string().trim().max(500).nullable().optional();

const createLeadSchema = z
  .object({
    email: normalizedEmailSchema,
    firstName: optionalTextField,
    lastName: optionalTextField,
    company: optionalTextField,
    title: optionalTextField,
    linkedinUrl: optionalTextField,
    source: optionalTextField,
  })
  .strict();

const updateLeadSchema = z
  .object({
    email: normalizedEmailSchema.optional(),
    firstName: optionalTextField,
    lastName: optionalTextField,
    company: optionalTextField,
    title: optionalTextField,
    linkedinUrl: optionalTextField,
    source: optionalTextField,
  })
  .strict()
  .refine(
    (data) =>
      data.email !== undefined ||
      data.firstName !== undefined ||
      data.lastName !== undefined ||
      data.company !== undefined ||
      data.title !== undefined ||
      data.linkedinUrl !== undefined ||
      data.source !== undefined,
    'At least one lead field must be provided',
  );

export const leadFilterQuerySchema = z.object({
  q: z.string().trim().optional(),
  stage: leadStageSchema.optional(),
});

const listLeadsQuerySchema = leadFilterQuerySchema.extend({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export function buildLeadFilterSql(
  sql: QueryExecutor,
  filter: { q?: string | undefined; stage?: LeadStage | undefined },
) {
  const trimmedSearch = filter.q && filter.q.length > 0 ? filter.q : null;
  const searchPattern = trimmedSearch ? `%${escapeLikePattern(trimmedSearch)}%` : null;

  const stageFilter = filter.stage ? sql`AND stage = ${filter.stage}` : sql``;
  const searchFilter = searchPattern
    ? sql`AND (
        email ILIKE ${searchPattern} ESCAPE '!'
        OR COALESCE(first_name, '') ILIKE ${searchPattern} ESCAPE '!'
        OR COALESCE(last_name, '') ILIKE ${searchPattern} ESCAPE '!'
        OR TRIM(COALESCE(first_name, '') || ' ' || COALESCE(last_name, '')) ILIKE ${searchPattern} ESCAPE '!'
        OR COALESCE(company, '') ILIKE ${searchPattern} ESCAPE '!'
      )`
    : sql``;

  return sql`${stageFilter} ${searchFilter}`;
}

const cursorPayloadSchema = z.object({
  createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/),
  id: z.string().uuid(),
});

export function toLead(row: LeadRow): Lead {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    company: row.company,
    title: row.title,
    linkedinUrl: row.linkedin_url,
    source: row.source,
    stage: row.stage,
    stageChangedAt: row.stage_changed_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

export function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseLeadId(rawId: string): string {
  const result = uuidSchema.safeParse(rawId);
  if (!result.success) {
    throw validationError('Invalid lead ID');
  }
  return result.data;
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), 'utf8').toString('base64url');
}

function decodeCursor(rawCursor: string): { createdAt: string; id: string } {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(decoded);
    const result = cursorPayloadSchema.safeParse(parsed);
    if (!result.success) {
      throw validationError('Invalid pagination cursor');
    }
    return result.data;
  } catch (error) {
    if (error instanceof Error && error.name === 'AppError') {
      throw error;
    }
    throw validationError('Invalid pagination cursor');
  }
}

function escapeLikePattern(value: string): string {
  return value.replace(/[!%_]/g, '!$&');
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export async function createLead(
  sql: DbClient,
  userId: string,
  rawInput: unknown,
): Promise<Lead> {
  const input = createLeadSchema.parse(rawInput);

  const created = await sql.begin(async (tx) => {
    const suppressed = await isEmailSuppressed(tx, userId, input.email);
    if (suppressed) {
      throw businessRuleError('Cannot create lead for a suppressed email');
    }

    const [inserted] = await tx<LeadRow[]>`
      INSERT INTO leads (
        user_id,
        email,
        first_name,
        last_name,
        company,
        title,
        linkedin_url,
        source
      )
      VALUES (
        ${userId},
        ${input.email},
        ${normalizeOptionalText(input.firstName)},
        ${normalizeOptionalText(input.lastName)},
        ${normalizeOptionalText(input.company)},
        ${normalizeOptionalText(input.title)},
        ${normalizeOptionalText(input.linkedinUrl)},
        ${normalizeOptionalText(input.source)}
      )
      ON CONFLICT (user_id, email) DO NOTHING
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

    if (!inserted) {
      throw conflictError('A lead with this email already exists');
    }

    await tx`
      INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage)
      VALUES (${inserted.id}, ${userId}, 'stage_change', NULL, ${inserted.stage})
    `;

    return inserted;
  });

  return toLead(created);
}

export async function getLeadById(
  sql: DbClient,
  userId: string,
  rawLeadId: string,
): Promise<Lead> {
  const leadId = parseLeadId(rawLeadId);

  const [row] = await sql<LeadRow[]>`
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
  `;

  if (!row) {
    throw notFoundError('Lead not found');
  }

  return toLead(row);
}

export async function updateLead(
  sql: DbClient,
  userId: string,
  rawLeadId: string,
  rawInput: unknown,
): Promise<Lead> {
  const leadId = parseLeadId(rawLeadId);
  const input = updateLeadSchema.parse(rawInput);

  const updated = await sql.begin(async (tx) => {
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

    const nextEmail = input.email ?? existing.email;
    if (input.email !== undefined) {
      const suppressed = await isEmailSuppressed(tx, userId, nextEmail);
      if (suppressed) {
        throw businessRuleError('Cannot update lead to a suppressed email');
      }
    }

    const nextFirstName =
      input.firstName !== undefined ? normalizeOptionalText(input.firstName) : existing.first_name;
    const nextLastName =
      input.lastName !== undefined ? normalizeOptionalText(input.lastName) : existing.last_name;
    const nextCompany =
      input.company !== undefined ? normalizeOptionalText(input.company) : existing.company;
    const nextTitle =
      input.title !== undefined ? normalizeOptionalText(input.title) : existing.title;
    const nextLinkedinUrl =
      input.linkedinUrl !== undefined
        ? normalizeOptionalText(input.linkedinUrl)
        : existing.linkedin_url;
    const nextSource =
      input.source !== undefined ? normalizeOptionalText(input.source) : existing.source;

    try {
      const [row] = await tx<LeadRow[]>`
        UPDATE leads
        SET
          email = ${nextEmail},
          first_name = ${nextFirstName},
          last_name = ${nextLastName},
          company = ${nextCompany},
          title = ${nextTitle},
          linkedin_url = ${nextLinkedinUrl},
          source = ${nextSource}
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

      if (!row) {
        throw notFoundError('Lead not found');
      }

      return row;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflictError('A lead with this email already exists');
      }
      throw error;
    }
  });

  return toLead(updated);
}

export async function listLeads(
  sql: DbClient,
  userId: string,
  rawQuery: unknown,
): Promise<LeadListResult> {
  const query = listLeadsQuerySchema.parse(rawQuery);
  const decodedCursor = query.cursor ? decodeCursor(query.cursor) : null;
  const leadFilters = buildLeadFilterSql(sql, query);
  const cursorFilter = decodedCursor
    ? sql`AND (created_at, id) < (${decodedCursor.createdAt}::timestamptz, ${decodedCursor.id}::uuid)`
    : sql``;

  const rows = await sql<LeadRow[]>`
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
      created_at,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
    FROM leads
    WHERE user_id = ${userId}
    ${leadFilters}
    ${cursorFilter}
    ORDER BY created_at DESC, id DESC
    LIMIT ${query.limit + 1}
  `;

  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow?.created_at_cursor
      ? encodeCursor(lastRow.created_at_cursor, lastRow.id)
      : null;

  return {
    leads: pageRows.map(toLead),
    nextCursor,
  };
}
