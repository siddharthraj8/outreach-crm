import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { parseCsvContent, serializeCsv } from '../lib/csv.js';
import { normalizedEmailSchema } from '../lib/email.js';
import { validationError } from '../lib/errors.js';
import type { LeadStage } from '../lib/leadStage.js';
import { buildLeadFilterSql, leadFilterQuerySchema } from './leadService.js';

export type ImportRowStatus =
  | 'imported'
  | 'invalid'
  | 'duplicate_in_file'
  | 'duplicate_existing'
  | 'suppressed';

export interface ImportRowReport {
  rowNumber: number;
  email: string | null;
  status: ImportRowStatus;
  reason: string | null;
  leadId: string | null;
}

export interface ImportLeadsReport {
  summary: {
    totalRows: number;
    imported: number;
    invalid: number;
    duplicateInFile: number;
    duplicateExisting: number;
    suppressed: number;
  };
  rows: ImportRowReport[];
}

type TargetColumn =
  | 'email'
  | 'firstName'
  | 'lastName'
  | 'company'
  | 'title'
  | 'linkedinUrl'
  | 'source';

interface ValidatedImportRow {
  rowNumber: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  title: string | null;
  linkedinUrl: string | null;
  source: string | null;
}

interface ExportLeadRow {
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
}

const HEADER_ALIASES: Record<string, TargetColumn> = {
  email: 'email',
  email_address: 'email',
  e_mail: 'email',
  first_name: 'firstName',
  firstname: 'firstName',
  first: 'firstName',
  last_name: 'lastName',
  lastname: 'lastName',
  last: 'lastName',
  company: 'company',
  company_name: 'company',
  organization: 'company',
  title: 'title',
  job_title: 'title',
  role: 'title',
  linkedin_url: 'linkedinUrl',
  linkedin: 'linkedinUrl',
  linkedin_profile: 'linkedinUrl',
  source: 'source',
  lead_source: 'source',
};

const optionalCsvTextField = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

const csvRowSchema = z.object({
  email: normalizedEmailSchema,
  firstName: optionalCsvTextField,
  lastName: optionalCsvTextField,
  company: optionalCsvTextField,
  title: optionalCsvTextField,
  linkedinUrl: optionalCsvTextField,
  source: optionalCsvTextField,
});

function normalizeHeader(rawHeader: string): string {
  return rawHeader.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function mapColumnIndices(headers: string[]): Map<TargetColumn, number> {
  const columnMap = new Map<TargetColumn, number>();

  headers.forEach((rawHeader, index) => {
    const normalized = normalizeHeader(rawHeader);
    const target = HEADER_ALIASES[normalized];
    if (!target) {
      return;
    }
    if (columnMap.has(target)) {
      throw validationError(`Duplicate column mapping for "${target}"`);
    }
    columnMap.set(target, index);
  });

  if (!columnMap.has('email')) {
    throw validationError('CSV header must include an "email" column');
  }

  return columnMap;
}

function extractField(row: string[], index: number | undefined): string | undefined {
  if (index === undefined) {
    return undefined;
  }
  return row[index];
}

export async function importLeadsCsv(
  sql: DbClient,
  userId: string,
  rawCsv: string,
): Promise<ImportLeadsReport> {
  const parsed = parseCsvContent(rawCsv);
  const columnMap = mapColumnIndices(parsed.headers);

  const reportsByRow = new Map<number, ImportRowReport>();
  const seenEmails = new Set<string>();
  const candidateRows: ValidatedImportRow[] = [];

  for (let index = 0; index < parsed.rows.length; index += 1) {
    const rawRow = parsed.rows[index];
    if (!rawRow) {
      continue;
    }

    const rowNumber = index + 1;
    const rawEmail = extractField(rawRow, columnMap.get('email'));
    const displayEmail = rawEmail?.trim() ? rawEmail.trim().toLowerCase() : null;

    const validation = csvRowSchema.safeParse({
      email: rawEmail ?? '',
      firstName: extractField(rawRow, columnMap.get('firstName')),
      lastName: extractField(rawRow, columnMap.get('lastName')),
      company: extractField(rawRow, columnMap.get('company')),
      title: extractField(rawRow, columnMap.get('title')),
      linkedinUrl: extractField(rawRow, columnMap.get('linkedinUrl')),
      source: extractField(rawRow, columnMap.get('source')),
    });

    if (!validation.success) {
      const reason = validation.error.issues
        .map((issue) => `${issue.path.join('.') || 'row'}: ${issue.message}`)
        .join('; ');
      reportsByRow.set(rowNumber, {
        rowNumber,
        email: displayEmail,
        status: 'invalid',
        reason,
        leadId: null,
      });
      continue;
    }

    const valid = validation.data;
    if (seenEmails.has(valid.email)) {
      reportsByRow.set(rowNumber, {
        rowNumber,
        email: valid.email,
        status: 'duplicate_in_file',
        reason: 'Duplicate email within CSV file',
        leadId: null,
      });
      continue;
    }

    seenEmails.add(valid.email);
    candidateRows.push({
      rowNumber,
      email: valid.email,
      firstName: valid.firstName,
      lastName: valid.lastName,
      company: valid.company,
      title: valid.title,
      linkedinUrl: valid.linkedinUrl,
      source: valid.source,
    });
  }

  await sql.begin(async (tx) => {
    const candidateEmails = candidateRows.map((row) => row.email);
    const suppressedRows =
      candidateEmails.length > 0
        ? await tx<{ email: string }[]>`
            SELECT email
            FROM suppressions
            WHERE user_id = ${userId} AND email = ANY(${tx.array(candidateEmails)}::text[])
          `
        : [];
    const suppressedSet = new Set(suppressedRows.map((row) => row.email));

    const insertableRows: ValidatedImportRow[] = [];
    for (const row of candidateRows) {
      if (suppressedSet.has(row.email)) {
        reportsByRow.set(row.rowNumber, {
          rowNumber: row.rowNumber,
          email: row.email,
          status: 'suppressed',
          reason: 'Email is on suppression list',
          leadId: null,
        });
        continue;
      }
      insertableRows.push(row);
    }

    const insertedRows =
      insertableRows.length > 0
        ? await tx<{ id: string; email: string }[]>`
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
            SELECT
              ${userId}::uuid,
              v.email,
              v.first_name,
              v.last_name,
              v.company,
              v.title,
              v.linkedin_url,
              v.source
            FROM unnest(
              ${tx.array(insertableRows.map((row) => row.email))}::text[],
              ${tx.array(insertableRows.map((row) => row.firstName))}::text[],
              ${tx.array(insertableRows.map((row) => row.lastName))}::text[],
              ${tx.array(insertableRows.map((row) => row.company))}::text[],
              ${tx.array(insertableRows.map((row) => row.title))}::text[],
              ${tx.array(insertableRows.map((row) => row.linkedinUrl))}::text[],
              ${tx.array(insertableRows.map((row) => row.source))}::text[]
            ) AS v(email, first_name, last_name, company, title, linkedin_url, source)
            ON CONFLICT (user_id, email) DO NOTHING
            RETURNING id, email
          `
        : [];

    if (insertedRows.length > 0) {
      await tx`
        INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage)
        SELECT
          lead_id,
          ${userId}::uuid,
          'stage_change',
          NULL,
          'new'
        FROM unnest(${tx.array(insertedRows.map((row) => row.id))}::uuid[]) AS lead_id
      `;
    }

    const insertedIdByEmail = new Map(insertedRows.map((row) => [row.email, row.id]));
    for (const row of insertableRows) {
      const leadId = insertedIdByEmail.get(row.email);
      if (leadId) {
        reportsByRow.set(row.rowNumber, {
          rowNumber: row.rowNumber,
          email: row.email,
          status: 'imported',
          reason: null,
          leadId,
        });
      } else {
        reportsByRow.set(row.rowNumber, {
          rowNumber: row.rowNumber,
          email: row.email,
          status: 'duplicate_existing',
          reason: 'Lead with this email already exists',
          leadId: null,
        });
      }
    }
  });

  const orderedReports = Array.from(reportsByRow.values()).sort(
    (a, b) => a.rowNumber - b.rowNumber,
  );

  const summary = {
    totalRows: orderedReports.length,
    imported: 0,
    invalid: 0,
    duplicateInFile: 0,
    duplicateExisting: 0,
    suppressed: 0,
  };

  for (const report of orderedReports) {
    switch (report.status) {
      case 'imported':
        summary.imported += 1;
        break;
      case 'invalid':
        summary.invalid += 1;
        break;
      case 'duplicate_in_file':
        summary.duplicateInFile += 1;
        break;
      case 'duplicate_existing':
        summary.duplicateExisting += 1;
        break;
      case 'suppressed':
        summary.suppressed += 1;
        break;
    }
  }

  return {
    summary,
    rows: orderedReports,
  };
}

export async function exportLeadsCsv(
  sql: DbClient,
  userId: string,
  rawQuery: unknown,
): Promise<string> {
  const filter = leadFilterQuerySchema.parse(rawQuery);
  const leadFilters = buildLeadFilterSql(sql, filter);

  const rows = await sql<ExportLeadRow[]>`
    SELECT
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
    WHERE user_id = ${userId}
    ${leadFilters}
    ORDER BY created_at DESC, id DESC
  `;

  const headers = [
    'email',
    'first_name',
    'last_name',
    'company',
    'title',
    'linkedin_url',
    'source',
    'stage',
    'stage_changed_at',
    'created_at',
  ] as const;

  const csvRows = rows.map((row) => [
    row.email,
    row.first_name,
    row.last_name,
    row.company,
    row.title,
    row.linkedin_url,
    row.source,
    row.stage,
    row.stage_changed_at.toISOString(),
    row.created_at.toISOString(),
  ]);

  return serializeCsv(headers, csvRows);
}
