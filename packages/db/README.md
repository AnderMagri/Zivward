# @zivward/db

PostgreSQL schema, migrations and tenant-scoped data access for LedgeFast (Phase 0, see [the roadmap](../../docs/ROADMAP.md)).

## What the database itself enforces

- **Tenant isolation.** Every table has row-level security, enabled and forced, so even the schema owner sees only the tenant set for the current transaction (`ledgerfast.tenant_id`, set by `withTenant` and cleared when the transaction ends). With no tenant set, nothing is visible. Child rows reference parents through `(tenant_id, id)`, so nothing can point into another tenant.
- **Two roles.** `ledgerfast_owner` owns the schema and runs migrations. `ledgerfast_app` is what the API uses: it owns nothing, cannot create tenants, and may insert only the columns it supplies. Neither role is a superuser or can bypass row security.
- **Append-only history.** Source books, edit events, results and rechecks cannot be updated, deleted or truncated, even by the owner. New history is accepted only in order: a snapshot starts at revision 0, and edit events and results are accepted only for the next revision. A snapshot's revision moves one step at a time and only when its edit event exists.
- **Concurrency.** `applyEdit` locks the snapshot row, then requires the revision the editor saw (`expectedRevision`); otherwise it returns a conflict with the current revision. Retries with the same idempotency key return the original outcome; reusing a key for a different change is refused.
- **Audit replay.** `replaySnapshot` rebuilds every revision from the stored source rows and the edit log with the engine, and compares each stored figure and input fingerprint. Tests show it detects figures or source rows changed behind the application.

## Use

```ts
import { withTenant, getSnapshot, applyEdit } from '@zivward/db';

const view = await withTenant(sql, session.tenantId, (tx) => getSnapshot(tx, snapshotId));
```

`sql` is any driver that implements the small `Sql` interface. Tests and local development use PGlite through `@zivward/db/pglite`; a production `node-postgres` adapter is a Phase 0 checklist item. Run `bootstrapRoles` once per database as an administrator, then `migrate` as the owner.

## Tests

`npm test` runs 21 tests on PGlite (PostgreSQL 19 compiled to WebAssembly, in-process): role and policy checks, cross-tenant reads and writes at the SQL level, attempts to plant or rewrite history, edits, conflicts, idempotent retries, agent attribution, a 23,760-row snapshot, and replay with tampering. PGlite runs one connection, so true parallel row locking still needs a test against a real PostgreSQL server in CI.
