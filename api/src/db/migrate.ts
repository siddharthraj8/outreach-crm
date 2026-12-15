import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDbClient, type DbClient } from './client.js';

const DEFAULT_MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function runMigrations(
  sql: DbClient,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `;

  const entries = await readdir(migrationsDir);
  const migrationFiles = entries.filter((entry) => entry.endsWith('.sql')).sort();

  const appliedRows = await sql<{ filename: string }[]>`
    SELECT filename FROM schema_migrations
  `;
  const appliedSet = new Set(appliedRows.map((row) => row.filename));

  const newlyApplied: string[] = [];

  for (const filename of migrationFiles) {
    if (appliedSet.has(filename)) {
      continue;
    }

    const migrationSql = await readFile(join(migrationsDir, filename), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(migrationSql);
      await tx`
        INSERT INTO schema_migrations (filename)
        VALUES (${filename})
      `;
    });

    newlyApplied.push(filename);
  }

  return newlyApplied;
}

async function runCli(): Promise<void> {
  const { env } = await import('../config/env.js');
  const sql = createDbClient(env.DATABASE_URL);
  try {
    const applied = await runMigrations(sql);
    process.stdout.write(
      JSON.stringify({ event: 'migrations_complete', appliedCount: applied.length, applied }) +
        '\n',
    );
  } finally {
    await sql.end();
  }
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof AggregateError) {
    const inner = error.errors.map((item) => formatErrorMessage(item)).filter(Boolean);
    return inner.join('; ') || error.message || 'AggregateError';
  }
  if (error instanceof Error) {
    return error.message || error.name;
  }
  return String(error);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  runCli().catch((error: unknown) => {
    const message = formatErrorMessage(error);
    process.stderr.write(JSON.stringify({ event: 'migrations_failed', message }) + '\n');
    process.exitCode = 1;
  });
}
