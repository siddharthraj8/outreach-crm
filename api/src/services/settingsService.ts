import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { notFoundError } from '../lib/errors.js';

export interface UserSettings {
  followupWaitDays: number;
  maxFollowups: number;
}

interface SettingsRow {
  followup_wait_days: number;
  max_followups: number;
}

const updateSettingsSchema = z
  .object({
    followupWaitDays: z.number().int().min(1).max(2147483647).optional(),
    maxFollowups: z.number().int().min(1).max(2147483647).optional(),
  })
  .strict()
  .refine(
    (data) => data.followupWaitDays !== undefined || data.maxFollowups !== undefined,
    'At least one setting field must be provided',
  );

function toUserSettings(row: SettingsRow): UserSettings {
  return {
    followupWaitDays: row.followup_wait_days,
    maxFollowups: row.max_followups,
  };
}

export async function getUserSettings(sql: DbClient, userId: string): Promise<UserSettings> {
  const [row] = await sql<SettingsRow[]>`
    SELECT followup_wait_days, max_followups
    FROM users
    WHERE id = ${userId}
  `;

  if (!row) {
    throw notFoundError('User not found');
  }

  return toUserSettings(row);
}

export async function updateUserSettings(
  sql: DbClient,
  userId: string,
  rawInput: unknown,
): Promise<UserSettings> {
  const input = updateSettingsSchema.parse(rawInput);

  const [updated] = await sql<SettingsRow[]>`
    UPDATE users
    SET
      followup_wait_days = COALESCE(${input.followupWaitDays ?? null}::int, followup_wait_days),
      max_followups = COALESCE(${input.maxFollowups ?? null}::int, max_followups)
    WHERE id = ${userId}
    RETURNING followup_wait_days, max_followups
  `;

  if (!updated) {
    throw notFoundError('User not found');
  }

  return toUserSettings(updated);
}
