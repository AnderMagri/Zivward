/* The trial-balance reader: CSV splitting, header detection, exact amounts, and every refusal with its row. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  createBook,
  CsvError,
  parseCsv,
  readTrialBalance,
  toBook,
  type AccountKind,
  type Grid,
  type ReadResult,
  type TrialBalance,
} from '../src/index.ts';

const read = (csv: string): ReadResult => readTrialBalance(parseCsv(csv));
function ok(result: ReadResult): TrialBalance {
  if (!result.ok) assert.fail(`expected the file to be read, got: ${result.problems.map((p) => p.message).join(' | ')}`);
  return result.trialBalance;
}
function refused(result: ReadResult): string[] {
  assert.equal(result.ok, false, 'expected the file to be refused');
  return result.ok ? [] : result.problems.map((p) => (p.row === null ? p.message : `[${p.row}${p.column ?? ''}] ${p.message}`));
}
const NO_BRIDGE = { 'book-dep': 0n, 'tax-dep': 0n, 'non-deduct': 0n };
const figures = (tb: TrialBalance, chosen = new Map<string, AccountKind>(), bridge = NO_BRIDGE) => {
  const book = createBook({ ...toBook(tb, chosen, bridge), rateBps: 2100 });
  assert.equal(book.verify().status, 'matched');
  return book.current().figures;
};

test('CSV: quotes, doubled quotes, line breaks inside quotes, CRLF, byte-order mark, no final line break', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, ""y""","line\nbreak"\r\n,last'), [['a', 'b'], ['x, "y"', 'line\nbreak'], ['', 'last']]);
  assert.deepEqual(parseCsv('a,b\n'), [['a', 'b']]);
  assert.deepEqual(parseCsv('a,""\n'), [['a', '']]);
  assert.throws(() => parseCsv('a,"open\n'), (e: unknown) => e instanceof CsvError && e.row === 1 && /never closed/.test(e.message));
  assert.throws(() => parseCsv('a,b\nx"y,1'), (e: unknown) => e instanceof CsvError && e.row === 2 && /not enclosed/.test(e.message));
  assert.throws(() => parseCsv('a,"b"c'), /text follows a closing quote in column B/);
});

test('the Atlas sample CSV reads exactly: 18 accounts, $101,100,000 each side, illustrative tax $2,362,500', () => {
  const tb = ok(read(readFileSync(new URL('../../../ledgerfast/Atlas-Trial-Balance.csv', import.meta.url), 'utf8')));
  assert.equal(tb.headerRow, 1);
  assert.equal(tb.layout, 'debit-credit');
  assert.deepEqual(tb.columns, { account: 'A', name: 'B', debit: 'C', credit: 'D', kind: 'E' });
  assert.equal(tb.accounts.length, 18);
  assert.equal(tb.totalDebit, 10_110_000_000n);
  assert.equal(tb.totalCredit, 10_110_000_000n);
  assert.ok(tb.accounts.every((a) => a.kind !== null));
  // Revenue 72,000,000; expenses 43.2M + 8.1M + 2.6M + 1.2M + 1.4M + 3.5M + 0.6M = 60,600,000; book income 11,400,000.
  // Adjustments +1,400,000 − 1,700,000 + 150,000 = −150,000; taxable 11,250,000; 21% = 2,362,500.
  assert.deepEqual(figures(tb, new Map(), { 'book-dep': 140_000_000n, 'tax-dep': 170_000_000n, 'non-deduct': 15_000_000n }), {
    revenue: 7_200_000_000n,
    expenses: 6_060_000_000n,
    bookIncome: 1_140_000_000n,
    netAdjustments: -15_000_000n,
    taxableIncome: 1_125_000_000n,
    illustrativeTax: 236_250_000n,
  });
});

test('a report title above the header, header aliases, leading zeros, $ and commas, blank zero sides', () => {
  const tb = ok(
    read(
      [
        'Northwind Corp,,,,',
        'Trial balance as of December 31 2025,,,,',
        ',,,,',
        'Acct. #,Account Name,Debit ($),Credit ($),Account Type',
        '0100,Checking,"$1,000.50",,Bank',
        '0400,Sales,,"1,000.50",Income',
      ].join('\n'),
    ),
  );
  assert.equal(tb.headerRow, 4);
  assert.deepEqual(tb.accounts.map((a) => [a.id, a.name, a.kind, a.debit, a.credit]), [
    ['0100', 'Checking', 'balance', 100_050n, 0n],
    ['0400', 'Sales', 'revenue', 0n, 100_050n],
  ]);
});

test('amount text: exact cents or a refusal that names the cell', () => {
  const one = (debit: string) => read(`account,debit,credit\n1,"${debit}",\n2,,"${debit}"`);
  for (const [text, cents] of [['1234.56', 123_456n], ['1,234.5', 123_450n], ['.07', 7n], ['$ 0', 0n], ['10,000,000,000,000', 1_000_000_000_000_000n]] as const) {
    assert.equal(ok(one(text)).totalDebit, cents, text);
  }
  assert.match(refused(one('1.999'))[0]!, /\[2\] Row 2, column B \(1\.999\) has more than two decimal places/);
  assert.match(refused(one('1.234,56'))[0]!, /is not an amount in U\.S\. dollars/);
  assert.match(refused(one('12,34'))[0]!, /is not an amount/);
  assert.match(refused(one('=SUM(B1)'))[0]!, /is not an amount/);
  assert.match(refused(one('10,000,000,000,000.01'))[0]!, /larger than \$10 trillion/);
  assert.match(refused(one('-5'))[0]!, /Row 2, column B is negative/);
  assert.match(refused(one('(5)'))[0]!, /Row 2, column B is negative/);
  assert.match(refused(read('account,debit,credit\n1,5,5'))[0]!, /Row 2 has both a debit \(\$5\) and a credit \(\$5\)/);
});

test('one signed Balance column: debits positive, credits negative, (parentheses) or minus', () => {
  const tb = ok(read('Account,Description,Ending Balance,Type\n1000,Cash,"1,250.00",asset\n4000,Sales,"(1,000.00)",revenue\n5000,Rent,−250,expense\n4010,Returns,,revenue'));
  assert.equal(tb.layout, 'signed');
  assert.deepEqual(tb.accounts.map((a) => [a.id, a.debit, a.credit]), [['1000', 125_000n, 0n], ['4000', 0n, 100_000n], ['5000', 0n, 25_000n]]);
  assert.match(tb.notes.join(' '), /Rows without amounts were left out .*: 5\./);
});

test('excel cells: the stored number, never the rounded display; formulas noted; errors and floating-point noise refused', () => {
  const grid: Grid = [
    ['Account', 'Name', 'Debit', 'Credit', 'Type'],
    [{ text: '0100' }, 'Cash', { text: '1,235', number: 1234.56 }, null, 'balance'],
    ['4000', 'Sales', null, { text: '1,234.56', number: 1234.56, formula: true }, 'revenue'],
  ];
  const tb = ok(readTrialBalance(grid));
  assert.equal(tb.accounts[0]!.id, '0100');
  assert.equal(tb.totalDebit, 123_456n);
  assert.match(tb.notes.join(' '), /formulas; the results saved in the file were used: 3\./);

  const bad = (cell: Grid[number][number]) => refused(readTrialBalance([['account', 'debit', 'credit'], ['1', cell, null], ['2', null, cell]]))[0]!;
  assert.match(bad({ text: '0.3', number: 0.1 + 0.2 }), /holds 0\.30000000000000004, which has more than two decimal places/);
  assert.match(bad({ text: '#REF!', error: '#REF!' }), /shows the Excel error #REF!/);
  assert.match(bad({ text: '', formula: true, error: 'no-value' }), /formula saved without its result/);
  assert.match(bad({ text: '1E+21', number: 1e21 }), /larger than \$10 trillion/);
  assert.match(bad({ text: '0', number: 1e-7 }), /more than two decimal places/);
});

test('the file total row is checked to the cent; subtotal rows are left out', () => {
  const body = 'account,name,debit,credit\n1000,Cash,100.00,\n,Total assets,100.00,\n4000,Sales,,100.00\n';
  const tb = ok(read(`${body},Total,100.00,100.00`));
  assert.equal(tb.fileTotal?.row, 5);
  assert.match(tb.notes.join(' '), /total row \(row 5\) agrees with the account rows to the cent/);
  assert.match(tb.notes.join(' '), /Subtotal rows were left out: 3\./);
  assert.match(refused(read(`${body}TOTAL,,100.01,100.00`))[0]!, /\[5\] The file's total row \(row 5\) shows debits \$100\.01 and credits \$100, but the account rows add up to \$100 and \$100/);
});

test('a trial balance that does not balance is refused with the difference', () => {
  assert.match(refused(read('account,debit,credit\n1,100.00,\n2,,99.99'))[0]!, /debits \$100, credits \$99\.99, a difference of \$0\.01/);
});

test('repeated account numbers add up; a second name or type for the same number is refused', () => {
  const tb = ok(read('account,name,region,debit,credit,kind\n4000,Sales,FL,,60.00,revenue\n1000,Cash,FL,100.00,,balance\n4000,Sales,GA,,40.00,revenue'));
  assert.deepEqual(tb.accounts.map((a) => [a.id, a.credit, a.lines]), [['4000', 10_000n, 2], ['1000', 0n, 1]]);
  assert.deepEqual(tb.lines.map((l) => l.region), ['FL', 'FL', 'GA']);
  assert.match(refused(read('account,name,debit,credit\n1,Cash,1,\n1,Bank,,1'))[0]!, /\[3B\] Account 1 is named "Cash" in row 2 and "Bank" in row 3/);
  assert.match(refused(read('account,debit,credit,type\n1,1,,expense\n1,,1,revenue'))[0]!, /has type "expense" in row 2 and "revenue" in row 3/);
});

test('header problems: none found, semicolons, activity reports, two columns for one field', () => {
  assert.match(refused(read('a,b,c\n1,2,3'))[0]!, /No header row found in the first 30 rows/);
  assert.match(refused(read('account;debit;credit\n1;2;3'))[0]!, /semicolons or tabs/);
  assert.match(refused(read('account,beginning balance,debit,credit,ending balance\n1,0,1,,1'))[0]!, /\[1B\] Column B \(beginning balance\) suggests an activity report/);
  assert.match(refused(read('account,debit,debit,credit\n1,1,,1'))[0]!, /two debit columns \(B and C\)/);
  assert.match(refused(read('account,debit,credit\n,5,'))[0]!, /Row 2 has an amount but no account number/);
});

test('types: recognised words map to a kind; anything else is left for the user, and the book needs every type', () => {
  const tb = ok(read('account,name,debit,credit,type\n1,A,1,,Other Current Asset\n2,B,,1,Cost of Goods Sold\n3,C,,,\n4,D,0,,Mystery'));
  assert.deepEqual(tb.accounts.map((a) => [a.id, a.kind, a.typeText]), [['1', 'balance', 'Other Current Asset'], ['2', 'expense', 'Cost of Goods Sold'], ['4', null, 'Mystery']]);
  assert.throws(() => toBook(tb, new Map(), NO_BRIDGE), /Choose a type for account 4\./);
  assert.equal(toBook(tb, new Map([['4', 'balance']]), NO_BRIDGE).accounts[2]!.kind, 'balance');
  assert.throws(() => toBook(tb, new Map([['4', 'balance']]), { ...NO_BRIDGE, 'tax-dep': -1n }), /Tax depreciation deducted: enter a positive amount/);
});
