/* Concurrent edits and tenants. On PGlite (one connection) the transactions below queue and run one at a time.
   With LEDGERFAST_TEST_DATABASE_URL they run on separate PostgreSQL connections at the same time, which is what
   exercises the snapshot row lock, the idempotency check after it, the ordered-history triggers and the
   transaction-local tenant setting on pooled connections. CI runs both. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEdit, DbError, getSnapshot, listEvents, listSnapshots, replaySnapshot, type EditInput, type EditOutcome, type Sql } from '../src/index.ts';
import { asApp, ENGINE, freshDb, tenantWithAtlas } from './helpers.ts';

type Tenant = Awaited<ReturnType<typeof tenantWithAtlas>>;

const edit = (sql: Sql, t: Tenant, changes: Partial<EditInput> & Pick<EditInput, 'idempotencyKey' | 'expectedRevision' | 'cents'>) =>
  asApp(sql, t.tenantId, (tx) => applyEdit(tx, { snapshotId: t.snapshotId, adjustmentId: 'tax-dep', actorId: t.userId, actorKind: 'user', ...changes }));

/** Settles every promise and sorts the outcomes into applied/replayed results and refusals by code. */
async function settle(runs: Promise<EditOutcome>[]) {
  const results = await Promise.allSettled(runs);
  const outcomes = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  const refusals = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  for (const reason of refusals) assert.ok(reason instanceof DbError, `unexpected failure: ${String(reason)}`);
  return { outcomes, refusals: refusals as DbError[] };
}

async function assertHistoryIntact(sql: Sql, t: Tenant, revisions: number) {
  const view = await asApp(sql, t.tenantId, (tx) => getSnapshot(tx, t.snapshotId));
  assert.equal(view!.revision, revisions);
  assert.equal(view!.verified, true);
  const events = await asApp(sql, t.tenantId, (tx) => listEvents(tx, t.snapshotId));
  assert.deepEqual(events.map((e) => e.revision), Array.from({ length: revisions }, (_, i) => i + 1), 'one event per revision, in order');
  const report = await asApp(sql, t.tenantId, (tx) => replaySnapshot(tx, t.snapshotId));
  assert.equal(report.revisions, revisions + 1, 'revision 0 plus each edit');
  assert.deepEqual(report.mismatches, []);
  assert.equal(report.sourceHashMatches, true);
}

test(`${ENGINE}: of eight different edits to the same revision, exactly one applies and the rest conflict`, async () => {
  const { sql } = await freshDb();
  const t = await tenantWithAtlas(sql, 'Alpha');
  const { outcomes, refusals } = await settle(
    Array.from({ length: 8 }, (_, i) => edit(sql, t, { idempotencyKey: `race-${i}-0000`, expectedRevision: 0, cents: -170_000_000n - BigInt(i + 1) * 100n })),
  );
  assert.deepEqual(outcomes.map((o) => [o.outcome, o.revision]), [['applied', 1]]);
  assert.equal(refusals.length, 7);
  for (const refusal of refusals) {
    assert.equal(refusal.code, 'conflict');
    assert.equal(refusal.currentRevision, 1);
  }
  await assertHistoryIntact(sql, t, 1);
});

test(`${ENGINE}: eight simultaneous retries of one edit apply it once and all report the same revision`, async () => {
  const { sql } = await freshDb();
  const t = await tenantWithAtlas(sql, 'Alpha');
  const { outcomes, refusals } = await settle(
    Array.from({ length: 8 }, () => edit(sql, t, { idempotencyKey: 'same-retry-key', expectedRevision: 0, cents: -190_000_000n })),
  );
  assert.equal(refusals.length, 0);
  assert.deepEqual(outcomes.map((o) => o.outcome).sort(), ['applied', ...Array<string>(7).fill('replayed')]);
  for (const o of outcomes) {
    assert.equal(o.revision, 1);
    assert.equal(o.result.figures.illustrativeTax, 232_050_000n);
  }
  await assertHistoryIntact(sql, t, 1);
});

test(`${ENGINE}: four editors retrying on conflict build one ordered history that replays exactly`, async () => {
  const { sql } = await freshDb();
  const t = await tenantWithAtlas(sql, 'Alpha');
  const EDITORS = 4;
  const EACH = 5;
  let conflicts = 0;
  async function editor(id: number) {
    for (let i = 0; i < EACH; i += 1) {
      // Every amount is distinct, so every edit changes the figures and gets a new revision.
      const cents = -170_000_000n - BigInt(id * 100 + i + 1) * 1_000n;
      let expectedRevision = 0;
      for (;;) {
        try {
          await edit(sql, t, { idempotencyKey: `editor-${id}-edit-${i}`, expectedRevision, cents });
          break;
        } catch (error) {
          if (!(error instanceof DbError) || error.code !== 'conflict') throw error;
          conflicts += 1;
          expectedRevision = error.currentRevision!;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: EDITORS }, (_, id) => editor(id)));
  await assertHistoryIntact(sql, t, EDITORS * EACH);
  assert.ok(conflicts > 0, 'editors starting from the same revision must have collided');
});

test(`${ENGINE}: interleaved transactions for two tenants on pooled connections never see each other's rows`, async () => {
  const { sql } = await freshDb();
  const alpha = await tenantWithAtlas(sql, 'Alpha');
  const bravo = await tenantWithAtlas(sql, 'Bravo');
  const look = async (t: Tenant) => {
    const { snapshots } = await asApp(sql, t.tenantId, (tx) => listSnapshots(tx));
    assert.deepEqual(snapshots.map((s) => s.id), [t.snapshotId]);
    const other = t === alpha ? bravo : alpha;
    assert.equal(await asApp(sql, t.tenantId, (tx) => getSnapshot(tx, other.snapshotId)), null);
  };
  await Promise.all(Array.from({ length: 40 }, (_, i) => look(i % 2 === 0 ? alpha : bravo)));
});
