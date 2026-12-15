import postgres, { type Sql, type TransactionSql } from 'postgres';

export type DbClient = Sql;
export type DbTransaction = TransactionSql;
export type QueryExecutor = DbClient | DbTransaction;

export function createDbClient(databaseUrl: string): DbClient {
  const requiresSsl =
    databaseUrl.includes('sslmode=require') || databaseUrl.includes('ssl=true');

  return postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: requiresSsl ? 'require' : undefined,
    onnotice: () => {},
  });
}
