/* Browser tests of Phase 1, Form 1120 mapping, with the Harbor Lane sample (test-files/): import it, map every account
   with the suggestions, save, and compare the form with the values worked out by hand (packages/engine/test/
   form1120.test.ts), and check the reconciliation workbook's form lines as Excel computes them. Then a conflict between two tabs, the mapping carried to the next period, both themes and phones.
   See harness.ts for the set-up. Run from the repository root: npm run test:e2e */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { FORM_LINES } from '@zivward/engine';
import { evaluator, openInExcel } from '../test/excel.ts';
import { announced, assertContrast, close, local, PHONES, phoneAudit, startStack, tax, text, type Stack } from './harness.ts';

let stack: Stack;
before(async () => {
  stack = await startStack();
});
after(async () => {
  await stack?.stop();
});

const COMPANY = 'Harbor Lane Supply Co. (test)';
const harborCsv = () => readFile(new URL('../../../test-files/Harbor-Lane-Supply-TB-2025.csv', import.meta.url));

/** Imports the Harbor Lane file for this period, as a new company or the existing one. Ends on the review screen. */
async function importHarbor(page: Page, periodEnd: string, existing: boolean) {
  await page.getByRole('link', { name: 'Import a trial balance' }).click();
  await page.getByRole('heading', { level: 1, name: 'Import a trial balance' }).waitFor();
  await page.locator('#tb-file').setInputFiles({ name: 'Harbor-Lane-Supply-TB-2025.csv', mimeType: 'text/csv', buffer: await harborCsv() });
  await page.getByRole('heading', { name: '48 accounts read' }).waitFor();
  if (existing) {
    const value = await page.locator('#company-choice option', { hasText: COMPANY }).getAttribute('value');
    await page.locator('#company-choice').selectOption(value!);
    assert.equal(await page.locator('#company').count(), 0, 'no name field for an existing company');
  } else {
    await page.locator('#company').fill(COMPANY);
  }
  await page.locator('#period-end').fill(periodEnd);
  await page.locator('#bridge-book-dep').fill('152,182.33');
  await page.locator('#bridge-tax-dep').fill('219,806.37');
  await page.locator('#bridge-non-deduct').fill('11,771.19');
  await page.getByText('The independent recheck matched these figures.').waitFor();
  await page.getByRole('button', { name: 'Create snapshot' }).click();
  await page.getByRole('heading', { level: 1, name: COMPANY }).waitFor();
  assert.equal(await tax(page), '$146,699.60');
}

const formRow = (page: Page, schedule: string, line: string) =>
  page.locator('.schedule', { hasText: schedule }).locator('tbody tr').filter({ has: page.locator('th', { hasText: new RegExp(`^${line}$`) }) });
const amount = async (page: Page, schedule: string, line: string) => ((await formRow(page, schedule, line).locator('td.amount').textContent()) ?? '').trim();
const PAGE_1 = 'Page 1:';
const SCH_L = 'Schedule L:';
const SCH_M2 = 'Schedule M-2:';

test('Harbor Lane: an unmapped company is blocked; suggestions map all 48 accounts; every form line equals the hand computation', async () => {
  const page = await local(`${stack.base}/`);
  await importHarbor(page, '2025-12-31', false);
  assert.match(await text(page, '.next-step'), /0 of 48 accounts have a line/);
  await page.getByRole('link', { name: 'Map accounts' }).click();
  await page.getByRole('heading', { level: 1, name: 'Form 1120 mapping' }).waitFor();
  await page.getByRole('heading', { name: 'Form blocked' }).waitFor();
  assert.equal(await text(page, '.form-status .badge'), '0 of 48 accounts mapped');
  assert.equal(await page.locator('.form-view').count(), 0, 'no form while anything is unmapped');
  await assertContrast(page, 'blocked form');

  await page.getByRole('button', { name: 'Use suggestions (48)' }).click();
  assert.equal(await page.locator('.mapping-table tr.changed').count(), 48);
  assert.equal(await page.getByLabel('Form line for account 2500 Equipment loan').inputValue(), 'L.20');
  assert.equal(await page.getByLabel('Form line for account 6310 Amortization expense').inputValue(), 'p1.26');
  await page.getByRole('button', { name: 'Save mapping (48 changes)' }).click();
  await announced(page, 'Saved: mapping revision 1.');
  await page.getByRole('heading', { name: 'Ready to review' }).waitFor();
  assert.equal(await page.locator('.mapping-table tr.changed').count(), 0);
  assert.equal(await page.locator('.form-status .checks li.ok').count(), 3);

  const expected: [string, string, string][] = [
    [PAGE_1, '1a', '$8,476,616.63'], [PAGE_1, '1b', '$137,626.20'], [PAGE_1, '1c', '$8,338,990.43'], [PAGE_1, '2', '$5,403,729.41'],
    [PAGE_1, '3', '$2,935,261.02'], [PAGE_1, '5', '$4,312.66'], [PAGE_1, '9', '$12,500'], [PAGE_1, '11', '$2,952,073.68'],
    [PAGE_1, '13', '$1,184,620.55'], [PAGE_1, '16', '$216,000'], [PAGE_1, '17', '$92,866.12'], [PAGE_1, '20', '$211,406.37'],
    [PAGE_1, '26', '$275,002.65'], [PAGE_1, '27', '$2,253,504.18'], [PAGE_1, '28', '$698,569.50'],
    [SCH_L, '1', '$451,356.18'], [SCH_L, '2b', '$33,791.54'], [SCH_L, '10b', '$402,118.66'], [SCH_L, '15', '$4,102,508.07'],
    [SCH_L, '18', '$102,985.44'], [SCH_L, '25', '$2,261,315.24'], [SCH_L, '28', '$4,102,508.07'],
    [SCH_M2, '1', '$1,656,892.89'], [SCH_M2, '2', '$754,422.35'], [SCH_M2, '5a', '$150,000'], [SCH_M2, '8', '$2,261,315.24'],
  ];
  for (const [schedule, line, value] of expected) assert.equal(await amount(page, schedule, line), value, `${schedule} line ${line}`);

  // The trace: line 20 is the book depreciation account and both depreciation adjustments.
  const line20 = formRow(page, PAGE_1, '20');
  await line20.getByText('3 sources').click();
  assert.deepEqual(
    (await line20.locator('.sources li').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim()),
    ['6300 Depreciation expense$143,782.33', 'Adjustment Book depreciation added back−$152,182.33', 'Adjustment Tax depreciation deducted$219,806.37'],
  );
  await assertContrast(page, 'form with an open trace');

  // The reconciliation workbook from the form: Excel recomputes every line from the accounts, and all of them match.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download reconciliation (Excel)' }).click()]);
  assert.equal(download.suggestedFilename(), 'LedgeFast-reconciliation-Harbor-Lane-Supply-Co-test-2025-12-31-rev0-map1.xlsx');
  const sheet = openInExcel((await readFile((await download.path())!)).buffer as ArrayBuffer);
  const value = evaluator(sheet);
  const row = (label: string) => Object.entries(sheet).find(([address, cell]) => /^A\d+$/.test(address) && cell?.v === label)![0].slice(1);
  const checks = Object.entries(sheet).filter(([address, cell]) => address.startsWith('D') && cell?.f?.startsWith('IF(B'));
  assert.equal(checks.length, 6 + FORM_LINES.length, 'six figures and every Form 1120 line');
  for (const [address] of checks) assert.equal(value(address), 'MATCH', `${address}: ${String(sheet[`A${address.slice(1)}`]?.v)}`);
  assert.equal(value(`B${row('Line 28')}`), 69_856_950);
  assert.equal(value(`B${row('Sch. L line 15')}`), 410_250_807);
  assert.equal(value(`B${row('Line 28 equals taxable income')}`), 'MATCH');
  assert.equal(value(`B${row('Schedule L balances')}`), 'BALANCED');
  assert.equal(value(`B${row('All figures and form lines')}`), 'ALL MATCH');
  await close(page);
});

test('two tabs: the stale save is a conflict, keeps its choices, and saves after loading the latest mapping', async () => {
  const [a, b] = [await local(`${stack.base}/`), await local(`${stack.base}/`)];
  for (const page of [a, b]) {
    await page.getByRole('link', { name: COMPANY }).first().click();
    await page.getByRole('link', { name: 'Open Form 1120' }).click();
    await page.getByRole('heading', { name: 'Ready to review' }).waitFor();
  }
  await a.getByLabel('Form line for account 6110 Utilities').selectOption('p1.24');
  await a.getByRole('button', { name: 'Save mapping (1 change)' }).click();
  await announced(a, 'Saved: mapping revision 2.');

  await b.getByLabel('Form line for account 6120 Repairs and maintenance').selectOption('p1.26');
  await b.getByRole('button', { name: 'Save mapping (1 change)' }).click();
  await b.getByText('It is now at revision 2; you were looking at revision 1.').waitFor();
  await b.getByRole('button', { name: 'Load the latest mapping' }).click();
  await b.getByText('Mapping revision 2', { exact: false }).first().waitFor();
  assert.equal(await b.getByLabel('Form line for account 6110 Utilities').inputValue(), 'p1.24', 'the other tab’s change is loaded');
  assert.equal(await b.getByLabel('Form line for account 6120 Repairs and maintenance').inputValue(), 'p1.26', 'this tab’s choice is kept');
  await b.getByRole('button', { name: 'Save mapping (1 change)' }).click();
  await announced(b, 'Saved: mapping revision 3.');
  // Moving deductions between lines never changes line 28.
  await b.getByRole('heading', { name: 'Ready to review' }).waitFor();
  assert.equal(await amount(b, PAGE_1, '28'), '$698,569.50');
  assert.equal(await amount(b, PAGE_1, '14'), '$0');
  await close(a, b);
});

test('the next period of the same company starts fully mapped', async () => {
  const page = await local(`${stack.base}/`);
  await importHarbor(page, '2026-12-31', true);
  assert.match(await text(page, '.next-step'), /All 48 accounts have a line, and the three checks pass/);
  await page.getByRole('link', { name: 'Open Form 1120' }).click();
  await page.getByRole('heading', { name: 'Ready to review' }).waitFor();
  assert.match(await text(page, '.hero p'), /Period ending Dec 31, 2026 · Mapping revision 3/);
  assert.equal(await amount(page, PAGE_1, '28'), '$698,569.50');
  await close(page);
});

for (const viewport of PHONES) {
  test(`the form on a ${viewport.width} px phone: no sideways scrolling, 44 px targets, 12 px text`, async () => {
    const list = await local(`${stack.base}/`, { viewport, isMobile: true, hasTouch: true });
    await list.getByRole('link', { name: COMPANY }).first().click();
    await list.getByRole('link', { name: 'Open Form 1120' }).click();
    await list.getByRole('heading', { name: 'Ready to review' }).waitFor();
    assert.deepEqual(await list.evaluate(phoneAudit), { horizontalScroll: false, taxInFirstScreen: null, smallTargets: [], smallText: [] });
    await close(list);
  });
}
