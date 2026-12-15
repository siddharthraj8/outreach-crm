import postgres, { type Sql } from 'postgres';

export type DbClient = Sql;

export function createDbClient(databaseUrl: string): DbClient {
  return postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
}
