/* The node-postgres adapter's transaction handling, against a stand-in pool (no server needed).
   The database tests themselves run through it in CI, on PostgreSQL 18 and 19. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromPgPool, type PgPoolLike } from '../src/pg.ts';

function fakePool(options: { failOn?: string } = {}) {
  const log: string[] = [];
  const released: (Error | boolean | undefined)[] = [];
  const run = async (who: string, text: string, params?: unknown[]) => {
    log.push(`${who}: ${text}${params ? ` ${JSON.stringify(params)}` : ''}`);
    if (options.failOn !== undefined && text === options.failOn) throw new Error(`${text} failed`);
    return { rows: [{ ok: true }] };
  };
  const pool: PgPoolLike = {
    query: (text, params) => run('pool', text, params),
    connect: async () => ({ query: (text, params) => run('client', text, params), release: (destroy) => void released.push(destroy) }),
  };
  return { pool, log, released };
}

test('a transaction runs on one connection between BEGIN and COMMIT, then returns it to the pool', async () => {
  const { pool, log, released } = fakePool();
  const sql = fromPgPool(pool);
  const rows = await sql.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE ledgerfast_app');
    return (await tx.query('SELECT $1::int AS n', [1])).rows;
  });
  assert.deepEqual(rows, [{ ok: true }]);
  assert.deepEqual(log, ['client: BEGIN', 'client: SET LOCAL ROLE ledgerfast_app', 'client: SELECT $1::int AS n [1]', 'client: COMMIT']);
  assert.deepEqual(released, [undefined]);
});

test('a failed transaction is rolled back, rethrown, and its connection still returned', async () => {
  const { pool, log, released } = fakePool();
  await assert.rejects(fromPgPool(pool).transaction(async () => {
    throw new Error('boom');
  }), /boom/);
  assert.deepEqual(log, ['client: BEGIN', 'client: ROLLBACK']);
  assert.deepEqual(released, [undefined]);
});

test('a failed COMMIT is rolled back and rethrown', async () => {
  const { pool, log } = fakePool({ failOn: 'COMMIT' });
  await assert.rejects(fromPgPool(pool).transaction(async () => 1), /COMMIT failed/);
  assert.deepEqual(log, ['client: BEGIN', 'client: COMMIT', 'client: ROLLBACK']);
});

test('a connection whose ROLLBACK fails is destroyed, not reused', async () => {
  const { pool, released } = fakePool({ failOn: 'ROLLBACK' });
  await assert.rejects(fromPgPool(pool).transaction(async () => {
    throw new Error('boom');
  }), /boom/, 'the original error is what the caller sees');
  assert.equal(released.length, 1);
  assert.ok(released[0] instanceof Error);
});

test('nested transactions are refused; statements outside a transaction go to the pool', async () => {
  const { pool, log } = fakePool();
  const sql = fromPgPool(pool);
  await assert.rejects(sql.transaction((tx) => tx.transaction(async () => 1)), /Nested transactions are not supported/);
  await sql.exec('SELECT 1');
  assert.equal(log.at(-1), 'pool: SELECT 1');
});
