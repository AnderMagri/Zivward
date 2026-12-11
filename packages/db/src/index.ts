/*
 * @zivward/db: PostgreSQL schema, migrations and tenant-scoped data access for LedgeFast.
 * Tenant isolation is enforced by the database (forced row-level security), not only by this code.
 * The PGlite adapter for tests and local development is a separate entry point: @zivward/db/pglite.
 */
export { bootstrapRoles, migrate } from './migrate.ts';
export { withTenant, isUuid, type Sql, type DbRole, type TxOptions } from './sql.ts';
export { DbError, type DbErrorCode } from './errors.ts';
export { sourceHash, inputHash } from './hash.ts';
export {
  addUser,
  applyEdit,
  createCompany,
  createSnapshot,
  createTenant,
  getSnapshot,
  getUser,
  listEvents,
  replaySnapshot,
  type AccountInput,
  type AdjustmentInput,
  type Basis,
  type EditEvent,
  type EditInput,
  type EditOutcome,
  type ReplayReport,
  type RowInput,
  type SnapshotInput,
  type SnapshotView,
  type StoredCheck,
  type StoredResult,
  type UserRole,
} from './repo.ts';
