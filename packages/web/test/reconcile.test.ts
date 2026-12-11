/* The reconciliation workbook and the Excel reader, run with the vendored SheetJS build. No spreadsheet app is used:
   a small evaluator below computes the workbook's formulas the way Excel does (floating-point numbers, ROUND half
   away from zero), so these tests show what Excel will show when it opens the file. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createBook, formatUSD, netCents, parseCsv, readTrialBalance, toBook, type AccountKind, type Cents, type TrialBalance } from '@zivward/engine';
import type { AccountTotal, Snapshot } from '../src/api.ts';
import { NOT_CALCULATED, reconciliation, reconciliationWorkbook, sides } from '../src/reconcile.ts';
import { checkXlsxContainer, FileProblem, openWorkbook } from '../src/sheet.ts';
import { evaluator, openInExcel, X } from './excel.ts';

/** A snapshot as the API returns it, from engine figures (the API computes them the same way). */
function snapshotFrom(accounts: { id: string; name: string; kind: AccountKind; cents: Cents }[], adjustments: { id: string; label: string; cents: Cents }[], rateBps = 2100) {
  const figures = createBook({ accounts, rows: accounts.map(({ id, cents }) => ({ account: id, cents })), adjustments, rateBps }).current().figures;
  const snapshot = {
    companyName: 'Northwind (test)', periodEnd: '2025-12-31', label: 'Test', revision: 2, rateBps,
    adjustments: adjustments.map((a) => ({ id: a.id, label: a.label, cents: String(a.cents), display: formatUSD(a.cents) })),
    result: {
      engineVersion: '0.1.0', rulesVersion: 'demo-flat-rate-1',
      figures: {
        cents: Object.fromEntries(Object.entries(figures).map(([k, v]) => [k, String(v)])),
        display: Object.fromEntries(Object.entries(figures).map(([k, v]) => [k, formatUSD(v)])),
      },
    },
  } as unknown as Snapshot;
  const totals: AccountTotal[] = accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, typeText: '', rows: 1, cents: String(a.cents), display: formatUSD(a.cents) }));
  return { snapshot, totals, figures };
}

function atlasCsv(): TrialBalance {
  const read = readTrialBalance(parseCsv(readFileSync(new URL('../../../ledgerfast/Atlas-Trial-Balance.csv', import.meta.url), 'utf8')));
  assert.ok(read.ok);
  return read.trialBalance;
}


test('Atlas: the workbook, calculated as Excel does, matches every figure; before calculation it says NOT CALCULATED', () => {
  const atlas = atlasCsv().accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind!, cents: netCents(a.kind!, a.debit, a.credit) }));
  const { snapshot, totals } = snapshotFrom(atlas, [
    { id: 'book-dep', label: 'Book depreciation added back', cents: 140_000_000n },
    { id: 'tax-dep', label: 'Tax depreciation deducted', cents: -170_000_000n },
    { id: 'non-deduct', label: 'Nondeductible expenses added back', cents: 15_000_000n },
  ]);
  const rec = reconciliation(snapshot, totals, '2026-12-11T12:00:00Z');
  const sheet = openInExcel(reconciliationWorkbook(X, rec));
  assert.equal(sheet[`B${rec.verdictRow}`]?.v, NOT_CALCULATED, 'nothing pretends to be calculated');
  const value = evaluator(sheet);
  assert.equal(value(`B${rec.verdictRow}`), 'ALL MATCH');
  assert.equal(value(`B${rec.figureRows.illustrativeTax}`), 236_250_000);
  assert.equal(value(`B${rec.figureRows.revenue}`), 7_200_000_000);
  // Debit and credit columns match the Atlas file: $101,100,000 each.
  const total = rec.totalRow;
  assert.equal(sheet[`A${total}`]?.v, 'Total');
  assert.equal(value(`J${rec.balanceRow}`), 'BALANCED');
  assert.equal(value(`E${total}`), 101_100_000);
  assert.equal(value(`F${total}`), 101_100_000);
});

test('a LedgeFast figure that is off by one cent shows DIFFERENT, and the verdict says to check', () => {
  const { snapshot, totals } = snapshotFrom(
    [{ id: '4000', name: 'Sales', kind: 'revenue', cents: 50n }, { id: '1000', name: 'Cash', kind: 'balance', cents: 50n }],
    [],
  );
  const wrong = { ...snapshot, result: { ...snapshot.result, figures: { ...snapshot.result.figures, cents: { ...snapshot.result.figures.cents, illustrativeTax: '10' } } } } as Snapshot;
  const rec = reconciliation(wrong, totals, 'now');
  const value = evaluator(openInExcel(reconciliationWorkbook(X, rec)));
  assert.equal(value(`B${rec.figureRows.illustrativeTax}`), 11, 'Excel: 50 cents × 21% = 10.5 → 11');
  assert.equal(value(`D${rec.figureRows.illustrativeTax}`), 'DIFFERENT');
  assert.equal(value(`B${rec.verdictRow}`), 'CHECK THE ROWS ABOVE');
});

test('500 random books: Excel’s arithmetic on the workbook agrees with the engine every time', () => {
  let seed = 99;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let n = 0; n < 500; n += 1) {
    const accounts = Array.from({ length: 1 + Math.floor(random() * 30) }, (_, i) => ({
      id: String(1000 + i).padStart(5, '0'),
      name: `Account ${i}`,
      kind: (['revenue', 'expense', 'balance'] as const)[Math.floor(random() * 3)]!,
      cents: BigInt(Math.floor(random() * 2e11)) - (random() < 0.15 ? 10n ** 11n : 0n),
    }));
    // Balance the books (debits = credits) on one balance-sheet account.
    const debits = accounts.reduce((sum, a) => sum + (a.kind === 'revenue' ? -a.cents : a.cents), 0n);
    accounts.push({ id: '99999', name: 'Equity', kind: 'balance', cents: -debits });
    const adjustments = [{ id: 'book-dep', label: 'Book', cents: BigInt(Math.floor(random() * 1e10)) }, { id: 'tax-dep', label: 'Tax', cents: -BigInt(Math.floor(random() * 1e10)) }];
    const { snapshot, totals } = snapshotFrom(accounts, adjustments, random() < 0.5 ? 2100 : Math.floor(random() * 10_001));
    const rec = reconciliation(snapshot, totals, 'now');
    const value = evaluator(openInExcel(reconciliationWorkbook(X, rec)));
    assert.equal(value(`B${rec.verdictRow}`), 'ALL MATCH', `book ${n}`);
  }
});

test('debit and credit sides follow the account type', () => {
  assert.deepEqual(sides('revenue', 500n), { debit: 0n, credit: 500n });
  assert.deepEqual(sides('revenue', -40n), { debit: 40n, credit: 0n }); // sales returns
  assert.deepEqual(sides('expense', 300n), { debit: 300n, credit: 0n });
  assert.deepEqual(sides('expense', -12n), { debit: 0n, credit: 12n }); // purchase discounts
  assert.deepEqual(sides('balance', -700n), { debit: 0n, credit: 700n });
});

test('Excel reader: the Atlas workbook reads to the same trial balance as the Atlas CSV', () => {
  const book = openWorkbook(X, new Uint8Array(readFileSync(new URL('../../../ledgerfast/Atlas-Sample.xlsx', import.meta.url))));
  const sheet = book.sheetNames.find((s) => readTrialBalance(book.grid(s)).ok);
  assert.ok(sheet, 'a sheet with a trial balance');
  const read = readTrialBalance(book.grid(sheet));
  assert.ok(read.ok);
  assert.equal(read.trialBalance.headerRow, 4);
  assert.equal(read.trialBalance.accounts.length, 18);
  assert.equal(read.trialBalance.totalDebit, 10_110_000_000n);
  // The workbook has no Type column: types come from the Atlas CSV, and every account needs one.
  assert.ok(read.trialBalance.accounts.every((a) => a.kind === null));
  const chosen = new Map(atlasCsv().accounts.map((a) => [a.id, a.kind!] as const));
  assert.deepEqual(read.trialBalance.accounts.map((a) => [a.id, a.name, a.debit, a.credit]), atlasCsv().accounts.map((a) => [a.id, a.name, a.debit, a.credit]));
  const figures = createBook({ ...toBook(read.trialBalance, chosen, { 'book-dep': 140_000_000n, 'tax-dep': 170_000_000n, 'non-deduct': 15_000_000n }), rateBps: 2100 }).current().figures;
  assert.equal(figures.illustrativeTax, 236_250_000n);
});

test('Excel reader refuses files that are not plain workbooks', () => {
  assert.throws(() => checkXlsxContainer(new TextEncoder().encode('account,debit,credit\n1,2,3\n'.repeat(3))), FileProblem);
  assert.throws(() => checkXlsxContainer(new Uint8Array(10)), /no larger than 8 MB/);
});
