import 'dotenv/config';
import { createDbClient, type DbClient } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/migrate.js';

export function getTestDatabaseUrl(): string {
  const url =
    process.env.TEST_DATABASE_URL ??
    'postgres://postgres:postgres@localhost:5434/outreach_crm_test';
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run tests against non-test database: ${dbName}`);
  }
  return url;
}

export async function setupTestDb(): Promise<DbClient> {
  const sql = createDbClient(getTestDatabaseUrl());
  await runMigrations(sql);
  return sql;
}

export async function truncateAllTables(sql: DbClient): Promise<void> {
  await sql`
    TRUNCATE TABLE tasks, lead_events, templates, suppressions, leads, users
    RESTART IDENTITY CASCADE
  `;
}
