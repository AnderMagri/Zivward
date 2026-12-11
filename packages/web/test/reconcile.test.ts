/* The reconciliation workbook and the Excel reader, run with the vendored SheetJS build. No spreadsheet app is used:
   a small evaluator below computes the workbook's formulas the way Excel does (floating-point numbers, ROUND half
   away from zero), so these tests show what Excel will show when it opens the file. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildForm, createBook, FORM_1120_2025, FORM_LINES, formatUSD, linesFor, netCents, parseCsv, readTrialBalance, suggestLine, toBook, type AccountKind, type Cents, type TrialBalance } from '@zivward/engine';
import type { AccountTotal, FormView, Snapshot } from '../src/api.ts';
import { countsAs, NOT_CALCULATED, reconciliation, reconciliationFileName, reconciliationWorkbook, sides } from '../src/reconcile.ts';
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

// ------------------------------------------------------------------------------------------------ Form 1120 lines

/** The form as the API returns it (GET /v1/snapshots/:id/form), built by the engine for the same books. */
function formViewFrom(
  accounts: readonly { id: string; name: string; kind: AccountKind; cents: Cents }[],
  adjustments: readonly { id: string; label: string; cents: Cents }[],
  mapping: ReadonlyMap<string, string>,
  figures: { bookIncome: Cents; taxableIncome: Cents },
  snapshotRevision = 2,
): FormView {
  const form = buildForm({ accounts, adjustments, mapping, bookIncome: figures.bookIncome, taxableIncome: figures.taxableIncome });
  const money = (c: Cents | null) => (c === null ? null : String(c));
  return {
    catalog: FORM_1120_2025, snapshotId: 'snapshot-1', snapshotRevision, mappingRevision: 3, verified: true,
    complete: form.complete, ready: form.ready, accounts: accounts.length, unmapped: form.unmapped, problems: form.problems,
    checks: form.checks, warnings: form.warnings,
    lines: form.lines.map((l) => ({
      id: l.line.id, schedule: l.line.schedule, line: l.line.line, label: l.line.label, part: l.line.part, accepts: l.line.accepts, less: l.line.less,
      formula: l.formula, cents: money(l.cents), display: l.cents === null ? null : formatUSD(l.cents),
      sources: l.sources.map((s) => ({ kind: s.kind, id: s.id, label: s.label, cents: String(s.cents), display: formatUSD(s.cents) })),
    })),
  };
}

function harborLane() {
  const read = readTrialBalance(parseCsv(readFileSync(new URL('../../../test-files/Harbor-Lane-Supply-TB-2025.csv', import.meta.url), 'utf8')));
  assert.ok(read.ok);
  const accounts = read.trialBalance.accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind!, typeText: a.typeText, cents: netCents(a.kind!, a.debit, a.credit) }));
  const adjustments = [
    { id: 'book-dep', label: 'Book depreciation added back', cents: 15_218_233n },
    { id: 'tax-dep', label: 'Tax depreciation deducted', cents: -21_980_637n },
    { id: 'non-deduct', label: 'Nondeductible expenses added back', cents: 1_177_119n },
  ];
  const mapping = new Map(accounts.map((a) => [a.id, suggestLine(a)!] as const));
  return { accounts, adjustments, mapping };
}

test('Harbor Lane: with the form mapped, Excel recomputes every Form 1120 line from the accounts and all of them match', () => {
  const { accounts, adjustments, mapping } = harborLane();
  assert.equal(mapping.size, 48);
  const { snapshot, totals, figures } = snapshotFrom(accounts, adjustments);
  const form = formViewFrom(accounts, adjustments, mapping, figures);
  assert.ok(form.ready);
  const rec = reconciliation(snapshot, totals, 'now', form);
  assert.ok(rec.form);
  const sheet = openInExcel(reconciliationWorkbook(X, rec));
  const rows = rec.form.lineRows;
  assert.equal(Object.keys(rows).length, form.lines.length);
  assert.equal(sheet[`B${rows['p1.28']}`]?.v, NOT_CALCULATED, 'nothing pretends to be calculated');
  const value = evaluator(sheet);
  for (const line of form.lines) assert.equal(value(`D${rows[line.id]}`), 'MATCH', `${line.id}: Excel ${String(value(`B${rows[line.id]}`))}, LedgeFast ${line.cents}`);
  assert.equal(value(`B${rows['p1.28']}`), 69_856_950, 'line 28: $698,569.50');
  assert.equal(value(`B${rows['p1.20']}`), sheet[`C${rows['p1.20']}`]?.v);
  assert.equal(value(`B${rows['L.15']}`), 410_250_807, 'total assets: $4,102,508.07');
  assert.equal(value(`B${rows['L.28']}`), 410_250_807);
  assert.equal(value(`B${rec.form.taxableRow}`), 'MATCH');
  assert.equal(value(`B${rec.form.balanceSheetRow}`), 'BALANCED');
  assert.equal(value(`B${rec.verdictRow}`), 'ALL MATCH');
  assert.equal(sheet[`A${rec.verdictRow}`]?.v, 'All figures and form lines');
  // Each account shows its form line beside its debit and credit.
  const accountRow = (id: string) => Object.entries(sheet).find(([ref, c]) => /^A\d+$/.test(ref) && c?.v === id)![0].slice(1);
  const depreciation = accounts.find((a) => mapping.get(a.id) === 'p1.20')!;
  assert.equal(sheet[`G${accountRow(depreciation.id)}`]?.v, 'Line 20');
  assert.equal(sheet.B8?.v, 'Form 1120 (2025), mapping revision 3');
  assert.equal(value('B7'), 'YES', 'B7, which the guides name, is still the calculation check');
  assert.equal(reconciliationFileName(snapshot, rec), 'LedgeFast-reconciliation-Northwind-test-2025-12-31-rev2-map3.xlsx');
});

test('a form line that is off by one cent shows DIFFERENT, and the verdict says to check', () => {
  const { accounts, adjustments, mapping } = harborLane();
  const { snapshot, totals, figures } = snapshotFrom(accounts, adjustments);
  const form = formViewFrom(accounts, adjustments, mapping, figures);
  const wrong: FormView = { ...form, lines: form.lines.map((l) => (l.id === 'L.4' ? { ...l, cents: String(BigInt(l.cents!) + 1n) } : l)) };
  const rec = reconciliation(snapshot, totals, 'now', wrong);
  const value = evaluator(openInExcel(reconciliationWorkbook(X, rec)));
  assert.equal(value(`D${rec.form!.lineRows['L.4']}`), 'DIFFERENT');
  assert.equal(value(`D${rec.form!.lineRows['L.3']}`), 'MATCH');
  assert.equal(value(`B${rec.verdictRow}`), 'CHECK THE ROWS ABOVE');
});

test('the form is left out unless it is ready, verified and of the revision downloaded', () => {
  const { accounts, adjustments, mapping } = harborLane();
  const { snapshot, totals, figures } = snapshotFrom(accounts, adjustments);
  const partial = new Map([...mapping].slice(1));
  const cases: [string, FormView | null][] = [
    ['no form loaded', null],
    ['an account without a line', formViewFrom(accounts, adjustments, partial, figures)],
    ['an older revision', formViewFrom(accounts, adjustments, mapping, figures, 1)],
    ['figures not verified', { ...formViewFrom(accounts, adjustments, mapping, figures), verified: false }],
  ];
  for (const [why, form] of cases) {
    const rec = reconciliation(snapshot, totals, 'now', form);
    assert.equal(rec.form, null, why);
    const sheet = openInExcel(reconciliationWorkbook(X, rec));
    assert.match(String(sheet.B8?.v), /^Not included/, why);
    assert.equal(evaluator(sheet)(`B${rec.verdictRow}`), 'ALL MATCH', `${why}: the figures still reconcile`);
    assert.equal(reconciliationFileName(snapshot, rec), 'LedgeFast-reconciliation-Northwind-test-2025-12-31-rev2.xlsx');
  }
});

test('300 random books, randomly mapped: Excel’s form lines agree with the engine’s every time', () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let n = 0; n < 300; n += 1) {
    const accounts = Array.from({ length: 1 + Math.floor(random() * 40) }, (_, i) => ({
      id: String(1000 + i),
      name: `Account ${i}`,
      kind: (['revenue', 'expense', 'balance'] as const)[Math.floor(random() * 3)]!,
      cents: BigInt(Math.floor(random() * 2e11)) - (random() < 0.15 ? 10n ** 11n : 0n),
    }));
    const debits = accounts.reduce((sum, a) => sum + (a.kind === 'revenue' ? -a.cents : a.cents), 0n);
    accounts.push({ id: '9999', name: 'Retained earnings', kind: 'balance', cents: -debits });
    const adjustments = ['book-dep', 'tax-dep', 'non-deduct', 'other']
      .filter(() => random() < 0.7)
      .map((id) => ({ id, label: id, cents: (BigInt(Math.floor(random() * 1e10)) - 5n * 10n ** 9n) * (random() < 0.1 ? 0n : 1n) }));
    const mapping = new Map(accounts.map((a) => {
      const options = linesFor(a.kind);
      return [a.id, options[Math.floor(random() * options.length)]!.id] as const;
    }));
    const { snapshot, totals, figures } = snapshotFrom(accounts, adjustments);
    const form = formViewFrom(accounts, adjustments, mapping, figures);
    assert.ok(form.ready, `book ${n}`);
    const rec = reconciliation(snapshot, totals, 'now', form);
    const value = evaluator(openInExcel(reconciliationWorkbook(X, rec)));
    assert.equal(value(`B${rec.verdictRow}`), 'ALL MATCH', `book ${n}`);
  }
});

test('each form line counts debits or credits as the engine does', () => {
  for (const line of FORM_LINES) if (line.accepts !== null) assert.equal(countsAs(line), line.flow, line.id);
});
