/**
 * The small slice of a PostgreSQL driver this package needs, so production (node-postgres) and local
 * development and tests (PGlite) run the same queries. Bigints always cross this boundary as text.
 */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<{ rows: T[] }>;
  /** Runs one or more statements without parameters (migrations, SET commands). */
  exec(text: string): Promise<void>;
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
}

/** The roles a transaction may assume. Never interpolate anything else into SET ROLE. */
export type DbRole = 'ledgerfast_app' | 'ledgerfast_owner';
const ROLES: readonly string[] = ['ledgerfast_app', 'ledgerfast_owner'];

export interface TxOptions {
  /** Assume this role for the transaction. Needed when connected as an administrator (PGlite, tests). */
  readonly role?: DbRole;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export async function beginAs(tx: Sql, options: TxOptions): Promise<void> {
  if (options.role !== undefined) {
    if (!ROLES.includes(options.role)) throw new TypeError('Unknown database role.');
    await tx.exec(`SET LOCAL ROLE ${options.role}`);
  }
  await tx.exec(`SET LOCAL TIME ZONE 'UTC'`);
}

/**
 * Runs `fn` in one transaction bound to one tenant. Row-level security then limits every statement to that
 * tenant's rows; the setting ends with the transaction, so a pooled connection never carries it over.
 */
export async function withTenant<T>(sql: Sql, tenantId: string, fn: (tx: Sql) => Promise<T>, options: TxOptions = {}): Promise<T> {
  if (!isUuid(tenantId)) throw new TypeError('Tenant ID must be a UUID.');
  return sql.transaction(async (tx) => {
    await beginAs(tx, options);
    await tx.query(`SELECT set_config('ledgerfast.tenant_id', $1, true)`, [tenantId]);
    return fn(tx);
  });
}
