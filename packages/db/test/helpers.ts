/* Test harness: a fresh in-memory PostgreSQL (PGlite) per test file, migrated as the owner role.
   The connection itself is a superuser, so every tenant transaction assumes ledgerfast_app explicitly. */
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import * as atlas from '../../engine/test/fixtures/atlas.ts';
import { bootstrapRoles, createCompany, createSnapshot, createTenant, DbError, migrate, withTenant, type DbErrorCode, type SnapshotInput, type Sql } from '../src/index.ts';
import { fromPGlite } from '../src/pglite.ts';

export const APP = { role: 'ledgerfast_app' } as const;
export const OWNER = { role: 'ledgerfast_owner' } as const;

export async function freshDb(): Promise<{ pg: PGlite; sql: Sql }> {
  const pg = new PGlite();
  const sql = fromPGlite(pg);
  await bootstrapRoles(sql);
  await migrate(sql, OWNER);
  return { pg, sql };
}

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
    rows: rows.map(({ account, region, cents }) => ({ account, region, cents })),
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
