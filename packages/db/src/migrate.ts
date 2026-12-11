// Node reads the files from disk; the browser build bundles them ("#migrations" in package.json).
import { loadMigrations } from '#migrations';
import { beginAs, type Sql, type TxOptions } from './sql.ts';

/** Creates the owner and application roles. Run once per database by an administrator. */
export async function bootstrapRoles(sql: Sql): Promise<void> {
  await sql.exec(loadMigrations().roles);
}

/**
 * Applies pending migrations in name order, all in one transaction, as the schema owner.
 * An advisory lock stops two deploys from migrating at once. Returns the files applied.
 */
export async function migrate(sql: Sql, options: TxOptions = {}): Promise<string[]> {
  const { files } = loadMigrations();
  return sql.transaction(async (tx) => {
    await beginAs(tx, options);
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('ledgerfast.migrate'))`);
    await tx.exec(`CREATE SCHEMA IF NOT EXISTS ledgerfast;
      CREATE TABLE IF NOT EXISTS ledgerfast.schema_migrations (
        name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await tx.query<{ name: string }>('SELECT name FROM ledgerfast.schema_migrations')).rows.map((r) => r.name));
    const applied: string[] = [];
    for (const { name, sql: text } of files) {
      if (done.has(name)) continue;
      await tx.exec(text);
      await tx.query('INSERT INTO ledgerfast.schema_migrations (name) VALUES ($1)', [name]);
      applied.push(name);
    }
    return applied;
  });
}
