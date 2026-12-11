/* Phase 0 "done when", part 1: two companies (tenants) work at the same time without seeing each other's data.
   Isolation is enforced by PostgreSQL itself (forced row-level security), so these tests go around the
   data-access functions too and run raw SQL as the application role. */
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { applyEdit, createSnapshot, getSnapshot, listEvents, migrate, withTenant, type Sql } from '../src/index.ts';
import { APP, asApp, atlasSnapshot, freshDb, OWNER, pgRejects, rejectsWith, tenantWithAtlas } from './helpers.ts';

let sql: Sql;
let a: Awaited<ReturnType<typeof tenantWithAtlas>>;
let b: Awaited<ReturnType<typeof tenantWithAtlas>>;
before(async () => {
  ({ sql } = await freshDb());
  a = await tenantWithAtlas(sql, 'Alpha');
  b = await tenantWithAtlas(sql, 'Bravo');
});

const TABLES = ['tenants', 'users', 'companies', 'snapshots', 'snapshot_accounts', 'ledger_rows', 'snapshot_adjustments', 'edit_events', 'results', 'result_checks', 'mapping_revisions', 'mapping_changes'];
// Empty here until something is edited or mapped (mapping isolation is tested in mapping.test.ts).
const EMPTY_AT_START = ['edit_events', 'mapping_revisions', 'mapping_changes'];

test('roles: neither role is a superuser or can bypass row security, and the app role owns no table', async () => {
  const roles = await sql.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
    `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname IN ('ledgerfast_owner', 'ledgerfast_app') ORDER BY rolname`);
  assert.deepEqual(roles.rows, [
    { rolname: 'ledgerfast_app', rolsuper: false, rolbypassrls: false },
    { rolname: 'ledgerfast_owner', rolsuper: false, rolbypassrls: false },
  ]);
  const tables = await sql.query<{ relname: string; owner: string; rls: boolean; forced: boolean }>(
    `SELECT c.relname, pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'ledgerfast' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' ORDER BY c.relname`);
  assert.deepEqual(tables.rows.map((t) => t.relname), [...TABLES].sort());
  for (const t of tables.rows) assert.deepEqual([t.relname, t.owner, t.rls, t.forced], [t.relname, 'ledgerfast_owner', true, true]);
  assert.deepEqual(await migrate(sql, OWNER), [], 'migrations are applied once');
});

test('each tenant sees only its own rows, table by table', async () => {
  for (const [mine, theirs] of [[a, b], [b, a]] as const) {
    await asApp(sql, mine.tenantId, async (tx) => {
      for (const table of TABLES) {
        const { rows } = await tx.query<{ tenants: string[] }>(
          `SELECT coalesce(array_agg(DISTINCT ${table === 'tenants' ? 'id' : 'tenant_id'}::text), '{}') AS tenants FROM ledgerfast.${table}`);
        // Tables with rows hold only this tenant's; the audit log and the mapping are still empty.
        assert.deepEqual(rows[0]!.tenants, EMPTY_AT_START.includes(table) ? [] : [mine.tenantId], table);
      }
      const { rows } = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM ledgerfast.ledger_rows');
      assert.equal(rows[0]!.n, 198);
      assert.equal(await getSnapshot(tx, theirs.snapshotId), null);
      assert.deepEqual(await listEvents(tx, theirs.snapshotId), []);
    });
  }
});

test('with no tenant set, the application sees nothing at all', async () => {
  await sql.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE ledgerfast_app');
    for (const table of TABLES) {
      const { rows } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ledgerfast.${table}`);
      assert.equal(rows[0]!.n, 0, table);
    }
  });
});

test('the owner role is bound by the same policies', async () => {
  await withTenant(sql, a.tenantId, async (tx) => {
    const { rows } = await tx.query<{ n: number }>('SELECT count(DISTINCT tenant_id)::int AS n FROM ledgerfast.snapshots');
    assert.equal(rows[0]!.n, 1);
    assert.equal(await getSnapshot(tx, b.snapshotId), null);
  }, OWNER);
});

test('nothing can be written into, or point into, another tenant', async () => {
  await pgRejects('42501', () => asApp(sql, a.tenantId, (tx) =>
    tx.query('INSERT INTO ledgerfast.companies (tenant_id, name) VALUES ($1, $2)', [b.tenantId, 'Planted'])));
  await rejectsWith('not-found', () => asApp(sql, a.tenantId, (tx) => createSnapshot(tx, atlasSnapshot(b.companyId, a.userId))));
  await rejectsWith('not-found', () => asApp(sql, a.tenantId, (tx) => createSnapshot(tx, atlasSnapshot(a.companyId, b.userId))));
  await rejectsWith('not-found', () => asApp(sql, a.tenantId, (tx) => applyEdit(tx, {
    snapshotId: b.snapshotId, expectedRevision: 0, adjustmentId: 'tax-dep', cents: -190_000_000n,
    actorId: a.userId, actorKind: 'user', idempotencyKey: 'cross-tenant-1',
  })));
  await rejectsWith('not-found', () => asApp(sql, a.tenantId, (tx) => applyEdit(tx, {
    snapshotId: a.snapshotId, expectedRevision: 0, adjustmentId: 'tax-dep', cents: -190_000_000n,
    actorId: b.userId, actorKind: 'user', idempotencyKey: 'cross-tenant-2',
  })));
  await asApp(sql, b.tenantId, async (tx) => {
    const { rows } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ledgerfast.companies`);
    assert.equal(rows[0]!.n, 1, 'no planted company appeared in Bravo');
    assert.equal((await getSnapshot(tx, b.snapshotId))!.revision, 0, 'Bravo was not edited');
  });
});

test('interleaved edits by two tenants stay separate', async () => {
  const edit = (t: typeof a, revision: number, cents: bigint, key: string) =>
    asApp(sql, t.tenantId, (tx) => applyEdit(tx, {
      snapshotId: t.snapshotId, expectedRevision: revision, adjustmentId: 'tax-dep', cents, actorId: t.userId, actorKind: 'user', idempotencyKey: key,
    }));
  await edit(a, 0, -190_000_000n, 'alpha-edit-1');
  await edit(b, 0, -100_000_000n, 'bravo-edit-1');
  await edit(a, 1, -200_000_000n, 'alpha-edit-2');
  const alpha = await asApp(sql, a.tenantId, (tx) => getSnapshot(tx, a.snapshotId));
  const bravo = await asApp(sql, b.tenantId, (tx) => getSnapshot(tx, b.snapshotId));
  assert.equal(alpha!.revision, 2);
  assert.equal(alpha!.result.figures.taxableIncome, 1_095_000_000n); // 11.4M + 1.4M − 2.0M + 0.15M
  assert.equal(bravo!.revision, 1);
  assert.equal(bravo!.result.figures.taxableIncome, 1_195_000_000n);
  assert.equal(alpha!.verified && bravo!.verified, true);
});

test('the application cannot create tenants, rewrite history or change a snapshot', async () => {
  const attempt = (statement: string, params: unknown[] = []) => asApp(sql, a.tenantId, (tx) => tx.query(statement, params));
  await pgRejects('42501', () => attempt('INSERT INTO ledgerfast.tenants (id, name) VALUES ($1, $2)', [a.tenantId, 'x']));
  await pgRejects('42501', () => attempt('UPDATE ledgerfast.edit_events SET new_cents = 0'));
  await pgRejects('42501', () => attempt('DELETE FROM ledgerfast.results'));
  await pgRejects('42501', () => attempt('UPDATE ledgerfast.ledger_rows SET cents = 0'));
  await pgRejects('42501', () => attempt(`UPDATE ledgerfast.snapshots SET label = 'changed'`));
  await pgRejects('42501', () => attempt('DELETE FROM ledgerfast.snapshots'));
  await pgRejects('P0001', () => attempt('UPDATE ledgerfast.snapshots SET revision = revision + 5 WHERE id = $1', [a.snapshotId]));
  await pgRejects('P0001', () => attempt('UPDATE ledgerfast.snapshots SET revision = revision + 1 WHERE id = $1', [a.snapshotId]));
});

test('the application cannot plant history: no skipped revisions, no chosen IDs, revisions or timestamps', async () => {
  const attempt = (statement: string, params: unknown[] = []) => asApp(sql, a.tenantId, (tx) => tx.query(statement, params));
  await pgRejects('42501', () => attempt(
    `INSERT INTO ledgerfast.snapshots (tenant_id, company_id, period_end, basis, rate_bps, source_hash, created_by, revision)
     VALUES (ledgerfast.current_tenant(), $1, '2025-12-31', 'accrual', 2100, repeat('a', 64), $2, 5)`, [a.companyId, a.userId]));
  await pgRejects('42501', () => attempt(`INSERT INTO ledgerfast.companies (tenant_id, id, name) VALUES (ledgerfast.current_tenant(), $1, 'Chosen ID')`, [crypto.randomUUID()]));
  await pgRejects('P0001', () => attempt(
    `INSERT INTO ledgerfast.edit_events (tenant_id, snapshot_id, revision, adjustment_id, old_cents, new_cents, actor_id, actor_kind, idempotency_key)
     VALUES (ledgerfast.current_tenant(), $1, 99, 'tax-dep', 1, 2, $2, 'user', 'planted-event-1')`, [a.snapshotId, a.userId]));
  await pgRejects('42501', () => attempt(
    `INSERT INTO ledgerfast.edit_events (tenant_id, snapshot_id, revision, adjustment_id, old_cents, new_cents, actor_id, actor_kind, idempotency_key, created_at)
     SELECT ledgerfast.current_tenant(), $1, revision + 1, 'tax-dep', 1, 2, $2, 'user', 'planted-event-2', '2020-01-01' FROM ledgerfast.snapshots WHERE id = $1`,
    [a.snapshotId, a.userId]));
  const result = (revision: string) => attempt(
    `INSERT INTO ledgerfast.results (tenant_id, snapshot_id, revision, engine_version, rules_version, input_hash,
       revenue, expenses, book_income, net_adjustments, taxable_income, illustrative_tax)
     SELECT ledgerfast.current_tenant(), $1, ${revision}, 'x', 'x', repeat('b', 64), 0, 0, 0, 0, 0, 0 FROM ledgerfast.snapshots WHERE id = $1`, [a.snapshotId]);
  await pgRejects('P0001', () => result('revision + 1'));
  await pgRejects('P0001', () => result('99'));
});

test('even the schema owner cannot change or delete history', async () => {
  const attempt = (statement: string) => withTenant(sql, a.tenantId, (tx) => tx.query(statement), OWNER);
  await pgRejects('P0001', () => attempt('UPDATE ledgerfast.edit_events SET new_cents = 0'));
  await pgRejects('P0001', () => attempt('DELETE FROM ledgerfast.results'));
  await pgRejects('P0001', () => attempt('UPDATE ledgerfast.ledger_rows SET cents = 0'));
  await pgRejects('P0001', () => attempt('TRUNCATE ledgerfast.result_checks'));
  await pgRejects('P0001', () => attempt('DELETE FROM ledgerfast.snapshots'));
  await pgRejects('P0001', () => attempt(`UPDATE ledgerfast.snapshots SET rate_bps = 2300`));
  await pgRejects('P0001', () => attempt(
    `INSERT INTO ledgerfast.snapshots (tenant_id, company_id, period_end, basis, rate_bps, source_hash, created_by, revision)
     SELECT tenant_id, company_id, period_end, basis, rate_bps, source_hash, created_by, 7 FROM ledgerfast.snapshots LIMIT 1`));
  void APP;
});
