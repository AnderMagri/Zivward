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

`sql` is any driver that implements the small `Sql` interface:

- `@zivward/db/pglite`: PGlite, for tests and local development.
- `@zivward/db/pg`: `fromPgPool(pool)` for a node-postgres pool. Each transaction holds one pooled connection from `BEGIN` to `COMMIT`; a connection whose `ROLLBACK` fails is destroyed instead of reused. The package does not depend on `pg`: whoever creates the pool does. CI uses it today; production still needs pool settings, TLS and secrets handling (Phase 0 checklist).

Run `bootstrapRoles` once per database as an administrator, then `migrate` as the owner.

## Tests

`npm test` runs 34 tests:
- role and policy checks;
- cross-tenant reads and writes at the SQL level;
- attempts to plant or rewrite history;
- edits, conflicts, idempotent retries and agent attribution;
- a 23,760-row snapshot;
- replay with tampering;
- concurrent edits: eight racing edits, eight simultaneous retries, four editors retrying on conflict, and two tenants interleaved on pooled connections;
- the node-postgres adapter's transaction handling.

By default the tests run on PGlite (PostgreSQL 19 compiled to WebAssembly, in-process). PGlite has one connection, so concurrent transactions queue there.

To run the same tests on a real server, where they overlap on separate connections:

```bash
LEDGERFAST_TEST_DATABASE_URL=postgres://postgres:secret@127.0.0.1:5432/postgres npm test --workspace @zivward/db
```

The URL must name a superuser on a throwaway server. The tests create one `ledgerfast_test_*` database per test, plus the two roles, and drop the databases when they finish. CI runs them on PostgreSQL 18 and 19, and runs the API tests there too, when started by hand (Actions → CI → Run workflow). On every push they run on PGlite only.
