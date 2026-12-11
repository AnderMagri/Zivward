/* Browser tests of importing a trial balance: a CSV with cents in every line, the Atlas Excel workbook, and files
   that must be refused. Every figure on screen is compared with values worked out by hand (packages/engine/test/
   golden.test.ts shows the arithmetic), and the downloaded reconciliation workbook is calculated as Excel would.
   See harness.ts for the set-up. Run from the repository root: npm run test:e2e */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { evaluator, openInExcel } from '../test/excel.ts';
import { assertContrast, close, local, PHONES, phoneAudit, startStack, tax, text, type Stack } from './harness.ts';

let stack: Stack;
before(async () => {
  stack = await startStack();
});
after(async () => {
  await stack?.stop();
});

// The "small company" case from golden.test.ts. Account 1590 has no type in the file, so it must be chosen.
const NORTHWIND = [
  'Northwind Traders (test)',
  'Trial balance at December 31 2025',
  '',
  'Account,Name,Debit,Credit,Type',
  '1000,Cash,"400,000.00",,asset',
  '1590,Accumulated depreciation,,"45,678.90",',
  '3000,Retained earnings,,"65,432.12",equity',
  '4000,Sales,,"1,234,567.89",income',
  '5000,Cost of goods sold,"600,000.00",,expense',
  '5100,Wages,"300,000.01",,expense',
  '5400,Depreciation,"45,678.90",,expense',
  ',Total,"1,345,678.91","1,345,678.91",',
].join('\r\n');

// Hand-computed: see golden.test.ts, "a small company with cents in every line and all three adjustments".
const EXPECTED = {
  revenue: '$1,234,567.89',
  expenses: '$945,678.91',
  bookIncome: '$288,888.98',
  netAdjustments: '−$14,444.55',
  taxableIncome: '$274,444.43',
  illustrativeTax: '$57,633.33',
};

async function choose(page: Page, name: string, contents: string | Buffer) {
  await page.locator('#tb-file').setInputFiles({ name, mimeType: name.endsWith('.csv') ? 'text/csv' : 'application/octet-stream', buffer: typeof contents === 'string' ? Buffer.from(contents) : contents });
}
const previewRow = async (page: Page, label: string) => (await page.locator('.preview-table tr', { hasText: label }).locator('td').textContent())?.trim();

test('a CSV with cents in every line: read, checked, typed, previewed, saved, and every figure equals the hand-computed value', async () => {
  const page = await local(`${stack.base}/`);
  await page.getByRole('link', { name: 'Import a trial balance' }).click();
  await page.getByRole('heading', { level: 1, name: 'Import a trial balance' }).waitFor();
  await choose(page, 'northwind.csv', NORTHWIND);

  await page.getByRole('heading', { name: '7 accounts read' }).waitFor();
  assert.deepEqual(await page.locator('.totals dd').allTextContents(), ['$1,345,678.91', '$1,345,678.91', '$0']);
  assert.match((await page.locator('.note-list').textContent()) ?? '', /total row \(row 12\) agrees with the account rows to the cent/);
  // The account table shows each line's side as in the file.
  const row = (id: string) => page.locator('tbody tr', { has: page.locator('.account-id', { hasText: id }) });
  assert.deepEqual(await row('5100').locator('td.amount').allTextContents(), ['$300,000.01', '']);
  assert.deepEqual(await row('1590').locator('td.amount').allTextContents(), ['', '$45,678.90']);

  // Nothing is saved while anything is missing; the first field that needs attention gets focus.
  await page.getByRole('button', { name: 'Create snapshot' }).click();
  await page.getByText('Choose a type for one account.').waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-invalid') === 'true');
  assert.equal(await page.locator('[aria-invalid="true"]').count(), 6, 'type, company, period end and three amounts');
  assert.match(await text(page, '#company-error'), /Enter the company name/);
  assert.match(await text(page, '#bridge-tax-dep-error'), /Enter an amount, or 0/);
  assert.match(await text(page, '#bridge-book-dep-help'), /In this file: 5400 Depreciation \$45,678\.90/);

  await row('1590').locator('select').selectOption('balance');
  await page.locator('#company').fill('Northwind Traders (test)');
  await page.locator('#period-end').fill('2025-12-31');
  await page.locator('#bridge-book-dep').fill('45,678.90');
  await page.locator('#bridge-tax-dep').fill('−61,234.56'); // typed with its minus sign, as the bridge shows it
  await page.locator('#bridge-non-deduct').fill('$1,111.11');
  await page.locator('.preview-table').waitFor();
  assert.equal(await previewRow(page, 'Revenue'), EXPECTED.revenue);
  assert.equal(await previewRow(page, 'Expenses'), EXPECTED.expenses);
  assert.equal(await previewRow(page, 'Book income'), EXPECTED.bookIncome);
  assert.equal(await previewRow(page, 'Net adjustments'), EXPECTED.netAdjustments);
  assert.equal(await previewRow(page, 'Taxable income'), EXPECTED.taxableIncome);
  assert.equal(await previewRow(page, 'Illustrative federal tax'), EXPECTED.illustrativeTax);
  await page.getByText('The independent recheck matched these figures.').waitFor();
  await assertContrast(page, 'import preview');

  await page.getByRole('button', { name: 'Create snapshot' }).click();
  await page.getByRole('heading', { level: 1, name: 'Northwind Traders (test)' }).waitFor();
  assert.equal(await tax(page), EXPECTED.illustrativeTax);
  assert.match(await text(page, '.trail .check'), /Independent recheck matched\s*Revision 0/);
  const trace = (await page.locator('.trace').textContent()) ?? '';
  for (const value of Object.values(EXPECTED)) assert.ok(trace.includes(value.replace('−', '')), `trail shows ${value}`);
  const bridge = (await page.locator('.bridge, .panel', { hasText: 'Tax depreciation deducted' }).first().textContent()) ?? '';
  assert.match(bridge, /Book depreciation added back[\s\S]*\$45,678\.90/);
  assert.match(bridge, /Tax depreciation deducted[\s\S]*−\$61,234\.56/);
  assert.match(bridge, /Nondeductible expenses added back[\s\S]*\$1,111\.11/);
  assert.match((await page.locator('.books').textContent()) ?? '', /7 accounts from 7 ledger lines/);
  // The source books show each account on its side, as in the file.
  const books = (id: string) => page.locator('.books tbody tr', { has: page.locator('.account-id', { hasText: id }) }).locator('td');
  assert.deepEqual((await books('1590').allTextContents()).slice(2), ['', '$45,678.90']);
  assert.deepEqual((await books('5100').allTextContents()).slice(2), ['$300,000.01', '']);
  assert.deepEqual((await books('4000').allTextContents()).slice(2), ['', '$1,234,567.89']);

  // The reconciliation workbook, calculated as Excel does, agrees with every figure.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download reconciliation (Excel)' }).click()]);
  assert.match(download.suggestedFilename(), /^LedgeFast-reconciliation-Northwind-Traders-test-2025-12-31-rev0\.xlsx$/);
  const sheet = openInExcel((await readFile((await download.path())!)).buffer as ArrayBuffer);
  const value = evaluator(sheet);
  const verdict = Object.entries(sheet).find(([, cell]) => typeof cell?.f === 'string' && cell.f.includes('ALL MATCH'))![0];
  assert.equal(value(verdict), 'ALL MATCH');
  const figureRow = (label: string) => Object.entries(sheet).find(([address, cell]) => address.startsWith('A') && cell?.v === label)![0].slice(1);
  assert.equal(value(`B${figureRow('Illustrative tax')}`), 5_763_333, 'Excel: 27,444,443 cents × 2100 / 10000 = 5,763,333.03 → 5,763,333');
  assert.equal(value(`B${figureRow('Revenue')}`), 123_456_789);
  await close(page);
});

test('the Atlas Excel workbook: header in row 4, every type chosen by hand, illustrative tax $2,362,500', async () => {
  const page = await local(`${stack.base}/import`);
  await choose(page, 'Atlas-Sample.xlsx', await readFile(new URL('../../../ledgerfast/Atlas-Sample.xlsx', import.meta.url)));
  await page.getByRole('heading', { name: '18 accounts read' }).waitFor();
  assert.match((await page.locator('#check-title').locator('xpath=../../following-sibling::p[1]').textContent()) ?? '', /Atlas-Sample\.xlsx, sheet .*: header in row 4, 18 account rows/);
  assert.deepEqual(await page.locator('.totals dd').allTextContents(), ['$101,100,000', '$101,100,000', '$0']);
  const selects = page.locator('.tb-table select');
  for (let i = 0; i < 18; i += 1) {
    const id = (await page.locator('.tb-table .account-id').nth(i).textContent())!.trim();
    await selects.nth(i).selectOption(id.startsWith('4') ? 'revenue' : id.startsWith('5') ? 'expense' : 'balance');
  }
  await page.locator('#company').fill('Atlas Auto Parts (fictional)');
  await page.locator('#period-end').fill('2025-12-31');
  await page.locator('#bridge-book-dep').fill('1,400,000');
  await page.locator('#bridge-tax-dep').fill('1,700,000');
  await page.locator('#bridge-non-deduct').fill('150,000');
  assert.equal(await previewRow(page, 'Book income'), '$11,400,000');
  assert.equal(await previewRow(page, 'Illustrative federal tax'), '$2,362,500');
  await page.getByRole('button', { name: 'Create snapshot' }).click();
  await page.getByRole('heading', { level: 1, name: 'Atlas Auto Parts (fictional)' }).waitFor();
  assert.equal(await tax(page), '$2,362,500');
  await close(page);
});

test('files that cannot be read exactly are refused with the row, and nothing is saved', async () => {
  const before = await (await fetch(`${stack.apiBase}/v1/snapshots`, { headers: { authorization: `Bearer ${stack.token}` } })).json() as { snapshots: unknown[] };
  const page = await local(`${stack.base}/import`);
  const cases: [string, string, RegExp][] = [
    ['unbalanced.csv', 'account,debit,credit\n1000,100.00,\n4000,,99.99', /debits \$100, credits \$99\.99, a difference of \$0\.01/],
    ['decimals.csv', 'account,debit,credit\n1000,100.001,\n4000,,100.001', /Row 2, column B \(100\.001\) has more than two decimal places/],
    ['activity.csv', 'account,opening balance,debit,credit\n1000,0,1,', /suggests an activity report/],
    ['total.csv', 'account,name,debit,credit\n1000,Cash,100.00,\n4000,Sales,,100.00\n,Total,100.00,100.01', /total row \(row 4\) shows debits \$100 and credits \$100\.01/],
    ['old.xls', 'not really excel', /Save the file from Excel as \.xlsx/],
    ['broken.xlsx', 'not a zip file at all, just text', /not an \.xlsx workbook/],
  ];
  for (const [name, contents, message] of cases) {
    await choose(page, name, contents);
    await page.locator('.problems, [role="alert"].error', { hasText: message }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Create snapshot' }).count(), 0, `${name}: no way to save`);
  }
  await choose(page, 'unbalanced.csv', 'account,debit,credit\n1000,100.00,\n4000,,99.99');
  await page.locator('.problems').waitFor();
  await assertContrast(page, 'import problems');
  // The same file name again, fixed: it is read afresh.
  await choose(page, 'unbalanced.csv', 'account,debit,credit,type\n1000,100.00,,asset\n4000,,100.00,income');
  await page.getByRole('heading', { name: '2 accounts read' }).waitFor();
  assert.equal(await page.locator('.problems').count(), 0);
  const later = await (await fetch(`${stack.apiBase}/v1/snapshots`, { headers: { authorization: `Bearer ${stack.token}` } })).json() as { snapshots: unknown[] };
  assert.equal(later.snapshots.length, before.snapshots.length);
  await close(page);
});

for (const viewport of PHONES) {
  test(`import on a phone at ${viewport.width} px: no sideways page scroll, 12 px text, 44 px targets`, async () => {
    const page = await local(`${stack.base}/import`, { viewport, isMobile: true, hasTouch: true });
    await choose(page, 'northwind.csv', NORTHWIND);
    await page.getByRole('heading', { name: '7 accounts read' }).waitFor();
    const { taxInFirstScreen: _none, ...audit } = await page.evaluate(phoneAudit);
    assert.deepEqual(audit, { horizontalScroll: false, smallTargets: [], smallText: [] });
    await close(page);
  });
}
