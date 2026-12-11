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
  accountTotals,
  addUser,
  applyEdit,
  createCompany,
  createSnapshot,
  createTenant,
  getSnapshot,
  getTenantName,
  getUser,
  listEvents,
  listSnapshots,
  replaySnapshot,
  type AccountInput,
  type AccountTotal,
  type AdjustmentInput,
  type Basis,
  type EditEvent,
  type EditInput,
  type EditOutcome,
  type ReplayReport,
  type RowInput,
  type SnapshotInput,
  type SnapshotSummary,
  type SnapshotView,
  type StoredCheck,
  type StoredResult,
  type UserRole,
} from './repo.ts';
export {
  applyMappingChanges,
  getMapping,
  listCompanies,
  snapshotForm,
  type CompanyMapping,
  type CompanySummary,
  type FormAccountView,
  type MappedLine,
  type MappingChangeInput,
  type MappingOutcome,
  type SnapshotForm,
} from './mapping.ts';
