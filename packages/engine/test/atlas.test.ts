/* Atlas fixtures ported from ledgerfast/data-test.cjs and the engine-level steps of paths-test.cjs.
   Expected values are hand-computed, not read from the engine. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBook, formatUSD, parseUSD } from '../src/index.ts';
import { accounts, atlasInput, expandRows, regions, rows } from './fixtures/atlas.ts';

test('the 11 synthetic regions reconcile to the $101.1M trial balance', () => {
  assert.equal(rows.length, 198);
  assert.equal(new Set(rows.map((row) => row.region)).size, regions.length);
  const side = new Map(accounts.map((account) => [account.id, account.side]));
  const totals = { debit: 0n, credit: 0n };
  for (const row of rows) totals[side.get(row.account)!] += row.cents;
  assert.deepEqual(totals, { debit: 10_110_000_000n, credit: 10_110_000_000n });
  for (const account of accounts) {
    assert.equal(rows.filter((row) => row.account === account.id).reduce((sum, row) => sum + row.cents, 0n), account.cents);
  }
});

test('baseline and $1.9M scenario on the 198 summary rows and on 237,600 detail rows', () => {
  for (const ledger of [rows, expandRows()]) {
    const book = createBook(atlasInput(ledger));
    const before = book.current().figures;
    assert.equal(before.bookIncome, 1_140_000_000n);
    assert.equal(before.taxableIncome, 1_125_000_000n);
    assert.equal(before.illustrativeTax, 236_250_000n);
    const after = book.setAdjustment('tax-dep', -190_000_000n).figures;
    assert.equal(after.bookIncome, before.bookIncome);
    assert.equal(after.taxableIncome, 1_105_000_000n);
    assert.equal(after.illustrativeTax, 232_050_000n);
    assert.equal(after.illustrativeTax - before.illustrativeTax, -4_200_000n);
    assert.equal(book.verify().status, 'matched');
  }
});

test('typed deductions give the expected taxable income and tax, including half-cent rounding and a loss', () => {
  const book = createBook(atlasInput());
  for (const [deduction, taxable, tax] of [
    ['1,900,000', '$11,050,000', '$2,320,500'],
    ['1,700,000.50', '$11,249,999.50', '$2,362,499.90'], // 2,362,499.895 rounds half up
    ['100,000,000', '−$87,050,000', '$0'], // a loss is floored at $0 tax; no NOL is modeled
    ['1,700,000', '$11,250,000', '$2,362,500'],
  ] as const) {
    const { figures } = book.setAdjustment('tax-dep', -parseUSD(deduction));
    assert.equal(formatUSD(figures.bookIncome), '$11,400,000');
    assert.equal(formatUSD(figures.taxableIncome), taxable);
    assert.equal(formatUSD(figures.illustrativeTax), tax);
    assert.equal(book.verify().status, 'matched');
  }
});
