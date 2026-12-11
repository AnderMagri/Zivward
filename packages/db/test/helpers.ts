/* Test harness: a fresh, migrated database for each call.
   - By default an in-memory PostgreSQL (PGlite): one connection, so concurrent transactions run one at a time.
   - With LEDGERFAST_TEST_DATABASE_URL set, a new database on that PostgreSQL server, reached through a pool of
     real connections (node-postgres), so concurrent transactions really overlap. The URL must name a superuser on
     a throwaway server: the tests create databases and roles. The databases are dropped when the process ends.
   Either way the connection is a superuser, so every tenant transaction assumes ledgerfast_app explicitly. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import * as atlas from '../../engine/test/fixtures/atlas.ts';
import { bootstrapRoles, createCompany, createSnapshot, createTenant, DbError, migrate, withTenant, type DbErrorCode, type SnapshotInput, type Sql } from '../src/index.ts';
import { fromPgPool } from '../src/pg.ts';
import { fromPGlite } from '../src/pglite.ts';

export const APP = { role: 'ledgerfast_app' } as const;
export const OWNER = { role: 'ledgerfast_owner' } as const;

const SERVER_URL = process.env.LEDGERFAST_TEST_DATABASE_URL;
/** Which database the tests run on, for test names and skips. */
export const ENGINE: 'pglite' | 'postgresql' = SERVER_URL ? 'postgresql' : 'pglite';

export interface TestDb {
  /** The application's view: tenant transactions go through withTenant. */
  readonly sql: Sql;
  /** Runs statements as the connection's superuser, outside any tenant (used to simulate tampering). */
  readonly admin: (text: string) => Promise<void>;
}

export async function freshDb(): Promise<TestDb> {
  if (SERVER_URL) return freshServerDb(SERVER_URL);
  const db = new PGlite();
  const sql = fromPGlite(db);
  await bootstrapRoles(sql);
  await migrate(sql, OWNER);
  return { sql, admin: async (text) => void (await db.exec(text)) };
}

const created: { name: string; pool: pg.Pool }[] = [];

async function freshServerDb(url: string): Promise<TestDb> {
  const name = `ledgerfast_test_${randomUUID().replaceAll('-', '')}`;
  await withAdminClient(url, (client) => client.query(`CREATE DATABASE ${name}`));
  const target = new URL(url);
  target.pathname = `/${name}`;
  // allowExitOnIdle: an idle pool does not keep the test process alive; idle connections close after a second.
  const pool = new pg.Pool({ connectionString: target.href, max: 12, idleTimeoutMillis: 1_000, allowExitOnIdle: true });
  created.push({ name, pool });
  if (created.length === 1) {
    // A failed clean-up must not fail the tests: the server is a throwaway one, and the names say what to drop.
    process.once('beforeExit', () => void dropCreated(url).catch((error: unknown) => console.warn(`Could not drop the ledgerfast_test_* databases: ${String(error)}`)));
  }
  const sql = fromPgPool(pool);
  try {
    await bootstrapRoles(sql);
  } catch (error) {
    // Roles are shared by the whole server: a test file running in parallel may have just created them.
    if (!isPgError(error, '23505', '42710')) throw error;
    await bootstrapRoles(sql);
  }
  await migrate(sql, OWNER);
  return { sql, admin: async (text) => void (await pool.query(text)) };
}

async function dropCreated(url: string): Promise<void> {
  const all = created.splice(0);
  await Promise.all(all.map(({ pool }) => pool.end()));
  await withAdminClient(url, async (client) => {
    for (const { name } of all) await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  });
}

async function withAdminClient<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const isPgError = (error: unknown, ...codes: string[]) =>
  typeof error === 'object' && error !== null && 'code' in error && codes.includes(String(error.code));

export const asApp = <T>(sql: Sql, tenantId: string, fn: (tx: Sql) => Promise<T>) => withTenant(sql, tenantId, fn, APP);

export function atlasSnapshot(companyId: string, createdBy: string, rows: readonly atlas.AtlasRow[] = atlas.rows): SnapshotInput {
  return {
    companyId,
    createdBy,
    periodEnd: '2025-12-31',
    basis: 'accrual',
    label: 'Atlas Auto Parts',
    rateBps: 2100,
    accounts: atlas.accounts.map(({ id, name, kind }) => ({ id, name, kind })),
    rows: atlas.signedRows(rows).map(({ account, region, cents }) => ({ account, region, cents })),
    adjustments: atlas.adjustments.map(({ id, label, cents }) => ({ id, label, cents })),
  };
}

/** A tenant with an admin, a company and the Atlas snapshot. */
export async function tenantWithAtlas(sql: Sql, name: string, rows?: readonly atlas.AtlasRow[]) {
  const { tenantId, adminUserId } = await createTenant(sql, { name, admin: { email: `admin@${name.toLowerCase()}.test`, displayName: `${name} admin` } }, OWNER);
  return asApp(sql, tenantId, async (tx) => {
    const companyId = await createCompany(tx, { name: `${name} Auto Parts` });
    const snapshot = await createSnapshot(tx, atlasSnapshot(companyId, adminUserId, rows));
    return { tenantId, userId: adminUserId, companyId, snapshotId: snapshot.id, snapshot };
  });
}

export async function rejectsWith(code: DbErrorCode, run: () => Promise<unknown>): Promise<DbError> {
  let caught: unknown;
  await assert.rejects(run(), (error: unknown) => {
    caught = error;
    return error instanceof DbError && error.code === code;
  });
  return caught as DbError;
}

/** PostgreSQL SQLSTATE of a failed statement, e.g. 42501 (insufficient privilege) or P0001 (raised by a trigger). */
export async function pgRejects(sqlstate: string, run: () => Promise<unknown>): Promise<void> {
  await assert.rejects(run(), (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === sqlstate);
}
