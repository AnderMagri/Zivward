/* Adapter for PGlite (PostgreSQL compiled to WebAssembly), used for tests and local development only.
   Imported through the separate entry point `@zivward/db/pglite` so production code never loads it. */
import type { Sql } from './sql.ts';

interface PGliteQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  exec(text: string): Promise<unknown>;
}
interface PGliteLike extends PGliteQueryable {
  transaction<T>(fn: (tx: PGliteQueryable) => Promise<T>): Promise<T>;
}

function wrap(target: PGliteQueryable, transaction: Sql['transaction']): Sql {
  return {
    async query<T>(text: string, params: readonly unknown[] = []) {
      const result = await target.query(text, [...params]);
      return { rows: result.rows as T[] };
    },
    async exec(text: string) {
      await target.exec(text);
    },
    transaction,
  };
}

export function fromPGlite(db: PGliteLike): Sql {
  return wrap(db, (fn) =>
    db.transaction((tx) =>
      fn(
        wrap(tx, () => {
          throw new Error('Nested transactions are not supported.');
        }),
      ),
    ),
  );
}
