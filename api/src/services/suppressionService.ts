import { z } from 'zod';
import type { DbClient, QueryExecutor } from '../db/client.js';
import { normalizedEmailSchema, normalizeEmail } from '../lib/email.js';
import { conflictError, notFoundError } from '../lib/errors.js';

export interface Suppression {
  email: string;
  reason: string | null;
  createdAt: string;
}

interface SuppressionRow {
  email: string;
  reason: string | null;
  created_at: Date;
}

const createSuppressionSchema = z
  .object({
    email: normalizedEmailSchema,
    reason: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

function toSuppression(row: SuppressionRow): Suppression {
  return {
    email: row.email,
    reason: row.reason,
    createdAt: row.created_at.toISOString(),
  };
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function isEmailSuppressed(
  sql: QueryExecutor,
  userId: string,
  normalizedEmail: string,
): Promise<boolean> {
  const [row] = await sql<{ email: string }[]>`
    SELECT email
    FROM suppressions
    WHERE user_id = ${userId} AND email = ${normalizedEmail}
  `;
  return row !== undefined;
}

export async function listSuppressions(sql: DbClient, userId: string): Promise<Suppression[]> {
  const rows = await sql<SuppressionRow[]>`
    SELECT email, reason, created_at
    FROM suppressions
    WHERE user_id = ${userId}
    ORDER BY created_at DESC, email ASC
  `;
  return rows.map(toSuppression);
}

export async function addSuppression(
  sql: DbClient,
  userId: string,
  rawInput: unknown,
): Promise<Suppression> {
  const input = createSuppressionSchema.parse(rawInput);
  const reason = normalizeOptionalText(input.reason);

  const [created] = await sql<SuppressionRow[]>`
    INSERT INTO suppressions (user_id, email, reason)
    VALUES (${userId}, ${input.email}, ${reason})
    ON CONFLICT (user_id, email) DO NOTHING
    RETURNING email, reason, created_at
  `;

  if (!created) {
    throw conflictError('Email is already suppressed');
  }

  return toSuppression(created);
}

export async function removeSuppression(
  sql: DbClient,
  userId: string,
  rawEmail: string,
): Promise<{ email: string }> {
  const email = normalizeEmail(rawEmail);

  const [deleted] = await sql<{ email: string }[]>`
    DELETE FROM suppressions
    WHERE user_id = ${userId} AND email = ${email}
    RETURNING email
  `;

  if (!deleted) {
    throw notFoundError('Suppression not found');
  }

  return { email: deleted.email };
}
