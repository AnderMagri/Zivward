/* Edits: stored figures, optimistic concurrency, idempotent retries, agent attribution and refusals. */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { MAX_INPUT_CENTS } from '@zivward/engine';
import { accountTotals, applyEdit, createSnapshot, getSnapshot, listEvents, listSnapshots, type EditInput, type Sql } from '../src/index.ts';
import { asApp, atlasSnapshot, freshDb, rejectsWith, tenantWithAtlas } from './helpers.ts';

let sql: Sql;
let t: Awaited<ReturnType<typeof tenantWithAtlas>>;
beforeEach(async () => {
  ({ sql } = await freshDb());
  t = await tenantWithAtlas(sql, 'Alpha');
});

const edit = (changes: Partial<EditInput> & Pick<EditInput, 'idempotencyKey'>) =>
  asApp(sql, t.tenantId, (tx) => applyEdit(tx, {
    snapshotId: t.snapshotId, expectedRevision: 0, adjustmentId: 'tax-dep', cents: -190_000_000n,
    actorId: t.userId, actorKind: 'user', ...changes,
  }));
const read = () => asApp(sql, t.tenantId, (tx) => getSnapshot(tx, t.snapshotId));

test('Atlas: stored figures match the hand-computed values and are verified for the revision shown', async () => {
  assert.equal(t.snapshot.revision, 0);
  assert.equal(t.snapshot.result.figures.bookIncome, 1_140_000_000n);
  assert.equal(t.snapshot.result.figures.illustrativeTax, 236_250_000n);
  assert.equal(t.snapshot.verified, true);
  assert.match(t.snapshot.result.inputHash, /^[0-9a-f]{64}$/);

  const outcome = await edit({ idempotencyKey: 'edit-0001' });
  assert.equal(outcome.outcome, 'applied');
  assert.equal(outcome.revision, 1);
  assert.equal(outcome.result.figures.taxableIncome, 1_105_000_000n);
  assert.equal(outcome.result.figures.illustrativeTax, 232_050_000n);
  assert.equal(outcome.check!.status, 'matched');

  const view = await read();
  assert.equal(view!.revision, 1);
  assert.equal(view!.verified, true);
  assert.equal(view!.adjustments.find((x) => x.id === 'tax-dep')!.cents, -190_000_000n);
  assert.notEqual(view!.result.inputHash, t.snapshot.result.inputHash);
});

test('an edit made against an older revision is a conflict, never a silent overwrite', async () => {
  await edit({ idempotencyKey: 'edit-0001' });
  const conflict = await rejectsWith('conflict', () => edit({ idempotencyKey: 'edit-0002', cents: -50_000_000n }));
  assert.equal(conflict.currentRevision, 1);
  assert.equal((await read())!.adjustments.find((x) => x.id === 'tax-dep')!.cents, -190_000_000n);
});

test('two edits racing from the same revision: one applies, the other gets a conflict', async () => {
  const settled = await Promise.allSettled([
    edit({ idempotencyKey: 'race-left-1', cents: -180_000_000n }),
    edit({ idempotencyKey: 'race-right-1', cents: -160_000_000n }),
  ]);
  assert.deepEqual(settled.map((s) => s.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await read())!.revision, 1);
});

test('a retry with the same idempotency key returns the original outcome; reusing it for another change is refused', async () => {
  const first = await edit({ idempotencyKey: 'retry-key-1' });
  const retry = await edit({ idempotencyKey: 'retry-key-1' });
  assert.equal(retry.outcome, 'replayed');
  assert.deepEqual(retry.result, first.result);
  await edit({ idempotencyKey: 'retry-key-2', expectedRevision: 1, cents: -200_000_000n });
  const late = await edit({ idempotencyKey: 'retry-key-1' });
  assert.equal(late.outcome, 'replayed', 'a late retry is not mistaken for a conflict');
  assert.equal(late.revision, 1);
  await rejectsWith('idempotency-key-reused', () => edit({ idempotencyKey: 'retry-key-1', expectedRevision: 2, cents: 1n }));
  assert.equal((await asApp(sql, t.tenantId, (tx) => listEvents(tx, t.snapshotId))).length, 2);
});

test('setting the value already there records nothing', async () => {
  const outcome = await edit({ idempotencyKey: 'same-value-1', cents: -170_000_000n });
  assert.equal(outcome.outcome, 'unchanged');
  assert.equal(outcome.revision, 0);
  assert.equal((await asApp(sql, t.tenantId, (tx) => listEvents(tx, t.snapshotId))).length, 0);
});

test('an agent edit is recorded as the named agent acting for the user', async () => {
  await edit({ idempotencyKey: 'agent-edit-1', actorKind: 'agent', agentName: 'ledgerfast-mcp' });
  const [event] = await asApp(sql, t.tenantId, (tx) => listEvents(tx, t.snapshotId));
  assert.equal(typeof event!.actorName, 'string');
  assert.ok(event!.actorName.length > 0);
  assert.deepEqual([event!.actorId, event!.actorKind, event!.agentName, event!.oldCents, event!.newCents],
    [t.userId, 'agent', 'ledgerfast-mcp', -170_000_000n, -190_000_000n]);
  await rejectsWith('invalid-input', () => edit({ idempotencyKey: 'agent-edit-2', expectedRevision: 1, actorKind: 'agent' }));
  await rejectsWith('invalid-input', () => edit({ idempotencyKey: 'agent-edit-3', expectedRevision: 1, agentName: 'sneaky' }));
});

test('bad edits are refused with codes and change nothing', async () => {
  await rejectsWith('invalid-input', () => edit({ idempotencyKey: 'bad-edit-1', adjustmentId: 'no-such-adjustment' }));
  await rejectsWith('invalid-input', () => edit({ idempotencyKey: 'bad-edit-2', cents: MAX_INPUT_CENTS + 1n }));
  await rejectsWith('invalid-input', () => edit({ idempotencyKey: 'short' }));
  await rejectsWith('not-found', () => edit({ idempotencyKey: 'bad-edit-3', snapshotId: 'not-a-uuid' }));
  await rejectsWith('not-found', () => edit({ idempotencyKey: 'bad-edit-4', snapshotId: crypto.randomUUID() }));
  await rejectsWith('not-found', () => edit({ idempotencyKey: 'bad-edit-5', actorId: crypto.randomUUID() }));
  assert.equal((await read())!.revision, 0);
});

test('invalid books are refused before anything is written', async () => {
  const good = atlasSnapshot(t.companyId, t.userId);
  for (const bad of [
    { ...good, rows: [...good.rows, { account: '9999', cents: 1n }] },
    { ...good, rateBps: 2100.5 },
    { ...good, adjustments: [...good.adjustments, good.adjustments[0]!] },
    { ...good, periodEnd: '31/12/2025' },
    { ...good, periodEnd: '2025-02-30' },
  ]) {
    await rejectsWith('invalid-input', () => asApp(sql, t.tenantId, (tx) => createSnapshot(tx, bad)));
  }
  const { rows } = await asApp(sql, t.tenantId, (tx) => tx.query<{ n: number }>('SELECT count(*)::int AS n FROM ledgerfast.snapshots'));
  assert.equal(rows[0]!.n, 1);
});

test('the snapshot list and account totals reflect the books and the verified state', async () => {
  await edit({ idempotencyKey: 'list-edit-1' });
  const { snapshots: [summary, ...others], truncated } = await asApp(sql, t.tenantId, (tx) => listSnapshots(tx));
  assert.equal(others.length, 0);
  assert.equal(truncated, false);
  assert.deepEqual([summary!.id, summary!.companyName, summary!.periodEnd, summary!.revision, summary!.verified],
    [t.snapshotId, 'Alpha Auto Parts', '2025-12-31', 1, true]);
  const totals = await asApp(sql, t.tenantId, (tx) => accountTotals(tx, t.snapshotId));
  assert.equal(totals!.length, 18);
  assert.deepEqual(totals!.find((a) => a.id === '4000'), { id: '4000', name: 'Auto-parts sales', kind: 'revenue', typeText: '', rows: 11, cents: 7_200_000_000n });
  assert.equal(await asApp(sql, t.tenantId, (tx) => accountTotals(tx, crypto.randomUUID())), null);
});

test('text that PostgreSQL would reject or rewrite is refused before anything is written', async () => {
  const good = atlasSnapshot(t.companyId, t.userId);
  for (const bad of [
    { ...good, label: 'Q4\u0000' },
    { ...good, accounts: good.accounts.map((a, i) => (i === 0 ? { ...a, name: 'Cash\ud800' } : a)) },
    { ...good, adjustments: good.adjustments.map((a, i) => (i === 0 ? { ...a, label: 'x\u001b[31m' } : a)) },
  ]) {
    await rejectsWith('invalid-input', () => asApp(sql, t.tenantId, (tx) => createSnapshot(tx, bad)));
  }
  const ok = await asApp(sql, t.tenantId, (tx) => createSnapshot(tx, { ...good, label: 'Émile 🚗 review' }));
  assert.equal(ok.verified, true);
});

test('a retried edit reports both its own revision and the current one', async () => {
  await edit({ idempotencyKey: 'retry-edit-1', cents: -180_000_000n });
  await edit({ idempotencyKey: 'retry-edit-2', expectedRevision: 1, cents: -175_000_000n });
  const retry = await edit({ idempotencyKey: 'retry-edit-1', cents: -180_000_000n });
  assert.deepEqual([retry.outcome, retry.revision, retry.currentRevision], ['replayed', 1, 2]);
});
