/* Phase 1: account-to-line mapping per company. Revisions, idempotency, conflicts, validation against the
   catalogue, carry-forward to a later period, the form built from it, and the database's own guarantees:
   append-only, in order, and isolated per tenant. */
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { linesFor } from '@zivward/engine';
import {
  applyMappingChanges,
  createSnapshot,
  getMapping,
  listCompanies,
  snapshotForm,
  withTenant,
  type MappingChangeInput,
  type Sql,
} from '../src/index.ts';
import { asApp, atlasSnapshot, freshDb, OWNER, pgRejects, rejectsWith, tenantWithAtlas } from './helpers.ts';

let sql: Sql;
let a: Awaited<ReturnType<typeof tenantWithAtlas>>;
let b: Awaited<ReturnType<typeof tenantWithAtlas>>;
before(async () => {
  ({ sql } = await freshDb());
  a = await tenantWithAtlas(sql, 'Alpha');
  b = await tenantWithAtlas(sql, 'Bravo');
});

let keys = 0;
const change = (over: Partial<MappingChangeInput> & Pick<MappingChangeInput, 'changes' | 'expectedRevision'>): MappingChangeInput => ({
  snapshotId: a.snapshotId,
  actorId: a.userId,
  actorKind: 'user',
  idempotencyKey: `mapping-key-${(keys += 1)}`,
  ...over,
});

// Atlas, mapped the way a preparer would: the suggestion where there is one, otherwise these choices.
const CHOSEN: Readonly<Record<string, string>> = { 2200: 'L.20', 3000: 'M2.1' };

test('a company starts with an empty mapping and a suggestion for most accounts', async () => {
  await asApp(sql, a.tenantId, async (tx) => {
    const view = (await snapshotForm(tx, a.snapshotId))!;
    assert.equal(view.mapping.revision, 0);
    assert.equal(view.mapping.lines.size, 0);
    assert.equal(view.accounts.length, 18);
    assert.deepEqual(view.accounts.filter((x) => x.suggestion === null).map((x) => x.id), ['2200', '3000']);
    assert.equal(view.form!.complete, false);
    assert.equal(view.form!.unmapped.length, 18);
    assert.ok(view.form!.lines.every((l) => l.cents === null));
    assert.deepEqual(await listCompanies(tx), [{ id: a.companyId, name: 'Alpha Auto Parts', snapshots: 1, latestPeriodEnd: '2025-12-31' }]);
  });
});

test('mapping every account builds a form whose line 28 is the snapshot’s taxable income', async () => {
  await asApp(sql, a.tenantId, async (tx) => {
    const view = (await snapshotForm(tx, a.snapshotId))!;
    const changes = view.accounts.map((x) => ({ account: x.id, line: x.suggestion ?? CHOSEN[x.id]! }));
    const outcome = await applyMappingChanges(tx, change({ expectedRevision: 0, changes }));
    assert.equal(outcome.outcome, 'applied');
    assert.equal(outcome.revision, 1);
    assert.equal(outcome.mapping.lines.size, 18);
    assert.equal(outcome.mapping.lines.get('5300')!.lineId, 'p1.16');
    assert.equal(outcome.mapping.lines.get('5300')!.setBy, 'Alpha admin');

    const form = (await snapshotForm(tx, a.snapshotId))!.form!;
    assert.ok(form.ready, JSON.stringify(form.checks));
    const line = (id: string) => form.lines.find((l) => l.line.id === id)!.cents;
    // Atlas: book income $11,400,000; adjustments +1,400,000 − 1,700,000 + 150,000; taxable $11,250,000.
    assert.equal(line('p1.28'), 1_125_000_000n);
    assert.equal(line('p1.28'), view.snapshot.result.figures.taxableIncome);
    // Line 20: book depreciation 1,400,000 − 1,400,000 added back + 1,700,000 tax depreciation.
    assert.equal(line('p1.20'), 170_000_000n);
    assert.equal(line('L.15'), line('L.28'));
  });
});

test('saving the same lines again records nothing; a retry with the same key replays; a reused key is refused', async () => {
  await asApp(sql, a.tenantId, async (tx) => {
    const same = await applyMappingChanges(tx, change({ expectedRevision: 1, changes: [{ account: '5300', line: 'p1.16' }] }));
    assert.deepEqual([same.outcome, same.revision], ['unchanged', 1]);
    const key = 'retry-key-0001';
    const first = await applyMappingChanges(tx, change({ expectedRevision: 1, idempotencyKey: key, changes: [{ account: '5500', line: 'p1.22' }] }));
    assert.deepEqual([first.outcome, first.revision], ['applied', 2]);
    // The response was lost; the client retries the same request with the same key and the revision it had.
    const retry = await applyMappingChanges(tx, change({ expectedRevision: 1, idempotencyKey: key, changes: [{ account: '5500', line: 'p1.22' }] }));
    assert.deepEqual([retry.outcome, retry.revision, retry.mapping.revision], ['replayed', 2, 2]);
    await rejectsWith('idempotency-key-reused', () => applyMappingChanges(tx, change({ expectedRevision: 2, idempotencyKey: key, changes: [{ account: '5500', line: 'p1.26' }] })));
    await rejectsWith('idempotency-key-reused', () => applyMappingChanges(tx, change({ expectedRevision: 2, idempotencyKey: key, changes: [{ account: '5500', line: 'p1.22' }, { account: '5600', line: 'p1.26' }] })));
    // Put it back for the later tests.
    assert.equal((await applyMappingChanges(tx, change({ expectedRevision: 2, changes: [{ account: '5500', line: 'p1.26' }] }))).revision, 3);
  });
});

test('a stale revision is a conflict, never an overwrite', async () => {
  const error = await rejectsWith('conflict', () => asApp(sql, a.tenantId, (tx) =>
    applyMappingChanges(tx, change({ expectedRevision: 1, changes: [{ account: '5300', line: 'p1.26' }] }))));
  assert.equal(error.currentRevision, 3);
  await asApp(sql, a.tenantId, async (tx) => assert.equal((await getMapping(tx, a.companyId)).lines.get('5300')!.lineId, 'p1.16'));
});

test('lines are checked against the catalogue and the account’s kind', async () => {
  const run = (changes: MappingChangeInput['changes']) => asApp(sql, a.tenantId, (tx) => applyMappingChanges(tx, change({ expectedRevision: 3, changes })));
  assert.match((await rejectsWith('invalid-input', () => run([{ account: '4000', line: 'p1.26' }]))).message, /Account 4000: Page 1 line 26 does not take a revenue account/);
  assert.match((await rejectsWith('invalid-input', () => run([{ account: '1000', line: 'L.15' }]))).message, /computed by the form/);
  assert.match((await rejectsWith('invalid-input', () => run([{ account: '1000', line: 'L.99' }]))).message, /no line L.99/);
  assert.match((await rejectsWith('invalid-input', () => run([{ account: '9999', line: 'L.1' }]))).message, /not in this trial balance/);
  assert.match((await rejectsWith('invalid-input', () => run([{ account: '1000', line: 'L.1' }, { account: '1000', line: 'L.6' }]))).message, /appears twice/);
  await rejectsWith('invalid-input', () => run([]));
});

test('clearing a line blocks the form again', async () => {
  await asApp(sql, a.tenantId, async (tx) => {
    const cleared = await applyMappingChanges(tx, change({ expectedRevision: 3, changes: [{ account: '5200', line: null }] }));
    assert.equal(cleared.mapping.lines.has('5200'), false);
    const form = (await snapshotForm(tx, a.snapshotId))!.form!;
    assert.deepEqual([form.complete, form.unmapped], [false, ['5200']]);
    await applyMappingChanges(tx, change({ expectedRevision: 4, changes: [{ account: '5200', line: 'p1.26' }] }));
  });
});

test('the mapping carries forward: next year’s snapshot of the same company starts fully mapped', async () => {
  await asApp(sql, a.tenantId, async (tx) => {
    const next = await createSnapshot(tx, { ...atlasSnapshot(a.companyId, a.userId), periodEnd: '2026-12-31', label: 'Next year' });
    const view = (await snapshotForm(tx, next.id))!;
    assert.equal(view.mapping.revision, 5);
    assert.ok(view.form!.ready);
    assert.deepEqual((await listCompanies(tx)).map((c) => [c.snapshots, c.latestPeriodEnd]), [[2, '2026-12-31']]);
  });
});

test('the file’s account type is kept as a hint for suggestions, outside the source fingerprint', async () => {
  await asApp(sql, a.tenantId, async (tx) => {
    const typed = atlasSnapshot(a.companyId, a.userId);
    const snapshot = await createSnapshot(tx, {
      ...typed,
      periodEnd: '2027-12-31',
      accounts: typed.accounts.map((x) => (x.id === '2200' ? { ...x, typeText: 'Long Term Liability' } : x)),
    });
    const view = (await snapshotForm(tx, snapshot.id))!;
    const debt = view.accounts.find((x) => x.id === '2200')!;
    // "Debt" alone suggests nothing; with the file's type it is a long-term liability (line 21: not named a loan).
    assert.deepEqual([debt.typeText, debt.suggestion], ['Long Term Liability', 'L.21']);
    assert.equal(view.snapshot.sourceHash, a.snapshot.sourceHash);
  });
});

test('the mapping history is append-only and in order, even for the schema owner', async () => {
  await pgRejects('P0001', () => withTenant(sql, a.tenantId, (tx) =>
    tx.query(`UPDATE ledgerfast.mapping_changes SET line_id = 'p1.26' WHERE account_id = '5300'`), OWNER));
  await pgRejects('P0001', () => withTenant(sql, a.tenantId, (tx) => tx.query('DELETE FROM ledgerfast.mapping_revisions'), OWNER));
  await pgRejects('P0001', () => withTenant(sql, a.tenantId, (tx) => tx.query('TRUNCATE ledgerfast.mapping_changes'), OWNER));
  // Out of order: revision 9 after 5, and a change for an old revision.
  await pgRejects('P0001', () => asApp(sql, a.tenantId, (tx) => tx.query(
    `INSERT INTO ledgerfast.mapping_revisions (tenant_id, company_id, revision, catalog, actor_id, actor_kind, idempotency_key, request_hash)
     VALUES (ledgerfast.current_tenant(), $1, 9, '1120-2025', $2, 'user', 'out-of-order-1', repeat('0', 64))`, [a.companyId, a.userId])));
  await pgRejects('P0001', () => asApp(sql, a.tenantId, (tx) => tx.query(
    `INSERT INTO ledgerfast.mapping_changes (tenant_id, company_id, revision, account_id, line_id)
     VALUES (ledgerfast.current_tenant(), $1, 2, '5300', 'p1.26')`, [a.companyId])));
  // The application role cannot update at all.
  await pgRejects('42501', () => asApp(sql, a.tenantId, (tx) => tx.query(`UPDATE ledgerfast.mapping_changes SET line_id = NULL`)));
});

test('another tenant sees none of the mapping and cannot change it', async () => {
  await asApp(sql, b.tenantId, async (tx) => {
    const seen = await tx.query<{ n: number }>('SELECT (SELECT count(*) FROM ledgerfast.mapping_revisions) + (SELECT count(*) FROM ledgerfast.mapping_changes) AS n');
    assert.equal(Number(seen.rows[0]!.n), 0);
    assert.equal((await getMapping(tx, a.companyId)).lines.size, 0);
    assert.equal(await snapshotForm(tx, a.snapshotId), null);
    assert.deepEqual((await listCompanies(tx)).map((c) => c.id), [b.companyId]);
  });
  await rejectsWith('not-found', () => asApp(sql, b.tenantId, (tx) =>
    applyMappingChanges(tx, { snapshotId: a.snapshotId, expectedRevision: 5, changes: [{ account: '5300', line: 'p1.26' }], actorId: b.userId, actorKind: 'user', idempotencyKey: 'cross-tenant-1' })));
  // Pointing a revision at the other tenant's company fails the composite key.
  await pgRejects('23503', () => asApp(sql, b.tenantId, (tx) => tx.query(
    `INSERT INTO ledgerfast.mapping_revisions (tenant_id, company_id, revision, catalog, actor_id, actor_kind, idempotency_key, request_hash)
     VALUES (ledgerfast.current_tenant(), $1, 1, '1120-2025', $2, 'user', 'cross-tenant-2', repeat('0', 64))`, [a.companyId, b.userId])));
  // The first tenant's mapping is untouched.
  await asApp(sql, a.tenantId, async (tx) => assert.equal((await getMapping(tx, a.companyId)).revision, 5));
});

test('every line a kind can take is accepted', async () => {
  await asApp(sql, b.tenantId, async (tx) => {
    let revision = 0;
    for (const [account, kind] of [['4000', 'revenue'], ['5300', 'expense'], ['1000', 'balance']] as const) {
      for (const l of linesFor(kind)) {
        const outcome = await applyMappingChanges(tx, { snapshotId: b.snapshotId, expectedRevision: revision, changes: [{ account, line: l.id }], actorId: b.userId, actorKind: 'user', idempotencyKey: `every-line-${l.id}` });
        assert.equal(outcome.outcome, 'applied', l.id);
        revision = outcome.revision;
      }
    }
    assert.equal(revision, 9 + 16 + 36);
  });
});
