/* Adapter for node-postgres (the `pg` package): a pool of real connections to a PostgreSQL server.
   Imported through the separate entry point `@zivward/db/pg`. This file only describes the slice of `pg` it uses,
   so the package itself does not depend on `pg`: whoever creates the pool does. */
import type { Sql } from './sql.ts';

interface PgQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}
interface PgPoolClient extends PgQueryable {
  /** Pass an error to destroy the connection instead of returning it to the pool. */
  release(destroy?: Error | boolean): void;
}
export interface PgPoolLike extends PgQueryable {
  connect(): Promise<PgPoolClient>;
}

function wrap(target: PgQueryable, transaction: Sql['transaction']): Sql {
  return {
    async query<T>(text: string, params: readonly unknown[] = []) {
      const result = await target.query(text, [...params]);
      return { rows: result.rows as T[] };
    },
    async exec(text: string) {
      // No parameters: node-postgres sends a simple query, which may hold several statements.
      await target.query(text);
    },
    transaction,
  };
}

const nested: Sql['transaction'] = () => {
  throw new Error('Nested transactions are not supported.');
};

/**
 * Each transaction takes one connection from the pool for its whole life. bigint and numeric values arrive as
 * text (the node-postgres default), which is what the queries in this package expect.
 */
export function fromPgPool(pool: PgPoolLike): Sql {
  return wrap(pool, async (fn) => {
    const client = await pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const result = await fn(wrap(client, nested));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        // The connection is in an unknown state: drop it rather than hand it to the next transaction.
        broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
      }
      throw error;
    } finally {
      client.release(broken);
    }
  });
}
