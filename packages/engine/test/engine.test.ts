/* Ported from ledgerfast/test.cjs, plus revision, error-code and storage-range checks. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBook, EngineError, MAX_INPUT_CENTS, type BookInput, type EngineErrorCode } from '../src/index.ts';

const fixture = (): BookInput => ({
  accounts: [
    { id: 'sales', kind: 'revenue' },
    { id: 'pay', kind: 'expense' },
    { id: 'cash', kind: 'balance' },
  ],
  rows: [
    { account: 'sales', cents: 50_000_00n },
    { account: 'sales', cents: 60_000_00n },
    { account: 'pay', cents: 70_000_00n },
    { account: 'cash', cents: 500_000_00n },
  ],
  adjustments: [
    { id: 'dep', cents: -2_500_00n },
    { id: 'other', cents: 1_000_00n },
  ],
  rateBps: 2100,
});

function refuses(code: EngineErrorCode, run: () => unknown): void {
  assert.throws(run, (error: unknown) => error instanceof EngineError && error.code === code);
}

test('baseline excludes balance-sheet rows and uses signed adjustments', () => {
  const book = createBook(fixture());
  assert.deepEqual(book.current(), {
    revision: 0,
    figures: {
      revenue: 110_000_00n, expenses: 70_000_00n, bookIncome: 40_000_00n,
      netAdjustments: -1_500_00n, taxableIncome: 38_500_00n, illustrativeTax: 8_085_00n,
    },
  });
  assert.deepEqual(book.verify(), { revision: 0, status: 'matched' });
});

test('edit, repeat the same value, then edit a second input; each matches the independent recheck', () => {
  const book = createBook(fixture());
  const first = book.setAdjustment('dep', -1_500_00n);
  assert.equal(first.figures.illustrativeTax, 8_295_00n);
  assert.equal(first.revision, 1);
  assert.equal(book.setAdjustment('dep', -1_500_00n), first, 'an unchanged value is not a new revision');
  const second = book.setAdjustment('other', -500_00n);
  assert.equal(second.revision, 2);
  assert.equal(second.figures.netAdjustments, -2_000_00n);
  assert.equal(second.figures.taxableIncome, 38_000_00n);
  assert.equal(second.figures.illustrativeTax, 7_980_00n);
  assert.equal(book.adjustment('other'), -500_00n);
  assert.deepEqual(book.verify(), { revision: 2, status: 'matched' });
});

test('tax is rounded half up to the cent after a $0 floor', () => {
  const book = createBook({ ...fixture(), rows: [], adjustments: [{ id: 'test', cents: 50n }] });
  assert.equal(book.current().figures.illustrativeTax, 11n); // 10.5 cents rounds up
  const loss = book.setAdjustment('test', -100n);
  assert.equal(loss.figures.illustrativeTax, 0n);
  assert.equal(loss.figures.taxableIncome, -100n);
  assert.equal(book.verify().status, 'matched');
});

test('invalid edits are refused with a code and leave the book unchanged; results are frozen and isolated', () => {
  const input = fixture();
  const book = createBook(input);
  const before = book.current();
  (input.rows as unknown as { cents: bigint }[])[0]!.cents = 0n;
  (input.adjustments as unknown as { cents: bigint }[])[0]!.cents = 0n;
  for (const invalid of [1.9, Number.NaN, Number.POSITIVE_INFINITY, '100', 100]) {
    refuses('invalid-amount', () => book.setAdjustment('dep', invalid as unknown as bigint));
  }
  refuses('amount-out-of-range', () => book.setAdjustment('dep', MAX_INPUT_CENTS + 1n));
  refuses('unknown-adjustment', () => book.setAdjustment('missing', 0n));
  refuses('unknown-adjustment', () => book.adjustment('missing'));
  assert.equal(book.current(), before);
  assert.throws(() => {
    (before.figures as { revenue: bigint }).revenue = 0n;
  }, TypeError);
  assert.deepEqual(book.verify(), { revision: 0, status: 'matched' }, 'later changes to the input objects do not reach the book');
});

test('construction refuses bad accounts, rows, adjustments and rates', () => {
  const base = fixture();
  refuses('duplicate-account', () => createBook({ ...base, accounts: [...base.accounts, { id: 'cash', kind: 'balance' }] }));
  refuses('invalid-account', () => createBook({ ...base, accounts: [{ id: 'x', kind: 'asset' as 'balance' }] }));
  refuses('unknown-account', () => createBook({ ...base, rows: [{ account: 'nope', cents: 1n }] }));
  refuses('invalid-amount', () => createBook({ ...base, rows: [{ account: 'sales', cents: 1.5 as unknown as bigint }] }));
  refuses('duplicate-adjustment', () => createBook({ ...base, adjustments: [{ id: 'a', cents: 0n }, { id: 'a', cents: 1n }] }));
  for (const rateBps of [2100.5, -1, 10_001, '2100' as unknown as number]) refuses('invalid-rate', () => createBook({ ...base, rateBps }));
});

test('figures that would not fit a PostgreSQL bigint are refused, not wrapped', () => {
  const rows = Array.from({ length: 9_300 }, () => ({ account: 'sales', cents: MAX_INPUT_CENTS }));
  refuses('result-out-of-range', () => createBook({ ...fixture(), rows }));
});

test('2,000 deterministic edits each equal a freshly built book and pass the recheck', () => {
  const input = fixture();
  const values = new Map(input.adjustments.map((a) => [a.id, a.cents]));
  const book = createBook(input);
  for (let index = 0; index < 2_000; index += 1) {
    const id = index % 2 === 0 ? 'dep' : 'other';
    const cents = BigInt(((index * 1871) % 2_000_000) - 1_000_000);
    values.set(id, cents);
    const result = book.setAdjustment(id, cents);
    const fresh = createBook({ ...input, adjustments: [...values].map(([key, value]) => ({ id: key, cents: value })) });
    assert.deepEqual(result.figures, fresh.current().figures);
    assert.equal(book.verify().status, 'matched');
  }
});
