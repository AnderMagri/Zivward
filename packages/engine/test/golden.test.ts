/*
 * Hand-computed cases. Each starts from the text of a trial-balance file and ends at the illustrative tax, through
 * the same code the app uses (readTrialBalance → toBook → createBook), and checks every figure against arithmetic
 * written out by hand in the comments. Nothing here is computed by the code under test.
 * The illustrative model: book income = revenue − expenses; taxable = book income + adjustments; tax = 21% of
 * taxable income, rounded half up to the cent, never below $0.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBook, formatUSD, parseCsv, readTrialBalance, toBook, type BridgeLineId, type Cents } from '../src/index.ts';

type Expected = { revenue: string; expenses: string; bookIncome: string; netAdjustments: string; taxableIncome: string; illustrativeTax: string };
const ZERO = { 'book-dep': 0n, 'tax-dep': 0n, 'non-deduct': 0n };

function run(csv: string, bridge: Record<BridgeLineId, Cents> = ZERO): Expected {
  const read = readTrialBalance(parseCsv(csv));
  if (!read.ok) assert.fail(read.problems.map((p) => p.message).join(' | '));
  const book = createBook({ ...toBook(read.trialBalance, new Map(), bridge), rateBps: 2100 });
  assert.equal(book.verify().status, 'matched', 'the independent recheck agrees');
  const f = book.current().figures;
  return {
    revenue: formatUSD(f.revenue),
    expenses: formatUSD(f.expenses),
    bookIncome: formatUSD(f.bookIncome),
    netAdjustments: formatUSD(f.netAdjustments),
    taxableIncome: formatUSD(f.taxableIncome),
    illustrativeTax: formatUSD(f.illustrativeTax),
  };
}
const tb = (...lines: string[]) => ['account,name,debit,credit,type', ...lines].join('\n');

test('a small company with cents in every line and all three adjustments', () => {
  // Revenue 1,234,567.89. Expenses 600,000.00 + 300,000.01 + 45,678.90 = 945,678.91.
  // Book income 1,234,567.89 − 945,678.91 = 288,888.98.
  // Adjustments +45,678.90 − 61,234.56 + 1,111.11 = −14,444.55. Taxable 288,888.98 − 14,444.55 = 274,444.43.
  // Tax 274,444.43 × 0.21 = 57,633.3303 → 57,633.33.
  // Debits 600,000.00 + 300,000.01 + 45,678.90 + 400,000.00 = 1,345,678.91
  //   = credits 1,234,567.89 + 45,678.90 + 65,432.12.
  const csv = tb(
    '1000,Cash,"400,000.00",,asset',
    '1590,Accumulated depreciation,,"45,678.90",asset',
    '3000,Retained earnings,,"65,432.12",equity',
    '4000,Sales,,"1,234,567.89",income',
    '5000,Cost of goods sold,"600,000.00",,expense',
    '5100,Wages,"300,000.01",,expense',
    '5400,Depreciation,"45,678.90",,expense',
  );
  assert.deepEqual(run(csv, { 'book-dep': 4_567_890n, 'tax-dep': 6_123_456n, 'non-deduct': 111_111n }), {
    revenue: '$1,234,567.89',
    expenses: '$945,678.91',
    bookIncome: '$288,888.98',
    netAdjustments: '−$14,444.55',
    taxableIncome: '$274,444.43',
    illustrativeTax: '$57,633.33',
  });
});

test('rounding: exactly half a cent rounds up, anything less rounds down', () => {
  // Taxable income in cents → 21% in cents → rounded: 1 → 0.21 → 0; 2 → 0.42 → 0; 3 → 0.63 → 1; 7 → 1.47 → 1;
  // 10 → 2.1 → 2; 12 → 2.52 → 3; 50 → 10.5 → 11; 100 → 21; 150 → 31.5 → 32; 250 → 52.5 → 53.
  const cases: [string, string][] = [
    ['0.01', '$0'], ['0.02', '$0'], ['0.03', '$0.01'], ['0.07', '$0.01'], ['0.10', '$0.02'],
    ['0.12', '$0.03'], ['0.50', '$0.11'], ['1.00', '$0.21'], ['1.50', '$0.32'], ['2.50', '$0.53'],
  ];
  for (const [amount, tax] of cases) {
    assert.equal(run(tb(`1000,Cash,${amount},,asset`, `4000,Sales,,${amount},income`)).illustrativeTax, tax, `taxable ${amount}`);
  }
});

test('a book loss gives $0 tax; an add-back can turn it into taxable income', () => {
  // Revenue 1,000.00, expenses 1,500.00: book income −500.00 → no tax.
  // Debits 1,500.00 = credits 1,000.00 + 500.00.
  const csv = tb('2000,Accounts payable,,500.00,liability', '4000,Sales,,"1,000.00",income', '5000,Rent,"1,500.00",,expense');
  assert.deepEqual(run(csv), {
    revenue: '$1,000', expenses: '$1,500', bookIncome: '−$500', netAdjustments: '$0', taxableIncome: '−$500', illustrativeTax: '$0',
  });
  // Nondeductible expenses 700.00 added back: taxable −500.00 + 700.00 = 200.00; tax 200.00 × 0.21 = 42.00.
  assert.equal(run(csv, { ...ZERO, 'non-deduct': 70_000n }).illustrativeTax, '$42');
});

test('contra accounts: sales returns reduce revenue, purchase discounts reduce expenses', () => {
  // Revenue 10,000.00 − returns 400.00 = 9,600.00. Expenses 6,000.00 − discounts 120.00 = 5,880.00.
  // Book income 3,720.00; tax 3,720.00 × 0.21 = 781.20.
  // Debits 400.00 + 6,000.00 + 3,720.00 = 10,120.00 = credits 10,000.00 + 120.00.
  const csv = tb(
    '1000,Cash,"3,720.00",,asset',
    '4000,Sales,,"10,000.00",income',
    '4010,Sales returns,400.00,,income',
    '5000,Cost of goods sold,"6,000.00",,expense',
    '5010,Purchase discounts,,120.00,expense',
  );
  const expected = { revenue: '$9,600', expenses: '$5,880', bookIncome: '$3,720', netAdjustments: '$0', taxableIncome: '$3,720', illustrativeTax: '$781.20' };
  assert.deepEqual(run(csv), expected);
  // The same books as one signed Balance column (debits positive, credits negative) give the same figures.
  const signed = ['account,name,balance,type', '1000,Cash,3720,asset', '4000,Sales,(10000),income', '4010,Sales returns,400,income', '5000,Cost of goods sold,6000,expense', '5010,Purchase discounts,-120,expense'];
  assert.deepEqual(run(signed.join('\n')), expected);
});

test('balance-sheet accounts never enter income, however large', () => {
  // Revenue 100.00, expenses 40.00: book income 60.00; tax 12.60. Cash and the loan (5,000,000.00 each) are ignored.
  // Debits 5,000,000.00 + 40.00 + 60.00 = 5,000,100.00 = credits 5,000,000.00 + 100.00.
  const csv = tb('1000,Cash,"5,000,000.00",,asset', '1100,Receivables,60.00,,asset', '2200,Loan,,"5,000,000.00",liability', '4000,Sales,,100.00,income', '5300,Rent,40.00,,expense');
  assert.deepEqual(run(csv), { revenue: '$100', expenses: '$40', bookIncome: '$60', netAdjustments: '$0', taxableIncome: '$60', illustrativeTax: '$12.60' });
});

test('sums that floating-point arithmetic gets wrong are exact', () => {
  // 0.10 + 0.20 = 0.30 exactly (as floating point: 0.30000000000000004). Tax 0.30 × 0.21 = 0.063 → 0.06.
  assert.equal(0.1 + 0.2 === 0.3, false);
  assert.equal(run(tb('1000,Cash,0.30,,asset', '4000,Sales,,0.10,income', '4000,Sales,,0.20,income')).revenue, '$0.30');
  // One thousand lines of 0.01 = 10.00 exactly (as floating point: 9.999999999999831). Tax 10.00 × 0.21 = 2.10.
  const pennies = Array.from({ length: 1000 }, () => '4000,Sales,,0.01,income');
  const figures = run(tb('1000,Cash,10.00,,asset', ...pennies));
  assert.equal(figures.revenue, '$10');
  assert.equal(figures.illustrativeTax, '$2.10');
});

test('amounts near the $10 trillion line limit stay exact', () => {
  // Revenue 9,999,999,999,999.99: 999,999,999,999,999 cents × 21 = 20,999,999,999,999,979; ÷ 100 = 209,999,999,999,999.79
  // cents → 210,000,000,000,000 cents = 2,100,000,000,000.00. (Floating point gives 2,099,999,999,999.9978.)
  const top = '"9,999,999,999,999.99"';
  assert.equal(run(tb(`1000,Cash,${top},,asset`, `4000,Sales,,${top},income`)).illustrativeTax, '$2,100,000,000,000');
  // Two lines of 10,000,000,000,000.00 each: revenue 20,000,000,000,000.00; tax 4,200,000,000,000.00.
  const limit = '"10,000,000,000,000.00"';
  const figures = run(tb(`1000,Cash,${limit},,asset`, `1000,Cash,${limit},,asset`, `4000,Sales,,${limit},income`, `4000,Sales,,${limit},income`));
  assert.deepEqual([figures.revenue, figures.illustrativeTax], ['$20,000,000,000,000', '$4,200,000,000,000']);
});
