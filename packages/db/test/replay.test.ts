/* Phase 0 "done when", part 2: replaying the audit log reproduces every number, and tampering is detected. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as atlas from '../../engine/test/fixtures/atlas.ts';
import { addUser, applyEdit, getSnapshot, replaySnapshot, type Sql } from '../src/index.ts';
import { asApp, freshDb, tenantWithAtlas, type TestDb } from './helpers.ts';

async function editHistory(sql: Sql, t: Awaited<ReturnType<typeof tenantWithAtlas>>, count: number) {
  const reviewer = await asApp(sql, t.tenantId, (tx) => addUser(tx, { email: 'reviewer@alpha.test', displayName: 'Reviewer', role: 'reviewer' }));
  const ids = atlas.adjustments.map((a) => a.id);
  for (let i = 0; i < count; i += 1) {
    await asApp(sql, t.tenantId, (tx) => applyEdit(tx, {
      snapshotId: t.snapshotId, expectedRevision: i, adjustmentId: ids[i % ids.length]!,
      cents: BigInt(((i * 7919 + 13) % 400_000_001) - 200_000_000),
      actorId: i % 2 ? reviewer : t.userId, actorKind: 'user', idempotencyKey: `history-${i.toString().padStart(4, '0')}`,
    }));
  }
}

test('50 edits by two users: replaying the audit log reproduces every stored number', async () => {
  const { sql } = await freshDb();
  const t = await tenantWithAtlas(sql, 'Alpha');
  await editHistory(sql, t, 50);
  const report = await asApp(sql, t.tenantId, (tx) => replaySnapshot(tx, t.snapshotId));
  assert.deepEqual(report, { snapshotId: t.snapshotId, revisions: 51, sourceHashMatches: true, mismatches: [] });
  assert.equal((await asApp(sql, t.tenantId, (tx) => getSnapshot(tx, t.snapshotId)))!.verified, true);
});

test('a 23,760-row snapshot is stored in chunks and replays exactly', async () => {
  const { sql } = await freshDb();
  const t = await tenantWithAtlas(sql, 'Alpha', atlas.expandRows(120));
  assert.equal(t.snapshot.result.figures.illustrativeTax, 236_250_000n);
  await editHistory(sql, t, 3);
  const report = await asApp(sql, t.tenantId, (tx) => replaySnapshot(tx, t.snapshotId));
  assert.deepEqual(report.mismatches, []);
  assert.equal(report.sourceHashMatches, true);
});

/** Simulates someone with direct superuser access to the database editing data behind the application's back. */
async function tamper(db: TestDb, table: string, statement: string) {
  await db.admin(`ALTER TABLE ledgerfast.${table} DISABLE TRIGGER ${table}_append_only;
    ${statement};
    ALTER TABLE ledgerfast.${table} ENABLE TRIGGER ${table}_append_only;`);
}

test('replay detects a stored figure changed behind the application', async () => {
  const db = await freshDb();
  const { sql } = db;
  const t = await tenantWithAtlas(sql, 'Alpha');
  await editHistory(sql, t, 5);
  await tamper(db, 'results', `UPDATE ledgerfast.results SET illustrative_tax = illustrative_tax - 100 WHERE revision = 3`);
  const report = await asApp(sql, t.tenantId, (tx) => replaySnapshot(tx, t.snapshotId));
  assert.deepEqual(report.mismatches.map((m) => [m.revision, m.field]), [[3, 'illustrativeTax']]);
});

test('replay detects a source row changed behind the application', async () => {
  const db = await freshDb();
  const { sql } = db;
  const t = await tenantWithAtlas(sql, 'Alpha');
  await editHistory(sql, t, 2);
  await tamper(db, 'ledger_rows', `UPDATE ledgerfast.ledger_rows SET cents = cents + 1 WHERE line = 1`); // line 1 is 1000 Cash
  const report = await asApp(sql, t.tenantId, (tx) => replaySnapshot(tx, t.snapshotId));
  assert.equal(report.sourceHashMatches, false);
  assert.deepEqual([...new Set(report.mismatches.map((m) => m.field))], ['input_hash'], 'a balance-sheet change alters no figure, but the fingerprint catches it');
});

test('replay reports an audit-log entry changed behind the application instead of failing', async () => {
  const db = await freshDb();
  const { sql } = db;
  const t = await tenantWithAtlas(sql, 'Alpha');
  await editHistory(sql, t, 5);
  await tamper(db, 'edit_events', `UPDATE ledgerfast.edit_events SET old_cents = old_cents + 1 WHERE revision = 3`);
  const report = await asApp(sql, t.tenantId, (tx) => replaySnapshot(tx, t.snapshotId));
  assert.deepEqual(report.mismatches.map((m) => [m.revision, m.field]), [[3, 'edit_event']]);
});
