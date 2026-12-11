/* Browser tests of the in-browser demo build (vite build --mode demo), the static site meant for Vercel: the API and
   PostgreSQL (PGlite) run in the page and keep their data in the browser's IndexedDB. Each test uses a fresh browser
   profile, so each starts with an empty database. See harness.ts for the set-up. Run from the repository root:
   npm run test:e2e */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { FORM_LINES } from '@zivward/engine';
import { evaluator, openInExcel } from '../test/excel.ts';
import { assertContrast, close, open, startDemoSite, tax, text, watch, type DemoSite } from './harness.ts';

let site: DemoSite;
before(async () => {
  site = await startDemoSite();
});
after(async () => {
  await site?.stop();
});

const COMPANY = 'Harbor Lane Supply Co. (test)';
/** The first start creates the database in the page (initdb and the migrations), which takes a few seconds. */
const STARTED = { timeout: 60_000 };

const snapshots = (page: Page) => page.getByRole('heading', { level: 1, name: 'Snapshots' }).waitFor(STARTED);
const listed = (page: Page) => page.locator('table tbody tr').allTextContents();

/** Requests the page sent to the network for the API or the dev token. In the demo there must be none. */
function apiRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/v1') || pathname.startsWith('/dev/')) sent.push(`${request.method()} ${pathname}`);
  });
  return sent;
}

async function importSample(page: Page) {
  await page.getByRole('link', { name: 'Import a trial balance' }).click();
  await page.getByRole('button', { name: 'Use the Harbor Lane sample' }).click();
  await page.getByRole('heading', { name: '48 accounts read' }).waitFor();
  await page.getByText('The independent recheck matched these figures.').waitFor();
  await page.getByRole('button', { name: 'Create snapshot' }).click();
  await page.getByRole('heading', { level: 1, name: COMPANY }).waitFor();
}

test('demo: starts in the page with the Atlas sample; the Harbor Lane sample imports in one click, maps, and its workbook is ALL MATCH; nothing goes to a server', async () => {
  const page = await open();
  const sent = apiRequests(page);
  await page.goto(`${site.base}/`);
  await snapshots(page);
  assert.match(await text(page, '.demo-note p'), /LedgeFast runs entirely in this browser\. Your files and snapshots are kept here only, never sent to a server/);
  assert.equal(await text(page, '.pill'), 'Demo');
  assert.equal((await listed(page)).length, 1);
  assert.match((await listed(page))[0]!, /Atlas Auto Parts \(fictional\).*Verified/);
  await assertContrast(page, 'demo snapshot list');

  // The sample fills in the details from its answer key; the visitor only confirms.
  await page.getByRole('link', { name: 'Import a trial balance' }).click();
  await page.getByRole('button', { name: 'Use the Harbor Lane sample' }).click();
  await page.getByRole('heading', { name: '48 accounts read' }).waitFor();
  assert.equal(await page.locator('#company').inputValue(), COMPANY);
  assert.equal(await page.locator('#period-end').inputValue(), '2025-12-31');
  assert.deepEqual(
    await Promise.all(['book-dep', 'tax-dep', 'non-deduct'].map((id) => page.locator(`#bridge-${id}`).inputValue())),
    ['152,182.33', '219,806.37', '11,771.19'],
  );
  await page.getByText('The independent recheck matched these figures. They are computed again when the snapshot is saved.').waitFor();
  await assertContrast(page, 'demo import with the sample');
  await page.getByRole('button', { name: 'Create snapshot' }).click();
  await page.getByRole('heading', { level: 1, name: COMPANY }).waitFor();
  assert.equal(await tax(page), '$146,699.60');

  await page.getByRole('link', { name: 'Map accounts' }).click();
  await page.getByRole('button', { name: 'Use suggestions (48)' }).click();
  await page.getByRole('button', { name: 'Save mapping (48 changes)' }).click();
  await page.getByRole('heading', { name: 'Ready to review' }).waitFor();
  const line28 = page.locator('.schedule', { hasText: 'Page 1:' }).locator('tbody tr').filter({ has: page.locator('th', { hasText: /^28$/ }) });
  assert.equal(((await line28.locator('td.amount').textContent()) ?? '').trim(), '$698,569.50');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download reconciliation (Excel)' }).click()]);
  assert.equal(download.suggestedFilename(), 'LedgeFast-reconciliation-Harbor-Lane-Supply-Co-test-2025-12-31-rev0-map1.xlsx');
  const sheet = openInExcel((await readFile((await download.path())!)).buffer as ArrayBuffer);
  const value = evaluator(sheet);
  const checks = Object.entries(sheet).filter(([address, cell]) => address.startsWith('D') && cell?.f?.startsWith('IF(B'));
  assert.equal(checks.length, 6 + FORM_LINES.length);
  for (const [address] of checks) assert.equal(value(address), 'MATCH', `${address}: ${String(sheet[`A${address.slice(1)}`]?.v)}`);
  const verdict = Object.entries(sheet).find(([address, cell]) => /^A\d+$/.test(address) && cell?.v === 'All figures and form lines')![0].slice(1);
  assert.equal(value(`B${verdict}`), 'ALL MATCH');

  // The sample files are there to download, including the three that must be refused.
  for (const file of ['Harbor-Lane-Supply-TB-2025.csv', 'Harbor-Lane-Supply-TB-2025.xlsx', 'refuse-1-unbalanced.csv', 'refuse-2-three-decimals.csv', 'refuse-3-wrong-total.csv']) {
    assert.equal((await page.request.get(`${site.base}/${file}`)).status(), 200, file);
  }
  assert.deepEqual(sent, [], 'no API request left the page');
  await close(page);
});

test('demo: the data survives a reload; a second tab waits for the first; reset deletes everything', async () => {
  const first = await open();
  const context = first.context();
  await first.goto(`${site.base}/`);
  await snapshots(first);
  await importSample(first);
  await first.reload();
  await first.getByRole('heading', { level: 1, name: COMPANY }).waitFor(STARTED);
  assert.equal(await tax(first), '$146,699.60', 'the snapshot is still there after a reload');

  // A second tab of the same browser waits, and opens by itself once the first tab closes.
  const second = watch(await context.newPage());
  await second.goto(`${site.base}/`);
  await second.getByText('LedgeFast is open in another tab of this browser.').waitFor(STARTED);
  assert.equal(await second.getByRole('heading', { level: 1, name: 'Snapshots' }).count(), 0);
  await first.close();
  await snapshots(second);
  assert.equal((await listed(second)).length, 2, 'Harbor Lane and Atlas');

  // Reset asks first, then deletes the data and starts again with only the Atlas sample.
  await second.getByRole('button', { name: 'Reset demo data' }).click();
  await second.getByText('Delete every snapshot in this browser and start again?').waitFor();
  await second.getByRole('button', { name: 'Cancel' }).click();
  await second.getByRole('button', { name: 'Reset demo data' }).click();
  await Promise.all([second.waitForEvent('load'), second.getByRole('button', { name: 'Delete and start again' }).click()]);
  await snapshots(second);
  assert.equal((await listed(second)).length, 1);
  assert.match((await listed(second))[0]!, /Atlas Auto Parts/);
  await close(second);
});

test('demo: on a 375 px phone the notice and the reset fit without sideways scrolling', async () => {
  const page = await open({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await page.goto(`${site.base}/`);
  await snapshots(page);
  const audit = await page.evaluate(() => ({
    horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    reset: Math.round(document.querySelector('.demo-note button')!.getBoundingClientRect().height),
  }));
  assert.deepEqual(audit, { horizontalScroll: false, reset: 44 });
  await close(page);
});

test('demo: the guide opens from the notice; it says the screens are only a test shell, lists the waves, links to working files, and is readable in both themes and on a phone', async () => {
  const page = await open();
  await page.goto(`${site.base}/`);
  await snapshots(page);
  await Promise.all([page.waitForURL(/\/guide\/$/), page.getByRole('link', { name: 'What this test does' }).click()]);
  await page.getByRole('heading', { level: 1, name: 'About this test' }).waitFor();

  // What a reader is told: the engine is what is built; the screens are a plain test shell.
  await page.getByText('There is no interface development yet.').waitFor();
  assert.deepEqual(await page.locator('.timeline > li h3').evaluateAll((items) => items.map((h) => h.firstChild?.textContent?.trim())), [
    'Wave 0 · The engine and its foundation',
    'Wave 1 · Books and account mapping',
    'Wave 2 · The full federal return',
    'Wave 3 · Groups of companies',
    'Wave 4 · Review and output',
    'Wave 5 · Filing with the IRS',
    'Wave 6 · States',
    'Wave 7 · Further down the road',
  ]);
  assert.deepEqual(await page.locator('.timeline .badge').allTextContents(), ['Done', 'In progress', 'Next', 'Later', 'Later', 'Later', 'Later', 'Later']);
  assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex');

  // Every file it links to downloads from the site itself.
  const files = await page.locator('table a').evaluateAll((links) => links.map((a) => a.getAttribute('href')!));
  assert.equal(files.length, 5);
  for (const file of files) assert.equal((await page.request.get(`${site.base}${file}`)).status(), 200, file);

  await assertContrast(page, 'guide');
  await Promise.all([page.waitForURL(`${site.base}/`), page.getByRole('link', { name: 'Open the demo' }).first().click()]);
  await snapshots(page);
  await close(page);

  const phone = await open({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await phone.goto(`${site.base}/guide/`);
  await phone.getByRole('heading', { level: 1, name: 'About this test' }).waitFor();
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, 'no sideways scrolling');
  await close(phone);
});
