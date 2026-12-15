import { z } from 'zod';
import type { DbClient, QueryExecutor } from '../db/client.js';
import { notFoundError, validationError } from '../lib/errors.js';
import type { LeadStage } from '../lib/leadStage.js';

export type TaskStatus = 'open' | 'done' | 'dismissed';

export interface TaskRecord {
  id: string;
  leadId: string;
  dueAt: string;
  status: TaskStatus;
  dedupeKey: string;
  createdAt: string;
}

export interface OpenTaskItem extends TaskRecord {
  lead: {
    email: string;
    firstName: string | null;
    lastName: string | null;
    company: string | null;
    stage: LeadStage;
  };
}

interface TaskRow {
  id: string;
  lead_id: string;
  due_at: Date;
  status: TaskStatus;
  dedupe_key: string;
  created_at: Date;
}

interface OpenTaskRow extends TaskRow {
  lead_email: string;
  lead_first_name: string | null;
  lead_last_name: string | null;
  lead_company: string | null;
  lead_stage: LeadStage;
}

const uuidSchema = z.string().uuid('Invalid task ID');

const updateTaskSchema = z
  .object({
    status: z.enum(['done', 'dismissed']),
  })
  .strict();

function parseTaskId(rawId: string): string {
  const result = uuidSchema.safeParse(rawId);
  if (!result.success) {
    throw validationError('Invalid task ID');
  }
  return result.data;
}

function toTaskRecord(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    leadId: row.lead_id,
    dueAt: row.due_at.toISOString(),
    status: row.status,
    dedupeKey: row.dedupe_key,
    createdAt: row.created_at.toISOString(),
  };
}

function toOpenTaskItem(row: OpenTaskRow): OpenTaskItem {
  return {
    ...toTaskRecord(row),
    lead: {
      email: row.lead_email,
      firstName: row.lead_first_name,
      lastName: row.lead_last_name,
      company: row.lead_company,
      stage: row.lead_stage,
    },
  };
}

export async function generateDueFollowUpTasks(
  sql: QueryExecutor,
  userId: string,
  now: Date = new Date(),
): Promise<TaskRecord[]> {
  const nowIso = now.toISOString();

  const inserted = await sql<TaskRow[]>`
    INSERT INTO tasks (user_id, lead_id, due_at, status, dedupe_key)
    SELECT
      l.user_id,
      l.id,
      latest_msg.created_at + make_interval(days => u.followup_wait_days),
      'open',
      l.id::text || ':' || latest_msg.id::text
    FROM leads l
    JOIN users u ON u.id = l.user_id
    JOIN LATERAL (
      SELECT e.id, e.created_at
      FROM lead_events e
      WHERE e.lead_id = l.id AND e.user_id = l.user_id AND e.kind = 'message_sent'
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT 1
    ) latest_msg ON true
    WHERE l.user_id = ${userId}
      AND l.stage = 'contacted'
      AND latest_msg.created_at + make_interval(days => u.followup_wait_days) <= ${nowIso}::timestamptz
      AND NOT EXISTS (
        SELECT 1
        FROM suppressions s
        WHERE s.user_id = l.user_id AND s.email = l.email
      )
      AND (
        SELECT count(*)
        FROM tasks t
        WHERE t.user_id = l.user_id AND t.lead_id = l.id
      ) < u.max_followups
    ON CONFLICT (user_id, dedupe_key) DO NOTHING
    RETURNING id, lead_id, due_at, status, dedupe_key, created_at
  `;

  return inserted.map(toTaskRecord);
}

export async function dismissOpenTasksForLead(
  sql: QueryExecutor,
  userId: string,
  leadId: string,
): Promise<number> {
  const updated = await sql<{ id: string }[]>`
    UPDATE tasks
    SET status = 'dismissed'
    WHERE user_id = ${userId} AND lead_id = ${leadId} AND status = 'open'
    RETURNING id
  `;
  return updated.length;
}

export async function listOpenTasks(
  sql: DbClient,
  userId: string,
  now: Date = new Date(),
): Promise<OpenTaskItem[]> {
  return sql.begin(async (tx) => {
    await generateDueFollowUpTasks(tx, userId, now);

    const rows = await tx<OpenTaskRow[]>`
      SELECT
        t.id,
        t.lead_id,
        t.due_at,
        t.status,
        t.dedupe_key,
        t.created_at,
        l.email AS lead_email,
        l.first_name AS lead_first_name,
        l.last_name AS lead_last_name,
        l.company AS lead_company,
        l.stage AS lead_stage
      FROM tasks t
      JOIN leads l ON l.id = t.lead_id AND l.user_id = t.user_id
      WHERE t.user_id = ${userId} AND t.status = 'open'
      ORDER BY t.due_at ASC, t.created_at ASC
    `;

    return rows.map(toOpenTaskItem);
  });
}

export async function updateTaskStatus(
  sql: DbClient,
  userId: string,
  rawTaskId: string,
  rawInput: unknown,
): Promise<TaskRecord> {
  const taskId = parseTaskId(rawTaskId);
  const input = updateTaskSchema.parse(rawInput);

  const [updated] = await sql<TaskRow[]>`
    UPDATE tasks
    SET status = ${input.status}
    WHERE id = ${taskId} AND user_id = ${userId}
    RETURNING id, lead_id, due_at, status, dedupe_key, created_at
  `;

  if (!updated) {
    throw notFoundError('Task not found');
  }

  return toTaskRecord(updated);
}
